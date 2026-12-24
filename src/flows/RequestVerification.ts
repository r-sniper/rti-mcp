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
  private waiting?: Promise<CallToolResult | undefined>;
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
      if (!await verification.canRestart()) return this.problem({
        reason: "page_changed", nextAction: "check_portal",
        message: "The verification page has changed. Check the existing RTI Online window. Verification was not restarted.",
      });
      await openEmailVerification(this.session);
      this.restart = false;
    } else if (this.link || this.manual) {
      // Overlapping progress checks share one result and consume the update once.
      stage("verifying the email");
      return this.waiting ??= this.wait().finally(() => { this.waiting = undefined; });
    }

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
      if (action !== "request") return reply("Complete verification in Chrome, then use save_record when the result appears.");
      if (!this.manual && input.verification === "chat") return this.emailCaptcha();
      this.manual = true;
      return reply("Complete verification in Chrome. Call login with just the same email to wait for the application.");
    } catch (error) {
      if (!(error instanceof FormValidationError) || !await step("checking whether the login form is still open", current)) throw error;
      return validation(reply(error.message + " Correct the indicated login details in the same window with login. "
        + "A different request email requires a new undertaking."), error.issues);
    }
  }

  private present({ id, image, currentOtp }: Challenge) {
    const screen = currentOtp ? "OTP screen" : "email screen";
    return captchaReply(image, `RTI CAPTCHA on the ${screen}. If permitted and clear, solve the image and call login with the same email, challengeId ${id} and answer. `
      + "If you cannot answer, call login with the same email and challengeId only to show it to the user. Never ask for an OTP in chat.");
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
    return reply(notice + "Ask the user to read the security image in the RTI Online Chrome window and reply with only its answer. "
      + "Call login with the same email, answer and internal challengeId " + id);
  }

  private async openPrivateForm(captcha?: OtpChallenge) {
    stage("preparing private verification");
    this.link = await privateOtpLink(this.session, captcha);
    const fields = captcha && !captcha.answer ? "email OTP and security code" : "email OTP";
    return reply(`[Enter the RTI ${fields} privately](${this.link.url}). The link stays available for up to five minutes. You can also verify in the existing Chrome window. Keep codes out of chat.\nShow the link now, then call login with just the same email to wait.`);
  }

  private async wait() {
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
    if (link?.active && !await link.canSubmit()) return this.problem({
      reason: "page_changed", nextAction: "check_portal",
      message: "The private form can no longer submit to the current verification page. Check the RTI Online window.",
    });
    const rejection = await this.session.verification.checkPending();
    if (rejection) return this.problem({
      ...rejection, nextAction: rejection.recovery === "retry" ? "retry_chrome" : rejection.recovery,
    });
    info("verification.pending");
    return reply(this.link?.active
      ? "Verification is pending. Keep waiting with login and the same email. Do not reopen the portal."
      : "Wait for the user to finish in Chrome, then call login with just the same email.");
  }

  private problem({ reason, message, nextAction }: VerificationUpdate) {
    if (nextAction !== "retry_private") {
      if (this.link) message += " The private link is closed.";
      this.close();
      this.restart = nextAction === "restart_verification";
      if (!this.restart) this.manual = true;
    }
    info("verification.outcome", { reason, nextAction });
    if (nextAction === "check_portal") {
      return { ...reply(message), structuredContent: { status: "verification_unconfirmed", reason, nextAction }, isError: true };
    }
    const recovery = {
      retry_private: "Continue in the same private tab.",
      retry_chrome: "Verification is still open in Chrome.",
      restart_verification: "A new login with the same email can restart verification.",
    };
    const result = validation(reply(message + " " + recovery[nextAction]), [{ field: "Email verification", message }]);
    return { ...result, structuredContent: { ...result.structuredContent, reason, nextAction } };
  }

  close() {
    this.challenge = undefined;
    this.link?.close();
    this.link = undefined;
  }
}
