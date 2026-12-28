import { randomUUID } from "node:crypto";
import { loadDirectory, search, type Authority } from "../directory.js";
import { applicantDetails, draftLimit, measureDraft, type DraftInput, type PortalInput } from "../inputs.js";
import { stage } from "../log.js";
import { reply, validation } from "../replies.js";
import type { Session } from "../session.js";
import { Filing } from "./fileApplication.js";
import { openPortal, undertaking } from "./openPortal.js";
import { RequestVerification } from "./RequestVerification.js";
import { saveRecord } from "./saveRecord.js";

// Each client works with one portal session and one application at a time.
export class RtiWorkflow {
  private directory?: Authority[];
  private confirmation?: { id: string; email: string };
  private session?: Session;
  private verification?: RequestVerification;
  private filing?: Filing;

  private clearSession() {
    this.verification?.close();
    this.confirmation = undefined;
    this.verification = undefined;
    this.session = undefined;
    this.filing = undefined;
  }

  async searchAuthority(query: string) {
    stage("searching the authority directory");
    this.directory ??= await loadDirectory();
    return reply(JSON.stringify(search(this.directory, query)));
  }

  async login(input: PortalInput) {
    stage("checking the login session");
    const { action, email } = input;
    if (action !== this.session?.action || email !== this.session.email) {
      if (input.challengeId) throw new Error("This login CAPTCHA is no longer active. The answer was not sent.");
      if (action === "request" && (this.confirmation?.email !== email || this.confirmation.id !== input.acceptedUndertakingId)) {
        this.confirmation = { id: randomUUID(), email };
        return reply("Show these points verbatim with the intended request. Wait for explicit confirmation before calling login with the same email and internal acceptedUndertakingId "
          + this.confirmation.id + "\n\n" + undertaking(email));
      }
      this.clearSession();
      this.session = await openPortal(input);
      this.verification = new RequestVerification(this.session);
    }
    if (this.filing) return this.filing.resume();
    const verification = this.verification;
    if (verification) {
      const pending = await verification.login(input);
      if (verification !== this.verification) {
        stage("checking the login session");
        throw new Error("The login changed while waiting for verification.");
      }
      if (pending) return pending;
      this.verification = undefined;
    }
    return reply("Email verified. Use draft_rti in new mode with the authority, request and applicant details.");
  }

  async draft({ mode, authorityId, text, approvedDraftId, answer, ...fields }: DraftInput) {
    stage(mode === "edit" ? "checking the requested edit" : "checking the draft details");
    if (mode === "edit") {
      if (!this.filing) throw new Error("No active application. No fields were changed. Start with draft_rti in new mode.");
      if (approvedDraftId) return this.filing.submit(approvedDraftId, answer);
    } else if (this.filing && !this.filing.canRetryFill) return this.filing.resume();

    const authority = authorityId ? this.directory?.find(item => item.id === authorityId) : undefined;
    if (authorityId && !authority) throw new Error("No fields were changed. Choose an ID from search_authority first.");
    if (text) {
      const measured = measureDraft(text);
      if (measured.remaining < 0) {
        const message = `Request exceeds ${draftLimit} characters by ${-measured.remaining}.`;
        return validation(reply(message + " No fields were changed. Shorten it without changing scope and retry draft_rti."),
          [{ field: "Request text", message }]);
      }
      text = measured.text;
    }

    if (mode === "edit") return this.filing!.edit(fields, authority, text);
    if (!authority || !text) throw new Error("Include the authority ID and request text for a new application.");
    if (!this.session && !Object.keys(fields).length) return reply(authority.name + "\n\n" + text);
    stage("checking the login session");
    if (this.session?.action !== "request" || this.verification) throw new Error("Finish email verification with login before filling the application.");
    stage("checking the applicant details");
    const applicant = applicantDetails.safeParse(fields);
    if (!applicant.success) {
      const missing = applicant.error.issues.map(issue => String(issue.path[0]));
      return validation(reply("Collect only the missing details (" + missing.join(", ") + "), then call draft_rti in new mode with the complete application."),
        missing.map(field => ({ field, message: "This field is required." })));
    }
    const draft = { authority, text, applicant: applicant.data };
    if (this.filing) return this.filing.retryFill(draft);
    this.filing = new Filing(this.session, draft);
    return this.filing.fill();
  }

  async pendingPayment(draftId: string) {
    stage("confirming the payment screen");
    const payment = this.filing?.payment;
    if (payment?.draftId !== draftId) throw new Error("No verified payment screen for this request. Do not ask for a payment method.");
    await payment.checkScreen();
    return payment;
  }

  async saveRecord() {
    stage("saving the RTI result");
    const session = this.session;
    if (!session) throw new Error("Open a request or lookup first.");
    const { message, complete } = await saveRecord(session);
    if (complete && session === this.session) this.clearSession();
    return reply(message);
  }
}
