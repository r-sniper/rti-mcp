import type { Locator } from "playwright-core";
import { Captcha } from "../components/Captcha.js";
import { performAction } from "../utils/action.js";
import { onPortal, type PortalContext } from "../utils/activity.js";
import { named, pageContext } from "../utils/browserLog.js";
import { buttonOrLink } from "../utils/controls.js";
import { ActionError } from "../utils/errors.js";
import { ApplicationPage } from "./ApplicationPage.js";
import { PaymentPage } from "./PaymentPage.js";

export class PreviewPage {
  readonly captcha: Captcha;
  private readonly request: Locator;
  private readonly makePayment: Locator;
  private readonly url: string;

  private readonly context: PortalContext;

  constructor(context: PortalContext) {
    this.context = pageContext(context, "PreviewPage");
    const { page, activity } = this.context;
    this.url = page.url();
    this.captcha = new Captcha(page, activity);
    this.request = ApplicationPage.requestField(page);
    this.makePayment = named(buttonOrLink(page, /^Make Payment$/i), "makePayment");
  }

  isCurrent() {
    return onPortal(this.context.page) && this.context.page.url() === this.url;
  }

  async enterCaptcha(answer: string) {
    await this.captcha.enter(answer);
    await this.context.activity.ready();
  }

  hasMakePayment() {
    return this.makePayment.isVisible();
  }

  async submitForPayment(approvedText: string, previous?: Buffer) {
    const { activity } = this.context;
    if (!this.isCurrent()) throw new ActionError("The application page changed. Check the existing RTI window.");
    const requestVisible = await this.request.isVisible();
    if (requestVisible && await this.request.inputValue() !== approvedText) {
      throw new ActionError("The application text changed. Review the draft before proceeding.");
    }
    const outcome = await performAction(this.makePayment, activity, PaymentPage.isPaymentUrl, {
      captcha: true,
      confirmation: requestVisible ? { url: this.url, message: "Are you sure you want to submit RTI Request?" } : undefined,
    });
    // Only a confirmed application CAPTCHA rejection can reopen this handoff.
    if (previous && outcome === "captcha" && this.isCurrent()
      && await this.makePayment.isVisible() && await this.captcha.hasImageAndInput()
      && await this.request.isVisible() && await this.request.inputValue() === approvedText) {
      return this.captcha.refresh(previous);
    }
    if (outcome !== "advanced") throw new ActionError("The application did not advance. Check the existing RTI window.");
  }
}
