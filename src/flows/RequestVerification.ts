import { randomUUID } from "node:crypto";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { chatImage } from "../chat-image.js";
import { FormValidationError } from "../components/ValidationMessages.js";
import type { PortalInput } from "../inputs.js";
import { info, stage, step } from "../log.js";
import { privateOtpLink } from "../privateOtpLink.js";
import { reply, validation } from "../replies.js";
import type { Session } from "../session.js";

export class RequestVerification {
  private challengeId?: string;
  private link?: Awaited<ReturnType<typeof privateOtpLink>>;
  private manual = false;

  constructor(private readonly session: Session) {}

  // An empty result means the verified application is open.
  async login(input: PortalInput): Promise<CallToolResult | undefined> {
    stage("checking the login form");
    const { verification, action, email } = this.session;
    // The user can finish in Chrome while chat still holds the email CAPTCHA.
    if (this.challengeId && await this.session.application.isOpen()) {
      this.close();
      return;
    }
    if (!input.answer && (this.link || this.manual)) return this.wait();

    const current = verification.email.checkpoint();
    try {
      if (input.answer) {
        if (!this.challengeId || this.challengeId !== input.challengeId) throw new Error("The answer was not sent. Use only the latest login CAPTCHA.");
        this.challengeId = undefined;
        stage("requesting email OTP");
        const result = await verification.requestOtp(email, input.answer);
        if (result === "rejected") return this.showCaptcha("rejected");

        stage("preparing private verification");
        this.link = await privateOtpLink(this.session);
        const fields = this.link.hasCaptcha ? "email OTP and security code" : "email OTP";
        return reply(`[Enter the RTI ${fields} privately](${this.link.url}). The link stays available for up to five minutes. You can also verify in the existing Chrome window. Keep codes out of chat.\nShow the link now, then call login with just the same email to wait.`);
      }

      if (this.challengeId) return reply("Wait for the user's answer to the displayed CAPTCHA. Call login with the same email, answer and internal challengeId " + this.challengeId);
      stage("preparing email verification");
      await verification.email.fill(email, action === "status" ? input.registration : undefined);
      if (action !== "request") return reply("Complete verification in Chrome, then use save_record when the result appears.");
      if (input.verification === "chat") return this.showCaptcha();
      this.manual = true;
      return reply("Complete verification in Chrome. Call login with just the same email to wait for the application.");
    } catch (error) {
      if (!(error instanceof FormValidationError) || !await step("checking whether the login form is still open", current)) throw error;
      return validation(reply(error.message + " Correct the indicated login details in the same window with login. "
        + "A different request email requires a new undertaking."), error.issues);
    }
  }

  private async showCaptcha(retry?: "rejected") {
    const bytes = await step("capturing the login CAPTCHA", () => this.session.verification.emailChallenge());
    this.challengeId = randomUUID();
    if (retry) info("captcha.retry", { step: "email", reason: retry });
    const message = "The portal rejected the security code.";
    const notice = retry ? message + " " : "";
    const result = await step("preparing the login CAPTCHA for chat", () => chatImage(this.session.page, bytes, "RTI Online CAPTCHA",
      notice + "Ask only for the user's answer. Call login with the same email, answer and internal challengeId " + this.challengeId));
    return retry ? validation(result, [{ field: "CAPTCHA", message }]) : result;
  }

  private async wait() {
    stage("verifying the email");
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
      if (retry) return validation(reply(retry + " Continue in the same private tab. Keep waiting with login. Never request private codes in chat."),
        [{ field: "Email verification", message: retry }]);
      throw new Error(signal.reason.message + " Stop polling and check the existing window.");
    }
    await this.session.verification.checkPending(!!this.link);
    info("verification.pending");
    return reply(this.link?.active
      ? "Verification is pending. Keep waiting with login and the same email. Do not reopen the portal."
      : "Wait for the user to finish in Chrome, then call login with just the same email.");
  }

  close() {
    this.challengeId = undefined;
    this.link?.close();
  }
}
