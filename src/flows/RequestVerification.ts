import { randomUUID } from "node:crypto";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { chatImage } from "../chat-image.js";
import { FormValidationError } from "../components/ValidationMessages.js";
import type { PortalInput } from "../inputs.js";
import { info, stage } from "../log.js";
import { privateOtpLink } from "../privateOtpLink.js";
import { reply } from "../replies.js";
import type { Session } from "../session.js";

export class RequestVerification {
  private challenge?: { id: string; bytes: Buffer };
  private link?: Awaited<ReturnType<typeof privateOtpLink>>;
  private manual = false;

  constructor(private readonly session: Session) {}

  // An empty result means the verified application is open.
  async login(input: PortalInput): Promise<CallToolResult | undefined> {
    const { verification, action, email } = this.session;
    // The user can finish in Chrome while chat still holds the email CAPTCHA.
    if (this.challenge && await this.session.application.isOpen()) {
      this.close();
      return;
    }
    if (!input.answer && (this.link || this.manual)) return this.wait();

    const current = verification.email.checkpoint();
    try {
      if (input.answer) {
        const challenge = this.challenge;
        if (!challenge || challenge.id !== input.challengeId) throw new Error("Use only the latest login CAPTCHA.");
        this.challenge = undefined;
        stage("requesting email OTP");
        const result = await verification.requestOtp(email, challenge.bytes, input.answer);
        if (result === "changed") return this.showCaptcha("changed");
        if (result === "rejected") return this.showCaptcha("rejected", challenge.bytes);

        stage("preparing private verification");
        this.link = await privateOtpLink(this.session);
        const fields = this.link.hasCaptcha ? "email OTP and security code" : "email OTP";
        return reply(`[Enter the RTI ${fields} privately](${this.link.url}). The link stays available for up to five minutes. You can also verify in the existing Chrome window. Keep codes out of chat.\nShow the link now, then call login with just the same email to wait.`);
      }

      if (this.challenge) return this.showCaptcha();
      stage("preparing email verification");
      await verification.email.prepare(email, action === "status" ? input.registration : undefined);
      if (action !== "request") return reply("Complete verification in Chrome, then use save_record when the result appears.");
      if (input.verification === "chat") return this.showCaptcha();
      this.manual = true;
      return reply("Complete verification in Chrome. Call login with just the same email to wait for the application.");
    } catch (error) {
      if (!(error instanceof FormValidationError) || !await current()) throw error;
      return reply(error.message + " Correct the indicated login details in the same window with login. A different request email requires a new undertaking.");
    }
  }

  private async showCaptcha(retry?: "changed" | "rejected", previous?: Buffer) {
    stage("email CAPTCHA");
    const bytes = await this.session.verification.emailChallenge(previous);
    const id = randomUUID();
    this.challenge = { id, bytes };
    if (retry) info("captcha.retry", { step: "email", reason: retry });
    const notice = retry === "rejected" ? "The portal rejected the security code. "
      : retry ? "The security code changed before submission. " : "";
    return chatImage(this.session.page, bytes, "RTI Online CAPTCHA",
      notice + "Ask only for the user's answer. Call login with the same email, answer and internal challengeId " + id);
  }

  private async wait() {
    stage("email verification");
    const signal = this.link?.signal;
    try {
      if (await this.session.application.waitForForm(signal)) {
        info("application.ready");
        this.close();
        return;
      }
    } catch (error) {
      if (!signal?.aborted) throw error;
      const retry = this.link?.takeRetry();
      if (retry) return reply(retry + " Continue in the same private tab. Keep waiting with login. Never request private codes in chat.");
      throw new Error(signal.reason.message + " Stop polling and check the existing window.");
    }
    await this.session.verification.checkPending(!!this.link);
    info("verification.pending");
    return reply(this.link?.active
      ? "Verification is pending. Keep waiting with login and the same email. Do not reopen the portal."
      : "Wait for the user to finish in Chrome, then call login with just the same email.");
  }

  close() {
    this.challenge = undefined;
    this.link?.close();
  }
}
