import type { CallToolResult } from "@modelcontextprotocol/server";
import { chatImage } from "../chat-image.js";
import { manual, type PaymentMethod } from "../inputs.js";
import { stage } from "../log.js";
import { PaymentPage } from "../pages/PaymentPage.js";
import { SbiGatewayPage } from "../pages/SbiGatewayPage.js";
import { reply } from "../replies.js";
import type { Session } from "../session.js";
import { ActionError, isTimeout } from "../utils/errors.js";

const paymentNotice = " Authorize payment yourself. Do not pay twice. Keep bank details and codes out of chat.";
const checkStatus = "Use the existing Chrome window. If the outcome is unclear, check RTI history or reconciliation. Do not restart payment.";
const progress = {
  opening: "RTI Online showed the ₹10 fee. The SBI gateway has not been confirmed.",
  gateway: "The SBI gateway opened. The selected payment method has not been confirmed.",
  method: "The selected payment method opened.",
  manual: "You chose to pay in Chrome.",
};

function paymentError(problem: string) {
  return { ...reply(problem + " " + checkStatus), isError: true };
}

export class Payment {
  private readonly payment: PaymentPage;
  private attempt?: keyof typeof progress;

  constructor(private readonly session: Session, readonly draftId: string) {
    this.payment = new PaymentPage(session);
  }

  get lastStep() {
    return this.attempt ? progress[this.attempt] + " " + checkStatus : "The ₹10 payment screen was confirmed. The tool has not started a payment.";
  }

  private checkNotStarted() {
    if (this.attempt) throw new Error(progress[this.attempt] + " No new payment was started. " + checkStatus);
  }

  async checkScreen() {
    this.checkNotStarted();
    if (!await this.payment.ready()) {
      throw new Error("Could not confirm the current ₹10 payment screen. Check the existing request and payment status before continuing. Do not pay twice.");
    }
  }

  private async handoff(method: PaymentMethod) {
    stage("showing the payment window in Chrome");
    await this.session.showBrowser();
    const message = method === manual ? "Payment options are open in Chrome." : method + " opened in Chrome.";
    return reply(message + paymentNotice, { status: "payment_handoff", method });
  }

  async open(choice: PaymentMethod): Promise<CallToolResult> {
    stage("checking for a previous payment attempt");
    // Reserve this draft before the first await. Never release it on a timeout or error.
    this.checkNotStarted();
    if (choice === manual) {
      this.attempt = "manual";
      return this.handoff(choice);
    }
    this.attempt = "opening";
    try {
      stage("opening the payment gateway");
      if (!await this.payment.openGateway()) return paymentError("Could not verify the ₹10 payment screen or SBI redirect.");
      this.attempt = "gateway";
      stage("checking the selected payment method on the gateway");
      const gateway = new SbiGatewayPage(this.session);
      if (!await gateway.ready(choice)) return paymentError(progress.gateway);
      if (choice === "UPI QR") {
        stage("checking the payment QR");
        const qr = await gateway.openUpi();
        this.attempt = "method";
        if (!qr) return paymentError("UPI opened. Verify the QR and fee directly on SBI.");
        stage("preparing the payment QR for chat");
        const image = await chatImage(this.session.page, qr.bytes, "SBI UPI QR for this RTI",
          "RTI application fee ₹10. Gateway UPI ID " + qr.payee +
          ". Verify the recipient and ₹10 in your UPI app before approving there. Never share your PIN. If already debited, do not scan again.");
        return { ...image, structuredContent: { status: "payment_handoff", method: choice } };
      }
      stage("opening the selected payment method");
      await gateway.openBankOrCard(choice);
      this.attempt = "method";
      return this.handoff(choice);
    } catch (error) {
      if (!isTimeout(error) && !(error instanceof ActionError)) throw error;
      return paymentError(progress[this.attempt]);
    }
  }
}
