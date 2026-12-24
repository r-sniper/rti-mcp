import type { CallToolResult } from "@modelcontextprotocol/server";
import type { CaptchaChallenge } from "../components/Captcha.js";
import { FormValidationError } from "../components/ValidationMessages.js";
import type { PortalInput } from "../inputs.js";
import { debug, info, stage, step } from "../log.js";
import { privateOtpLink, type OtpChallenge, type VerificationUpdate } from "../privateOtpLink.js";
import { captchaReply, reply, validation } from "../replies.js";
import type { Session } from "../session.js";
import { openEmailVerification } from "./openPortal.js";

type Challenge = CaptchaChallenge & { currentOtp?: () => Promise<boolean> };

export class RequestVerification {
  private challenge?: Challenge;
  private link?: Awaited<ReturnType<typeof privateOtpLink>>;
  private manual = false;
  private restart = false;

  constructor(private readonly session: Session) {}

  // An empty result means the verified application is open.
  async login(input: PortalInput): Promise<CallToolResult | undefined> {
    stage("checking the login form");
    const { verification, action, email } = this.session;
    // The user can finish in Chrome while chat still holds a CAPTCHA.
    if ((this.challenge || this.restart) && await this.session.application.isOpen()) {
      this.close();
      return;
    }
    if (input.challengeId && input.challengeId !== this.challenge?.id) {
      throw new Error("The answer was not sent. Use only the latest login CAPTCHA.");
    }
    if (this.restart) {
      // Only an explicit rejection can restart verification for the same approved email.
      await openEmailVerification(this.session);
      this.restart = false;
    } else if (this.link || this.manual) return this.wait();

    if (this.challenge && !input.challengeId && input.verification !== "chrome") return this.present(this.challenge);
    if (this.challenge?.currentOtp) {
      const { id, image, currentOtp } = this.challenge;
      this.challenge = undefined;
      if (!await currentOtp()) throw new Error("The OTP screen changed. Check the existing RTI window.");
      if (!input.answer) debug("captcha.fallback", { step: "otp", challengeId: id });
      return this.openPrivateForm({ id, image, answer: input.answer });
    }

    const current = verification.email.checkpoint();
    try {
      if (this.challenge) {
        if (!input.answer) return this.showInChrome(this.challenge.id);
        if (input.answer.length > 2) throw new Error("The email CAPTCHA answer must be one or two characters. Never send the OTP.");
        const challengeId = this.challenge.id;
        this.challenge = undefined;
        stage("requesting email OTP");
        debug("captcha.submitting", { step: "email", challengeId, source: "client", answer: input.answer });
        const result = await verification.requestOtp(email, input.answer);
        debug("captcha.result", { step: "email", challengeId, outcome: result });
        if (result === "rejected") return this.emailCaptcha("rejected");

        const otp = await step("checking the OTP screen for a CAPTCHA", () => verification.otpChallenge());
        if (!otp) return this.openPrivateForm();
        this.challenge = otp;
        return this.present(this.challenge);
      }

      stage("preparing email verification");
      await verification.email.fill(email, action === "status" ? input.registration : undefined);
      if (action !== "request") return reply("The lookup is open in Chrome for user verification.",
        { status: "lookup_pending", verification: "chrome" });
      if (!this.manual && input.verification === "chat") return this.emailCaptcha();
      this.manual = true;
      return this.pending();
    } catch (error) {
      if (!(error instanceof FormValidationError) || !await step("checking whether the login form is still open", current)) throw error;
      return validation(reply(error.message + " The login form is still editable."), error.issues);
    }
  }

  private present({ id, image, currentOtp }: Challenge) {
    const screen = currentOtp ? "otp" : "email";
    return captchaReply(image, `CAPTCHA on the ${currentOtp ? "OTP" : "email"} screen. challengeId ${id}`,
      { status: "captcha_required", screen, challengeId: id });
  }

  private async emailCaptcha(retry?: "rejected") {
    this.challenge = await step("capturing the login CAPTCHA", () => this.session.verification.emailChallenge());
    if (!retry) return this.present(this.challenge);
    info("captcha.retry", { step: "email", reason: retry });
    const message = "The portal rejected the security code.";
    return validation(await this.showInChrome(this.challenge.id, message + " "), [{ field: "CAPTCHA", message }]);
  }

  private async showInChrome(id: string, notice = "") {
    stage("showing the login CAPTCHA in Chrome");
    debug("captcha.fallback", { step: "email", challengeId: id });
    await this.session.showBrowser();
    await this.session.verification.email.captcha.focus();
    return reply(notice + "The email CAPTCHA is visible in Chrome. challengeId " + id,
      { status: "captcha_required", screen: "email", challengeId: id, captcha: "chrome" });
  }

  private async openPrivateForm(captcha?: OtpChallenge) {
    stage("preparing private verification");
    this.link = await privateOtpLink(this.session, captcha);
    const fields = captcha && !captcha.answer ? "email OTP and security code" : "email OTP";
    return reply(`[Enter the RTI ${fields} privately](${this.link.url}). The link is valid for up to five minutes.`,
      { status: "verification_pending", verification: "private_tab" });
  }

  private pending() {
    const verification = this.link?.active ? "private_tab" : "chrome";
    return reply("Verification is pending in " + (verification === "private_tab" ? "the private tab." : "Chrome."),
      { status: "verification_pending", verification });
  }

  private async wait() {
    stage("verifying the email");
    const link = this.link;
    const signal = link?.signal;
    try {
      if (await this.session.application.waitForForm(signal)) {
        info("application.ready");
        this.close();
        return;
      }
    } catch (error) {
      if (!link || !signal?.aborted) throw error;
      return this.problem(link.takeUpdate());
    }
    // The private tab owns its retries. The previous error can still be visible
    // in Chrome until the user submits the correction.
    if (!link?.active) {
      const rejection = await this.session.verification.checkPending();
      if (rejection) return this.problem({
        ...rejection, nextAction: rejection.retry ? "retry_chrome" : "restart_verification",
      });
    }
    info("verification.pending");
    return this.pending();
  }

  private problem({ reason, message, nextAction }: VerificationUpdate) {
    if (nextAction !== "retry_private") {
      this.close();
      this.restart = nextAction === "restart_verification";
      if (!this.restart) this.manual = true;
    }
    info("verification.outcome", { reason, nextAction });
    if (nextAction === "check_portal") {
      return { ...reply(message, { status: "verification_unconfirmed", reason, nextAction }), isError: true };
    }
    return validation(reply(message, { reason, nextAction }), [{ field: "Email verification", message }]);
  }

  close() {
    this.challenge = undefined;
    this.link?.close();
    this.link = undefined;
  }
}
