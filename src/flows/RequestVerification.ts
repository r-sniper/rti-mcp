import { randomUUID } from "node:crypto";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { chatImage } from "../chat-image.js";
import type { CaptchaInput } from "../inputs.js";
import { info, stage } from "../log.js";
import { privateOtpLink } from "../privateOtpLink.js";
import type { Session } from "../session.js";

export class RequestVerification {
  private challenge?: { id: string; bytes: Buffer };
  private link?: Awaited<ReturnType<typeof privateOtpLink>>;

  get verificationLink() {
    return this.link;
  }

  constructor(private readonly session: Session) {}

  async showCaptcha(retry?: "changed" | "rejected", previous?: Buffer): Promise<CallToolResult> {
    stage("email CAPTCHA");
    const { page, verification } = this.session;
    const bytes = await verification.emailChallenge(previous);
    const id = randomUUID();
    this.challenge = { id, bytes };
    if (retry) info("captcha.retry", { step: "email", reason: retry });
    const notice = retry === "rejected" ? "The portal rejected the security code. "
      : retry ? "The security code changed before submission. " : "";
    return chatImage(page, bytes, "RTI Online CAPTCHA",
      notice + "Ask the user for their answer to this image. Use only a fresh human answer with submit_captcha. Internal challengeId " + id);
  }

  async submit({ challengeId, answer }: CaptchaInput): Promise<CallToolResult> {
    stage("requesting email OTP");
    const { verification, email } = this.session;
    const challenge = this.challenge;
    if (challenge?.id !== challengeId) throw new Error("This CAPTCHA is no longer active. Continue in Chrome.");
    this.challenge = undefined;
    const outcome = await verification.requestOtp(email, challenge.bytes, answer);
    if (outcome === "changed") return this.showCaptcha("changed");
    if (outcome === "rejected") return this.showCaptcha("rejected", challenge.bytes);

    stage("preparing private verification");
    this.link = await privateOtpLink(this.session);
    const fields = this.link.hasCaptcha ? "email OTP and security code" : "email OTP";
    return { content: [{ type: "text", text: `[Enter the RTI ${fields} privately](${this.link.url}). The private tab stays available for up to five minutes. You can also verify in the existing Chrome window. Keep the OTP out of chat.\nShow the link now, then immediately call file_rti to wait for the verification result.` }] };
  }

  close() {
    this.challenge = undefined;
    this.link?.close();
  }
}
