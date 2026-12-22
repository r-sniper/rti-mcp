import { performAction } from "../utils/action.js";
import { onGateway, origin, sbiOrigins, type PortalContext } from "../utils/activity.js";
import { named, pageContext } from "../utils/browserLog.js";

export class PaymentPage {
  private readonly context: PortalContext;

  constructor(context: PortalContext) {
    this.context = pageContext(context, "PaymentPage");
  }

  static isPaymentUrl(url: URL) {
    return url.origin === origin && url.pathname === "/request/payment.php";
  }

  async openGateway() {
    const { page, activity } = this.context;
    if (!PaymentPage.isPaymentUrl(new URL(page.url()))) return false;

    // RTI bundles cards, net banking and UPI into a single online mode.
    const online = named(page.locator('input#OnlineModeId[type="radio"][name="OnlineMode"]'), "onlineMode");
    const form = named(page.locator("form").filter({ has: online }), "paymentForm");
    const gateway = named(form.locator('input[type="radio"][name="AssociateBank"][id="01"]'), "paymentGateway");
    const redirect = named(form.locator('input[type="submit"][name="SubmitPayment"][value="Pay"]'), "pay");
    if (!await redirect.isVisible()) return false;
    const text = await form.innerText();
    if (!/RTI\s+Fee\s*:?\s*(?:₹|Rs\.?|INR)?\s*10(?:\.0+)?(?=\s|$)/i.test(text)) return false;

    // Selecting online mode reveals a separate bank choice and the SBI redirect notice.
    await online.check();
    await activity.ready(gateway);
    if (!/directed\s+to\s+(?:the\s+)?SBI\s+Payment\s+Gateway/i.test(await form.innerText())) return false;
    await gateway.check();
    await activity.ready();
    const action = await redirect.evaluate((input: HTMLInputElement) =>
      input.hasAttribute("formaction") ? input.formAction : input.form!.action);
    if (!PaymentPage.isPaymentUrl(new URL(action))) return false;
    await performAction(redirect, activity, url => sbiOrigins.has(url.origin), { timeout: 12000 });
    return onGateway(page);
  }
}
