import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { FormValidationError, type FormChecks } from "../components/ValidationMessages.js";
import type { Authority } from "../directory.js";
import type { ApplicantChanges, Draft } from "../inputs.js";
import { debug, info, stage, step } from "../log.js";
import { PreviewPage } from "../pages/PreviewPage.js";
import { captchaReply, reply, validation } from "../replies.js";
import type { Session } from "../session.js";
import { Payment } from "./Payment.js";

const checkStatus = "The verified form changed or submission is uncertain. Check the existing window and RTI history or reconciliation. Do not resubmit.";

export class Filing {
  private current?: () => Promise<boolean>;
  private review?: { id: string; preview: PreviewPage; hasCaptcha: boolean };
  payment?: Payment;

  constructor(private readonly session: Session, private readonly draft: Draft) {}

  resume() {
    return reply(this.applicationState(), { status: "application_active" });
  }

  private applicationState() {
    if (this.current) return "The current application is editable.";
    if (this.review) return "The latest preview is open and the application is no longer editable.";
    return "The application is no longer editable. Submission status requires confirmation.";
  }

  async fill() {
    const { application, email } = this.session;
    stage("filling the application");
    await step("waiting for the verified application form", () => application.ready());
    const checks = await application.form.fill(this.draft, email);
    return this.validate(checks, "");
  }

  async edit(fields: ApplicantChanges, authority?: Authority, text?: string) {
    stage("checking the application before editing");
    const { application } = this.session;
    const current = this.current;
    if (!current) throw new Error("No fields were changed. " + this.applicationState());
    this.current = undefined;
    this.review = undefined;
    if (!await current()) throw new Error("No fields were changed. " + checkStatus);

    try {
      await step("clearing the application security code before editing", () => application.form.captcha.clearAnswer());
    } catch (error) {
      if (!(error instanceof FormValidationError)) throw error;
      this.current = current;
      return validation(reply("No application details were changed. " + error.message), error.issues);
    }
    stage("editing the application");
    const checks = await application.form.fill({ applicant: fields, authority, text });
    if (authority) this.draft.authority = authority;
    Object.assign(this.draft.applicant, fields);
    if (text) this.draft.text = text;
    const changed = [...Object.keys(fields), authority && "authority", text && "request text"].filter(Boolean);
    const summary = "Re-entered " + changed.join(", ") + ". ";
    return this.validate(checks, summary);
  }

  private async validate(checks: FormChecks, summary: string) {
    const { application, email, folder } = this.session;
    stage("validating the application");
    const { editable, reviewed } = application.form.checkpoint(this.draft, email);
    if (!await editable()) throw new Error(checkStatus);
    try {
      await application.form.verify(this.draft, email, checks);
    } catch (error) {
      return this.blocked(error, editable);
    }
    await step("saving the application preview", async () => {
      await mkdir(folder, { recursive: true });
      await application.savePreview(join(folder, "application.png"));
    });
    return this.showReview(summary, reviewed);
  }

  private async blocked(error: unknown, current?: () => Promise<boolean>) {
    if (!(error instanceof FormValidationError)) throw error;
    if (!current || !await step("checking whether the application is still editable", current)) {
      throw new Error(error.message + " " + checkStatus);
    }
    this.current = current;
    return validation(reply(error.message + " The verified form is still editable. Payment has not started."), error.issues);
  }

  private async showReview(notice: string, current?: () => Promise<boolean>, retry?: "rejected") {
    const preview = new PreviewPage(this.session);
    const { authority, text, applicant } = this.draft;
    const challenge = applicant.belowPovertyLine ? undefined : await step("capturing the application CAPTCHA", () => preview.challenge());
    const id = challenge?.id ?? randomUUID();
    this.current = current;
    this.review = { id, preview, hasCaptcha: !!challenge };
    const details = notice + authority.name + "\n\n" + text + "\n\napprovedDraftId " + id;
    const review = { status: "review_ready", approvedDraftId: id };
    if (challenge) {
      if (retry) return this.showInChrome(preview, id, notice);
      return captchaReply(challenge.image, details + "\nApplication CAPTCHA required.", review);
    }
    return reply(details + (applicant.belowPovertyLine ? "\nBPL certificate required in Chrome." : ""), review);
  }

  private async showInChrome(preview: PreviewPage, id: string, notice = "") {
    stage("showing the application CAPTCHA in Chrome");
    if (!preview.isCurrent() || !await preview.hasCaptcha()) throw new Error(checkStatus);
    debug("captcha.fallback", { step: "application", challengeId: id });
    await this.session.showBrowser();
    await preview.captcha.focus();
    return reply(notice + "The application CAPTCHA is visible in Chrome. approvedDraftId " + id,
      { status: "review_ready", approvedDraftId: id, captcha: "chrome" });
  }

  async submit(id: string, answer?: string) {
    stage("checking the approved draft and security code");
    const review = this.review;
    if (!review || review.id !== id || (!review.hasCaptcha && answer)) {
      const next = review
        ? "The submission does not match the current preview."
        : "There is no active preview to submit. " + this.applicationState();
      throw new Error("This attempt stopped before changing any fields or submitting the application. " + next);
    }
    if (review.hasCaptcha && !answer) return this.showInChrome(review.preview, id);
    // Only one call can use a review, even if another arrives during a browser action.
    let current = this.current;
    this.review = undefined;
    this.current = undefined;
    const { application, folder, email } = this.session;
    let { preview } = review;
    stage("checking the application before submission");
    if (!preview.isCurrent() || (current && !await current())) throw new Error("No fields were changed by this attempt. " + checkStatus);
    try {
      const verify = () => step("validating the application before submission", () => application.form.verify(this.draft, email));
      if (current) await verify();
      await step("saving the approved draft", () =>
        writeFile(join(folder, "approved.txt"), this.draft.authority.name + "\n\n" + this.draft.text));
      if (this.draft.applicant.belowPovertyLine) {
        stage("opening Chrome for the BPL certificate");
        await this.session.showBrowser();
        return reply("Chrome is open for the user's BPL certificate upload, security code and submission.", { status: "bpl_handoff" });
      }
      if (current && !review.hasCaptcha && await application.needsPreview()) {
        await step("opening the RTI preview", () => application.preview());
        // The portal can replace the form with a separate read-only preview.
        if (!await current()) current = undefined;
        preview = new PreviewPage(this.session);
      }
      stage("checking the payment controls on the application");
      if (await preview.hasMakePayment()) {
        stage("checking the application security code");
        const hasCaptcha = await preview.hasCaptcha();
        if (hasCaptcha && !review.hasCaptcha) return this.showReview("", current);
        if (review.hasCaptcha && !hasCaptcha) throw new Error(checkStatus);
        if (answer) {
          await step("entering the application security code", () => preview.captcha.fill(answer));
          if (current) await verify();
        }
        stage("submitting the application for payment");
        if (answer) debug("captcha.submitting", { step: "application", challengeId: id, source: "client", answer });
        const result = await preview.submitForPayment(this.draft.text);
        if (answer) debug("captcha.result", { step: "application", challengeId: id, outcome: result });
        if (result === "rejected") {
          info("captcha.retry", { step: "application", reason: result });
          const message = "RTI Online rejected the security code.";
          const retry = await this.showReview(message + " ", application.form.checkpoint(this.draft, email).reviewed, result);
          return validation(retry, [{ field: "CAPTCHA", message }]);
        }
      }
    } catch (error) {
      return this.blocked(error, current);
    }
    stage("confirming the payment screen");
    const payment = new Payment(this.session, id);
    await payment.checkScreen();
    this.payment = payment;
    return reply("RTI Online is showing the ₹10 payment screen. draftId " + id, { status: "payment_ready", draftId: id });
  }
}
