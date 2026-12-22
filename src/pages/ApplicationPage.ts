import { errors, type Locator, type Page } from "playwright-core";
import { ApplicantDetails } from "../components/ApplicantDetails.js";
import { AuthoritySelector } from "../components/AuthoritySelector.js";
import { Captcha } from "../components/Captcha.js";
import { PortalForm } from "../components/PortalForm.js";
import { checkFilledForm } from "../components/ValidationMessages.js";
import type { Draft } from "../inputs.js";
import { performAction } from "../utils/action.js";
import { onPortal, type PortalContext } from "../utils/activity.js";
import { named, pageContext } from "../utils/browserLog.js";
import { buttonOrLink } from "../utils/controls.js";

const requestText = "textarea:visible";

export class ApplicationPage {
  readonly applicant: ApplicantDetails;
  readonly authority: AuthoritySelector;
  readonly captcha: Captcha;
  private readonly form: PortalForm;
  private readonly request: Locator;
  private readonly securityCode: Locator;
  private readonly next: Locator;
  private readonly payment: Locator;

  static requestField(page: Page) {
    return named(page.locator("form " + requestText), "request");
  }

  private readonly context: PortalContext;

  constructor(context: PortalContext) {
    this.context = pageContext(context, "ApplicationPage");
    const { page, activity } = this.context;
    const root = named(page.locator("form").filter({ has: page.locator(requestText) }), "applicationForm");
    this.form = new PortalForm(root, activity);
    this.applicant = new ApplicantDetails(this.form);
    this.authority = new AuthoritySelector(this.form);
    this.captcha = new Captcha(root, activity);
    this.request = named(root.locator(requestText), "request");
    this.securityCode = named(Captcha.mask(this.form), "securityCode");
    this.next = named(root.getByRole("button", { name: /^(Preview|Submit)( RTI)?( Request)?$/i }), "preview");
    this.payment = named(buttonOrLink(page, /^(?:Make Payment|Pay(?: Now)?|Proceed to Payment|Payment Gateway)$/i), "payment");
  }

  async isOpen() {
    return onPortal(this.context.page) && await this.form.root.isVisible();
  }

  async waitForForm(signal?: AbortSignal) {
    // Manual verification in Chrome may have succeeded after the private link stopped.
    if (await this.isOpen()) return true;
    signal?.throwIfAborted();
    try {
      await this.form.root.waitFor({ timeout: 35_000, signal });
      return true;
    } catch (error) {
      if (signal?.aborted || !(error instanceof errors.TimeoutError)) throw error;
      return false;
    }
  }

  async ready() {
    if (!onPortal(this.context.page)) throw new Error("Return to RTI Online before filling the application.");
    await this.context.activity.ready(this.request);
  }

  async enterRequest(text: string) {
    await this.form.fill(this.request, text);
    if (await this.request.inputValue() !== text) throw new Error("The portal changed the draft. Review the text before continuing.");
  }

  checkpoint(draft: Draft, email: string) {
    const current = this.form.checkpoint();
    return async () => await current() && await this.request.inputValue() === draft.text
      && await this.authority.matches(draft.authority) && await this.applicant.matchesEmail(email);
  }

  validate() {
    return checkFilledForm(this.form.root, this.captcha.input);
  }

  async savePreview(path: string) {
    const { page, activity } = this.context;
    await activity.ready(named(this.next.or(this.payment).or(this.securityCode).filter({ visible: true }).first(), "previewControls"));
    await page.screenshot({ path, fullPage: true, mask: [this.securityCode] });
  }

  async needsPreview() {
    return !await this.securityCode.filter({ visible: true }).first().isVisible() && !await this.payment.first().isVisible();
  }

  async preview() {
    const { page, activity } = this.context;
    const preview = named(page.getByText(/^(?:RTI (?:Request )?Preview|Preview of (?:the )?RTI Request|Enter Security Code)/i), "previewHeading");
    await performAction(this.next, activity, this.payment.or(preview));
  }
}
