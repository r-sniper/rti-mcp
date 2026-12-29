import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ApplicationChanges } from "../components/ApplicationForm.js";
import { FormValidationError, type FormChecks } from "../components/ValidationMessages.js";
import type { Authority } from "../directory.js";
import type { ApplicantChanges, Draft } from "../inputs.js";
import { debug, info, stage, step } from "../log.js";
import { PreviewPage } from "../pages/PreviewPage.js";
import { captchaReply, reply, validation } from "../replies.js";
import type { Session } from "../session.js";
import { isTimeout } from "../utils/errors.js";
import { Payment } from "./Payment.js";

const checkStatus = "The verified form changed or submission is uncertain. Check the existing window and RTI history or reconciliation. Do not resubmit.";

export class Filing {
  private interrupted?: () => Promise<boolean>;
  private pendingEdit?: ApplicationChanges;
  private current?: () => Promise<boolean>;
  private review?: { id: string; preview: PreviewPage; hasCaptcha: boolean };
  payment?: Payment;

  constructor(private readonly session: Session, private draft: Draft) {}

  get canRetryFill() {
    return !!this.interrupted;
  }

  resume() {
    return reply(this.nextStep());
  }

  private nextStep() {
    if (this.interrupted) return "Filling stopped before submission. Retry draft_rti in new mode with the complete application or use edit to correct fields.";
    if (this.current) return "Use draft_rti in edit mode with only the fields to change.";
    if (this.review) return "Continue with the latest preview in draft_rti. The application form is no longer editable.";
    return "Continue in the existing window. If the outcome is unclear, check history or reconcile. Do not resubmit.";
  }

  async fill() {
    const { application, email } = this.session;
    stage("filling the application");
    const { editable } = application.form.checkpoint(this.draft, email);
    try {
      await step("waiting for the verified application form", () => application.ready());
      const checks = await application.form.fill(this.draft, email);
      return await this.validate(checks, "");
    } catch (error) {
      // Only the initial fill can be repeated. Submission never enters this path.
      if (!await step("checking whether the application is still editable", editable)) throw error;
      this.interrupted = editable;
      if (error instanceof FormValidationError) {
        return validation(reply("Email verification succeeded. " + error.message + " " + this.nextStep()), error.issues);
      }
      if (isTimeout(error)) throw new Error("The browser timed out. The verified form is still open. " + this.nextStep());
      throw error;
    }
  }

  async retryFill(draft: Draft) {
    const editable = this.interrupted;
    if (!editable) return this.resume();
    this.interrupted = undefined;
    if (!await editable()) throw new Error("No fields were changed. " + checkStatus);
    this.draft = draft;
    return this.fill();
  }

  async edit(fields: ApplicantChanges, authority?: Authority, text?: string) {
    stage("checking the application before editing");
    // A failed dropdown can leave some changes in Chrome and others still unwritten.
    // Keep the whole edit and let a correction replace only the supplied fields.
    const changes = {
      applicant: { ...this.pendingEdit?.applicant, ...fields },
      authority: authority ?? this.pendingEdit?.authority,
      text: text ?? this.pendingEdit?.text,
    };
    const intended = {
      applicant: { ...this.draft.applicant, ...changes.applicant },
      authority: changes.authority ?? this.draft.authority,
      text: changes.text ?? this.draft.text,
    };
    if (this.interrupted) return this.retryFill(intended);
    const { application } = this.session;
    const current = this.current;
    if (!current) throw new Error("There is no verified form available to edit. No fields were changed. " + this.nextStep());
    this.current = undefined;
    this.review = undefined;
    if (!await current()) throw new Error("No fields were changed. " + checkStatus);

    try {
      await step("clearing the application security code before editing", () => application.form.captcha.clearAnswer());
    } catch (error) {
      if (!(error instanceof FormValidationError)) throw error;
      this.current = current;
      return validation(reply("No application details were changed. " + error.message + " Then retry the edit."), error.issues);
    }
    stage("editing the application");
    const { editable } = application.form.checkpoint(this.draft, this.session.email);
    try {
      this.pendingEdit = changes;
      const checks = await application.form.fill(changes);
      this.pendingEdit = undefined;
      this.draft = intended;
      const changed = [...Object.keys(changes.applicant), changes.authority && "authority", changes.text && "request text"].filter(Boolean);
      return await this.validate(checks, "Re-entered " + changed.join(", ") + ". ");
    } catch (error) {
      if (isTimeout(error) && await editable()) {
        this.current = editable;
        throw new Error("The edit timed out before submission. The verified form is still open. Retry the edit with the intended changes.");
      }
      return this.blocked(error, editable);
    }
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
    return validation(reply("Email verification succeeded. " + error.message + " Payment has not started. The verified form is still open. "
      + "Ask only for the affected details. Use draft_rti in edit mode with just those fields, including the same values if the user asks to retry."), error.issues);
  }

  private async showReview(notice: string, current?: () => Promise<boolean>, retry?: "rejected") {
    const preview = new PreviewPage(this.session);
    const { authority, text, applicant } = this.draft;
    const challenge = applicant.belowPovertyLine ? undefined : await step("capturing the application CAPTCHA", () => preview.challenge());
    const id = challenge?.id ?? randomUUID();
    this.current = current;
    this.review = { id, preview, hasCaptcha: !!challenge };
    const details = notice + authority.name + "\n\n" + text + "\n\n"
      + "Use the user's approval only for this exact authority and text. Call draft_rti in edit mode with internal approvedDraftId " + id;
    if (challenge) {
      if (retry) return this.showInChrome(preview, id, notice);
      return captchaReply(challenge.image, details + " and answer. If permitted and clear, solve this application CAPTCHA for the approved request. "
        + "Otherwise call draft_rti in edit mode with just approvedDraftId to show the CAPTCHA in Chrome. "
        + "An answer opens payment options. The user authorizes payment separately.");
    }
    return reply(details + (applicant.belowPovertyLine ? " to continue with BPL evidence in Chrome." : " to submit the request for payment."));
  }

  private async showInChrome(preview: PreviewPage, id: string, notice = "") {
    stage("showing the application CAPTCHA in Chrome");
    if (!preview.isCurrent() || !await preview.hasCaptcha()) throw new Error(checkStatus);
    debug("captcha.fallback", { step: "application", challengeId: id });
    await this.session.showBrowser();
    await preview.captcha.focus();
    return reply(notice + "Ask the user to read the security image in the RTI Online Chrome window and reply with only its answer. "
      + "Leave Make Payment to the tool. For the approved request call draft_rti in edit mode with answer and internal approvedDraftId " + id);
  }

  async submit(id: string, answer?: string) {
    stage("checking the approved draft and security code");
    const review = this.review;
    if (!review || review.id !== id || (!review.hasCaptcha && answer)) {
      const next = review
        ? "The submission does not match the current preview. Use the latest draft ID and only the answer for its CAPTCHA, if shown."
        : "There is no active preview to submit. " + this.nextStep();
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
        return reply("Upload the BPL certificate, complete the security code and submit in Chrome. Use save_record when the result appears.");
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
    return {
      structuredContent: { status: "payment_ready", draftId: id },
      ...reply("RTI Online is showing the ₹10 payment screen. Call make_payment with only draftId " + id + " to ask the user for their choice."),
    };
  }
}
