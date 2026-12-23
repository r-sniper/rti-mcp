import type { Locator } from "playwright-core";
import { PaymentForm } from "../components/PaymentForm.js";
import { PortalForm } from "../components/PortalForm.js";
import { performAction } from "../utils/action.js";
import { onGateway, origin, sbiOrigins, type PortalContext } from "../utils/activity.js";
import { named, pageContext } from "../utils/browserLog.js";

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
    if (!await form.fill()) return false;
    const action = await redirect.evaluate((input: HTMLInputElement) =>
      input.hasAttribute("formaction") ? input.formAction : input.form!.action);
    if (!PaymentPage.isPaymentUrl(new URL(action)) || !await form.verify()) return false;
    await performAction(redirect, activity, url => sbiOrigins.has(url.origin), { timeout: 12000 });
    return onGateway(page);
  }
}
