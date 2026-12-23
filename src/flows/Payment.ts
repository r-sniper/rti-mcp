import type { CallToolResult } from "@modelcontextprotocol/server";
import { chatImage } from "../chat-image.js";
import { manual, type PaymentMethod } from "../inputs.js";
import { stage } from "../log.js";
import { PaymentPage } from "../pages/PaymentPage.js";
import { SbiGatewayPage } from "../pages/SbiGatewayPage.js";
import { reply } from "../replies.js";
import type { Session } from "../session.js";
import { isTimeout } from "../utils/errors.js";

const paymentNotice = " Authorize payment yourself. Do not pay twice. Keep bank details and codes out of chat.";

function paymentError(instruction: string) {
  return { ...reply(instruction + paymentNotice), isError: true };
}

export class Payment {
  private readonly payment: PaymentPage;
  private started = false;

  constructor(private readonly session: Session, readonly draftId: string) {
    this.payment = new PaymentPage(session);
  }

  async checkScreen() {
    if (this.started || !await this.payment.ready()) {
      throw new Error("Could not confirm the current ₹10 payment screen. Check the existing request and payment status before continuing. Do not pay twice.");
    }
  }

  private async handoff(instruction: string) {
    stage("showing the payment window in Chrome");
    await this.session.showBrowser();
    return { ...reply(instruction + paymentNotice), isError: false };
  }

  async open(choice: PaymentMethod): Promise<CallToolResult> {
    stage("checking for a previous payment attempt");
    // Reserve the handoff before any browser work, including manual payment.
    if (this.started) throw new Error("Payment was already attempted. Check its status before continuing.");
    this.started = true;
    if (choice === manual) return this.handoff("Choose the method in the current Chrome window.");
    try {
      stage("opening the payment gateway");
      if (!await this.payment.openGateway()) return paymentError("Check the payment screen and fee in Chrome.");
      stage("checking the selected payment method on the gateway");
      const gateway = new SbiGatewayPage(this.session);
      if (!await gateway.ready(choice)) return paymentError("Check the payment gateway in Chrome.");
      if (choice === "UPI QR") {
        stage("checking the payment QR");
        const qr = await gateway.openUpi();
        if (!qr) return paymentError("UPI opened. Check the QR and fee directly on the gateway in Chrome.");
        stage("preparing the payment QR for chat");
        return chatImage(this.session.page, qr.bytes, "SBI UPI QR for this RTI",
          "RTI application fee ₹10. Gateway UPI ID " + qr.payee +
          ". Verify the recipient and ₹10 in your UPI app before approving there. Never share your PIN. If already debited, do not scan again.");
      }
      stage("opening the selected payment method");
      await gateway.openBankOrCard(choice);
      return this.handoff(choice + " opened in Chrome.");
    } catch (error) {
      if (!isTimeout(error)) throw error;
      return paymentError("The next payment screen could not be verified. Check the existing Chrome window without restarting the payment.");
    }
  }
}
