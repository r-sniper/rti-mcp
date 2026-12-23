import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chatImage } from "../chat-image.js";
import { FormValidationError, type FormChecks } from "../components/ValidationMessages.js";
import type { Authority } from "../directory.js";
import type { ApplicantChanges, Draft } from "../inputs.js";
import { stage } from "../log.js";
import { PreviewPage } from "../pages/PreviewPage.js";
import { reply } from "../replies.js";
import type { Session } from "../session.js";
import { Payment } from "./Payment.js";

const checkStatus = "The verified form changed or submission is uncertain. Check the existing window and RTI history or reconciliation. Do not resubmit.";

export class Filing {
  private current?: () => Promise<boolean>;
  private review?: { id: string; preview: PreviewPage; image?: Buffer };
  payment?: Payment;

  constructor(private readonly session: Session, private readonly draft: Draft) {}

  resume() {
    if (this.current) return reply("Use draft_rti in edit mode with only the fields to change.");
    if (this.review) return reply("Continue with the latest preview in draft_rti. The application form is no longer editable.");
    return reply("Continue in the existing window. If the outcome is unclear, check history or reconcile. Do not resubmit.");
  }

  async fill() {
    const { application, email } = this.session;
    stage("filling the application");
    await application.ready();
    const checks = await application.form.fill(this.draft, email);
    return this.validate(checks, "");
  }

  async edit(fields: ApplicantChanges, authority?: Authority, text?: string) {
    const { application } = this.session;
    const current = this.current;
    if (!current) return this.resume();
    this.current = undefined;
    this.review = undefined;
    if (!await current()) throw new Error(checkStatus);

    stage("editing the application");
    try {
      await application.form.captcha.clearAnswer();
    } catch (error) {
      if (!(error instanceof FormValidationError)) throw error;
      this.current = current;
      return reply(error.message + " Then retry the edit. No changes were applied.");
    }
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
    await mkdir(folder, { recursive: true });
    await application.savePreview(join(folder, "application.png"));
    return this.showReview(summary, reviewed);
  }

  private async blocked(error: unknown, current?: () => Promise<boolean>) {
    if (!(error instanceof FormValidationError)) throw error;
    if (!current || !await current()) throw new Error(checkStatus);
    this.current = current;
    return {
      structuredContent: { status: "validation_failed", errors: error.issues },
      ...reply(error.message + " Ask only for the affected details. Use draft_rti in edit mode with just those fields, including the same values if the user asks to retry. The verified form is still open."),
    };
  }

  private async showReview(notice: string, current?: () => Promise<boolean>) {
    const preview = new PreviewPage(this.session);
    const { authority, text, applicant } = this.draft;
    const id = randomUUID();
    const image = applicant.belowPovertyLine ? undefined : await preview.challenge();
    this.current = current;
    this.review = { id, preview, image };
    const details = notice + authority.name + "\n\n" + text + "\n\n"
      + "Use the user's approval only for this exact authority and text. Call draft_rti in edit mode with internal approvedDraftId " + id;
    if (image) {
      return chatImage(this.session.page, image, "RTI application CAPTCHA", details
        + " and the user's answer. Tell them answering submits the request for payment. Ask only for the current answer if already approved.");
    }
    return reply(details + (applicant.belowPovertyLine ? " to continue with BPL evidence in Chrome." : " to submit the request for payment."));
  }

  async submit(id: string, answer?: string) {
    const review = this.review;
    if (review?.id !== id || !!review.image !== !!answer) throw new Error("Use the latest draft ID and only the answer for its CAPTCHA, if shown.");
    // Only one call can use a review, even if another arrives during a browser action.
    let current = this.current;
    this.review = undefined;
    this.current = undefined;
    const { application, folder, email } = this.session;
    let { preview } = review;
    if (!preview.isCurrent() || (current && !await current())) throw new Error(checkStatus);
    try {
      if (current) await application.form.verify(this.draft, email);
      await writeFile(join(folder, "approved.txt"), this.draft.authority.name + "\n\n" + this.draft.text);
      if (this.draft.applicant.belowPovertyLine) {
        await this.session.showBrowser();
        return reply("Upload the BPL certificate, complete the security code and submit in Chrome. Use save_record when the result appears.");
      }
      if (current && !review.image && await application.needsPreview()) {
        stage("opening the RTI preview");
        await application.preview();
        // The portal can replace the form with a separate read-only preview.
        if (!await current()) current = undefined;
        preview = new PreviewPage(this.session);
      }
      if (await preview.hasMakePayment()) {
        stage("submitting the application for payment");
        const image = await preview.challenge();
        if (image && !review.image?.equals(image)) {
          return this.showReview(review.image ? "The application CAPTCHA changed. " : "", current);
        }
        if (review.image && !image) throw new Error(checkStatus);
        if (answer) {
          if (!await preview.enterCaptcha(answer)) return this.showReview("The security code field changed. ", current);
          if (current) await application.form.verify(this.draft, email);
        }
        const fresh = await preview.submitForPayment(this.draft.text, image);
        if (fresh) {
          return this.showReview("RTI Online rejected the security code. ", application.form.checkpoint(this.draft, email).reviewed);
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
