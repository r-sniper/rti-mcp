import type { Locator } from "playwright-core";
import { performAction } from "../utils/action.js";
import type { Activity } from "../utils/activity.js";
import { named } from "../utils/browserLog.js";
import { Captcha } from "./Captcha.js";
import { PortalForm } from "./PortalForm.js";
import { checkFilledForm, FormValidationError } from "./ValidationMessages.js";

export class EmailForm {
  static readonly emailSelector = 'input[name="Email" i]';
  readonly captcha: Captcha;
  private readonly email: Locator;
  private readonly registration: Locator;
  private readonly submit: Locator;
  private readonly form: PortalForm;

  constructor(form: Locator, private readonly activity: Activity) {
    this.form = new PortalForm(form, activity);
    this.email = named(form.locator(EmailForm.emailSelector), "email", "EmailForm");
    this.registration = named(form.locator('input[name="registration_no"]'), "registration", "EmailForm");
    this.captcha = new Captcha(form, activity, "email");
    this.submit = named(form.getByRole("button", { name: "Submit", exact: true }), "submit", "EmailForm");
  }

  checkpoint() {
    return this.form.checkpoint();
  }

  async prepare(email: string, registration?: string) {
    await this.activity.ready(this.email);
    await this.form.fill(this.email, email);
    if (registration) await this.form.fill(this.registration, registration);
    await this.captcha.clearAnswer();
    await this.captcha.focus();
    const issues = [];
    if (await this.email.inputValue() !== email) issues.push({ field: "Email", message: "The form did not retain the email." });
    if (await this.registration.isVisible()) {
      const value = await this.registration.inputValue();
      if (!value || registration && value !== registration) {
        issues.push({ field: "Registration number", message: "Check the registration number." });
      }
    }
    if (issues.length) throw new FormValidationError(issues);
    await checkFilledForm(this.form.root, this.captcha.input);
  }

  async challenge(previous?: Buffer) {
    await this.activity.ready(this.captcha.image);
    return previous ? this.captcha.refresh(previous) : this.captcha.screenshot();
  }

  async requestOtp(email: string, challenge: Buffer, answer: string, destination: Locator) {
    if (await this.email.inputValue() !== email) {
      throw new FormValidationError([{ field: "Email", message: "The verification email changed." }]);
    }
    if (!challenge.equals(await this.captcha.screenshot())) return "changed";
    await this.captcha.enter(answer);
    return performAction(this.submit, this.activity, destination, { captcha: true });
  }

  async restoreEmail(email: string) {
    if (!await this.email.isVisible()) return false;
    if (!await this.email.inputValue()) await this.email.fill(email);
    return true;
  }
}
