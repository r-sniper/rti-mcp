import type { Locator } from "playwright-core";
import { PortalForm } from "../components/PortalForm.js";
import { performAction } from "../utils/action.js";
import { onGateway, origin, sbiOrigins, type PortalContext } from "../utils/activity.js";
import { named, pageContext } from "../utils/browserLog.js";

export class PaymentPage {
  private readonly context: PortalContext;

  private readonly online: Locator;
  private readonly form: Locator;
  private readonly redirect: Locator;
  private readonly current: () => Promise<boolean>;

  constructor(context: PortalContext) {
    this.context = pageContext(context, "PaymentPage");
    const { page, activity } = this.context;
    this.online = named(page.locator('input#OnlineModeId[type="radio"][name="OnlineMode"]'), "onlineMode");
    this.form = named(page.locator("form").filter({ has: this.online }), "paymentForm");
    this.redirect = named(this.form.locator('input[type="submit"][name="SubmitPayment"][value="Pay"]'), "pay");
    this.current = new PortalForm(this.form, activity).checkpoint();
  }

  static isPaymentUrl(url: URL) {
    return url.origin === origin && url.pathname === "/request/payment.php";
  }

  async ready() {
    return PaymentPage.isPaymentUrl(new URL(this.context.page.url())) && await this.current()
      && await this.redirect.isVisible()
      && /RTI\s+Fee\s*:?\s*(?:₹|Rs\.?|INR)?\s*10(?:\.0+)?(?=\s|$)/i.test(await this.form.innerText());
  }

  async openGateway() {
    const { page, activity } = this.context;
    const { online, form, redirect } = this;
    const gateway = named(form.locator('input[type="radio"][name="AssociateBank"][id="01"]'), "paymentGateway");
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
