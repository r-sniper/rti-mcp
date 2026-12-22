import { randomUUID } from "node:crypto";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { chatImage } from "../chat-image.js";
import { manual, type PaymentMethod } from "../inputs.js";
import { info, stage } from "../log.js";
import { PaymentPage } from "../pages/PaymentPage.js";
import { PreviewPage } from "../pages/PreviewPage.js";
import { SbiGatewayPage } from "../pages/SbiGatewayPage.js";
import { reply } from "../replies.js";
import type { Session } from "../session.js";
import { isTimeout } from "../utils/errors.js";

const captchaNotices = {
  changed: "The application CAPTCHA image changed before submission.",
  rejected: "RTI Online rejected the security code.",
  methodChanged: "The payment method changed. Confirm the answer for this choice.",
};

const paymentNotice = " Authorize payment yourself. Do not pay twice. Keep bank details and codes out of chat.";

function paymentError(instruction: string) {
  return { ...reply(instruction + paymentNotice), isError: true };
}

export class Payment {
  private challenge?: { id: string; method: PaymentMethod; bytes: Buffer };
  private started = false;
  private readonly preview: PreviewPage;

  constructor(private readonly session: Session, private readonly approvedText: string) {
    this.preview = new PreviewPage(session);
  }

  get selectedMethod() {
    return this.challenge?.method;
  }

  private async handoff(instruction: string) {
    await this.session.showBrowser();
    return { ...reply(instruction + paymentNotice), isError: false };
  }

  private async askCaptcha(choice: PaymentMethod, bytes: Buffer, retry?: keyof typeof captchaNotices) {
    const id = randomUUID();
    this.challenge = { id, method: choice, bytes };
    if (retry) info("captcha.retry", { step: "application", reason: retry });
    const notice = retry ? captchaNotices[retry] + " " : "";
    const prompt = await chatImage(this.session.page, bytes, "RTI application CAPTCHA",
      notice + "Payment method saved. Tell the user their answer submits the approved RTI request for payment. Ask only for the answer to this image. Call select_payment with draftId, applicationCaptcha and internal challengeId " + id + ". Omit method.");
    this.started = false;
    return prompt;
  }

  async open(choice: PaymentMethod, captcha?: string, challengeId?: string): Promise<CallToolResult> {
    stage("preparing payment");
    const { preview } = this;
    if (this.started) throw new Error("This handoff was already attempted. Check Chrome and the payment status before any further action.");
    // Reserve this handoff before the first await so two tool calls cannot both proceed.
    this.started = true;
    if (choice === manual) return this.handoff("Choose the method in the current Chrome window.");
    if (!preview.isCurrent()) return paymentError("The page changed. Check the existing Chrome window.");

    try {
      if (this.challenge || await preview.captcha.isPresent()) {
        stage("application security code");
        if (!await preview.captcha.hasImageAndInput()) return paymentError("Complete the application security code in Chrome.");
        const bytes = await preview.captcha.screenshot();
        const pending = this.challenge;
        if (!pending) return this.askCaptcha(choice, bytes);
        if (!bytes.equals(pending.bytes)) return this.askCaptcha(choice, bytes, "changed");
        if (choice !== pending.method) return this.askCaptcha(choice, bytes, "methodChanged");
        if (!captcha) {
          this.started = false;
          return reply("The payment method is saved and the same CAPTCHA is still active. Call select_payment with draftId, the user's applicationCaptcha and internal challengeId " + pending.id + ". Omit method.");
        }
        if (challengeId !== pending.id) {
          this.started = false;
          throw new Error("The challenge ID is missing or does not match the active application CAPTCHA. No answer was submitted. Use only the answer for the latest image.");
        }
        await preview.enterCaptcha(captcha);
      }

      if (await preview.hasMakePayment()) {
        stage("submitting the application for payment");
        const fresh = await preview.submitForPayment(this.approvedText, this.challenge?.bytes);
        if (fresh) return this.askCaptcha(choice, fresh, "rejected");
      }
      stage("opening the payment gateway");
      const payment = new PaymentPage(this.session);
      if (!await payment.openGateway()) return paymentError("Check the payment screen and fee in Chrome.");
      stage("opening the selected payment method");
      const gateway = new SbiGatewayPage(this.session);
      if (!await gateway.ready(choice)) return paymentError("Check the payment gateway in Chrome.");
      if (choice === "UPI QR") {
        stage("checking the payment QR");
        const qr = await gateway.openUpi();
        if (!qr) return paymentError("UPI opened. Check the QR and fee directly on the gateway in Chrome.");
        return chatImage(this.session.page, qr.bytes, "SBI UPI QR for this RTI",
          "RTI application fee ₹10. Gateway UPI ID " + qr.payee +
          ". Verify the recipient and ₹10 in your UPI app before approving there. Never share your PIN. If already debited, do not scan again.");
      }
      await gateway.openBankOrCard(choice);
      return this.handoff(choice + " opened in Chrome.");
    } catch (error) {
      if (!isTimeout(error)) throw error;
      return paymentError("The next payment screen could not be verified. Check the existing Chrome window without restarting the payment.");
    }
  }
}
