import type { Locator } from "playwright-core";
import { PaymentForm } from "../components/PaymentForm.js";
import { PortalForm } from "../components/PortalForm.js";
import { performAction } from "../utils/action.js";
import { onGateway, origin, sbiOrigins, type PortalContext } from "../utils/activity.js";
import { named, pageContext } from "../utils/browserLog.js";

// Only the complete RTI redirect notice is approved. A matching prefix is insufficient.
const sbiRedirectNotice = `This link shall take you to a SBI payment gateway which is outside of this website ${origin}. `
  + "For any non-opening/timeout/any other issues regarding the SBI payment gateway, please contact SBI Officials "
  + "(cmebc.00691@sbi.co.in, integration.inb@sbi.co.in with complete details transaction ref. no., bank ref.no, Screenshot of the error)."
  + "The major reasons for failure are due to Business declines,Business Decline are as under: "
  + "1.  Customer has set e-Commerce flag as Disabled for Debit / Credit Card. "
  + "2.  Customer either closed the internet browser or not proceeded further with the transaction resulting into session timeout."
  + "3.  Wrong OTP or no OTP entered by customer. 4.  Wrong details of cards entered by customers like Card No, CVV, expiry date. "
  + "5.  Insufficient balance in customer’s account."
  + "6.  Customer cancelled the transaction and reinitiated with different mode of payment (say from Debit card to UPI etc.). "
  + "7.  Customer received collect request for payment in UPI app, but not completed the payment within time limit.";

export class PaymentPage {
  private readonly context: PortalContext;

  private readonly form: PaymentForm;
  private readonly root: Locator;
  private readonly redirect: Locator;
  private readonly current: () => Promise<boolean>;

  constructor(context: PortalContext) {
    this.context = pageContext(context, "PaymentPage");
    const { page, activity } = this.context;
    this.root = named(page.locator("form").filter({ has: page.locator(PaymentForm.onlineSelector) }), "paymentForm");
    this.redirect = named(this.root.locator('input[type="submit"][name="SubmitPayment"][value="Pay"]'), "pay");
    const portal = new PortalForm(this.root, activity);
    this.form = new PaymentForm(portal);
    this.current = portal.checkpoint();
  }

  static isPaymentUrl(url: URL) {
    return url.origin === origin && url.pathname === "/request/payment.php";
  }

  async ready() {
    return PaymentPage.isPaymentUrl(new URL(this.context.page.url())) && await this.current()
      && await this.redirect.isVisible()
      && /RTI\s+Fee\s*:?\s*(?:₹|Rs\.?|INR)?\s*10(?:\.0+)?(?=\s|$)/i.test(await this.root.innerText());
  }

  async openGateway() {
    const { page, activity } = this.context;
    const { form, redirect } = this;
    const url = page.url();
    if (!await form.fill() || !await this.ready()) return false;
    const action = await redirect.evaluate((input: HTMLInputElement) =>
      input.hasAttribute("formaction") ? input.formAction : input.form!.action);
    if (!PaymentPage.isPaymentUrl(new URL(action)) || !await form.verify()) return false;
    await performAction(redirect, activity, destination => sbiOrigins.has(destination.origin), {
      timeout: 12000,
      confirmation: { url, message: sbiRedirectNotice, waitForRedirectOnDismissal: true },
    });
    return onGateway(page);
  }
}
