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
    const authorities = search(this.directory, query);
    return reply(JSON.stringify(authorities), { authorities });
  }

  async login(input: PortalInput) {
    stage("checking the login session");
    const { action, email } = input;
    if (action !== this.session?.action || email !== this.session.email) {
      if (input.challengeId) throw new Error("This login CAPTCHA is no longer active. The answer was not sent.");
      if (action === "request" && (this.confirmation?.email !== email || this.confirmation.id !== input.acceptedUndertakingId)) {
        this.confirmation = { id: randomUUID(), email };
        const acceptedUndertakingId = this.confirmation.id;
        return reply(undertaking(email) + "\n\nacceptedUndertakingId " + acceptedUndertakingId,
          { status: "undertaking_required", acceptedUndertakingId });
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
    return reply("Email verified. The RTI application form is open.", { status: "email_verified" });
  }

  async draft({ mode, authorityId, text, approvedDraftId, answer, ...fields }: DraftInput) {
    stage(mode === "edit" ? "checking the requested edit" : "checking the draft details");
    if (mode === "edit") {
      if (!this.filing) throw new Error("No active application. No fields were changed.");
      if (approvedDraftId) return this.filing.submit(approvedDraftId, answer);
    } else if (this.filing) return this.filing.resume();

    const authority = authorityId ? this.directory?.find(item => item.id === authorityId) : undefined;
    if (authorityId && !authority) throw new Error("Unknown authority ID in this session. No fields were changed.");
    if (text) {
      const measured = measureDraft(text);
      if (measured.remaining < 0) {
        const message = `Request exceeds ${draftLimit} characters by ${-measured.remaining}.`;
        return validation(reply(message + " No fields were changed."),
          [{ field: "Request text", message }]);
      }
      text = measured.text;
    }

    if (this.filing) return this.filing.edit(fields, authority, text);
    if (!authority || !text) throw new Error("Include the authority ID and request text for a new application.");
    if (!this.session && !Object.keys(fields).length) return reply(authority.name + "\n\n" + text, { status: "draft" });
    stage("checking the login session");
    if (this.session?.action !== "request" || this.verification) throw new Error("Finish email verification with login before filling the application.");
    stage("checking the applicant details");
    const applicant = applicantDetails.safeParse(fields);
    if (!applicant.success) {
      const missing = applicant.error.issues.map(issue => String(issue.path[0]));
      return validation(reply("Missing applicant details include " + missing.join(", ") + ". The form has not been filled."),
        missing.map(field => ({ field, message: "This field is required." })));
    }
    this.filing = new Filing(this.session, { authority, text, applicant: applicant.data });
    return this.filing.fill();
  }

  async pendingPayment(draftId: string) {
    stage("confirming the payment screen");
    const payment = this.filing?.payment;
    if (payment?.draftId !== draftId) throw new Error("No verified payment screen for this request.");
    await payment.checkScreen();
    return payment;
  }

  async saveRecord() {
    stage("saving the RTI result");
    const session = this.session;
    if (!session) throw new Error("Open a request or lookup first.");
    const { message, complete, record } = await saveRecord(session);
    if (complete && session === this.session) this.clearSession();
    return reply(message, record);
  }
}
