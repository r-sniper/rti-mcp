import { randomUUID } from "node:crypto";
import { loadDirectory, search, type Authority } from "../directory.js";
import { draftLimit, measureDraft, type Applicant, type CaptchaInput, type Draft, type PortalInput } from "../inputs.js";
import { stage } from "../log.js";
import { reply } from "../replies.js";
import type { Session } from "../session.js";
import { fileApplication, waitForApplication } from "./fileApplication.js";
import { openPortal, undertaking } from "./openPortal.js";
import { Payment } from "./Payment.js";
import { RequestVerification } from "./RequestVerification.js";
import { saveRecord } from "./saveRecord.js";

// One workflow per MCP client. A draft, its approval and its browser session must stay together.
export class RtiWorkflow {
  private directory?: Authority[];
  private session?: Session & { draftId?: string };
  private draft?: Draft;
  private confirmation?: { id: string; email: string };
  private verification?: RequestVerification;
  private payment?: Payment;

  private clearPending() {
    this.confirmation = undefined;
    this.payment = undefined;
    this.verification?.close();
    this.verification = undefined;
  }

  async searchAuthority(query: string) {
    this.directory ??= await loadDirectory();
    return reply(JSON.stringify(search(this.directory, query)));
  }

  prepareDraft(authorityId: string, input: string) {
    const authority = this.directory?.find(({ id }) => id === authorityId);
    if (!authority) throw new Error("Choose an ID from search_authority first.");
    this.clearPending();
    const { text, used, lineBreaks, remaining } = measureDraft(input);
    const count = `${used}/${draftLimit} characters (${lineBreaks} × 2 for line breaks).`;
    if (remaining < 0) {
      this.draft = undefined;
      return {
        isError: true,
        ...reply(`${count} ${-remaining} over the limit. Remove extra blank lines or tighten wording without changing the records, dates or scope. Call draft_rti again before asking for approval.`),
      };
    }
    this.draft = { id: randomUUID(), authority, text };
    return reply(`Draft ID ${this.draft.id}\n${count} ${remaining} remaining.\n${authority.name}\n\n${text}`);
  }

  async openPortal(input: PortalInput) {
    if (input.action === "request") {
      if (!this.draft) return reply("Prepare the draft with draft_rti first, then request the checklist with open_portal.");
      const { confirmation } = this;
      if (!confirmation || input.acceptedUndertakingId !== confirmation.id || input.email !== confirmation.email) {
        this.confirmation = { id: randomUUID(), email: input.email };
        return reply("Show these four points verbatim and wait for explicit confirmation. Internal ID " + this.confirmation.id
          + "\n\n" + undertaking(input.email));
      }
    }
    this.clearPending();
    this.session = { draftId: this.draft?.id, ...await openPortal(input) };
    if (input.action === "request" && input.verification === "chat") {
      this.verification = new RequestVerification(this.session);
      return this.verification.showCaptcha();
    }
    return reply(input.action === "request"
      ? "The undertaking is accepted and the confirmed email is filled. Ask the user to complete the security code, email OTP and any second security code in Chrome. Call file_rti now to wait for the form."
      : "Complete verification in Chrome. When the result appears, use save_record.");
  }

  submitCaptcha(input: CaptchaInput) {
    if (!this.verification || this.confirmation || this.session?.draftId !== this.draft?.id) {
      throw new Error("No current RTI verification.");
    }
    return this.verification.submit(input);
  }

  async file(draftId: string, applicant: Applicant) {
    const current = this.session;
    if (current?.action !== "request" || current.draftId !== draftId) {
      throw new Error("Confirm the undertaking for this draft with open_portal first.");
    }
    const link = this.verification?.verificationLink;
    const ready = await waitForApplication(current, link?.signal);
    if (current !== this.session || this.confirmation || this.draft?.id !== draftId) {
      throw new Error("Ask for approval of the latest unused draft.");
    }
    if (!ready) {
      const retry = link?.takeRetry();
      if (retry) return reply(retry + " The updated image is in the same private tab. Tell the user there is a new challenge there and keep waiting with file_rti. Do not request codes in chat.");
      return reply(link?.active
        ? "Verification is still pending. Keep waiting with file_rti in this session. Do not reopen the portal or check email."
        : "Manual verification is pending in Chrome. Pause here until the user confirms the application form is open.");
    }
    const approved = this.draft;
    this.draft = undefined;
    this.verification?.close();
    this.verification = undefined;
    const result = await fileApplication(current, approved, applicant);
    if (result) {
      await current.showBrowser();
      return reply(result);
    }
    this.payment = new Payment(current, approved.text);
    return reply("Request filled. Call select_payment with only draftId " + draftId + " to ask for the user's choice.");
  }

  pendingPayment(draftId: string) {
    if (!this.payment || this.session?.draftId !== draftId) throw new Error("No payment is pending for this request.");
    return this.payment;
  }

  async saveRecord() {
    stage("saving the RTI result");
    if (!this.session) throw new Error("Open a request or lookup first.");
    return reply(await saveRecord(this.session));
  }
}
