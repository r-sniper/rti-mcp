import type { Locator } from "playwright-core";
import { performAction } from "../utils/action.js";
import type { Activity } from "../utils/activity.js";
import { named } from "../utils/browserLog.js";
import { Captcha } from "./Captcha.js";
import { TextBox } from "./fields/TextBox.js";
import { PortalForm } from "./PortalForm.js";
import { checkFilledForm, FormChecks } from "./ValidationMessages.js";

export class EmailForm {
  static readonly emailSelector = 'input[name="Email" i]';
  readonly captcha: Captcha;
  private readonly email: TextBox;
  private readonly registration: TextBox;
  private readonly submit: Locator;
  private readonly form: PortalForm;

  constructor(form: Locator, private readonly activity: Activity) {
    this.form = new PortalForm(form, activity);
    this.email = new TextBox(named(form.locator(EmailForm.emailSelector), "email", "EmailForm"), activity);
    this.registration = new TextBox(named(form.locator('input[name="registration_no"]'), "registration", "EmailForm"), activity);
    this.captcha = new Captcha(form, activity, "email");
    this.submit = named(form.getByRole("button", { name: "Submit", exact: true }), "submit", "EmailForm");
  }

  checkpoint() {
    return this.form.checkpoint();
  }

  async fill(email: string, registration?: string) {
    await this.activity.ready(this.email.locator);
    const checks = new FormChecks();
    checks.add("Email", await this.email.fill(email));
    if (registration) checks.add("Registration number", await this.registration.fill(registration));
    await this.captcha.clearAnswer();
    await this.captcha.focus();
    await this.verify(email, registration, checks);
    await checkFilledForm(this.form.root, this.captcha.input);
  }

  async verify(email: string, registration?: string, checks = new FormChecks()) {
    checks.add("Email", await this.email.verify(email));
    if (registration) {
      checks.add("Registration number", await this.registration.verify(registration));
    } else if (await this.registration.locator.isVisible() && (await this.registration.verify("")).matches) {
      checks.report("Registration number", "Check the registration number.");
    }
    checks.assertValid();
  }

  async challenge(previous?: Buffer) {
    await this.activity.ready(this.captcha.image);
    return previous ? this.captcha.refresh(previous) : this.captcha.screenshot();
  }

  async requestOtp(email: string, challenge: Buffer, answer: string, destination: Locator) {
    await this.verify(email);
    if (!challenge.equals(await this.captcha.screenshot())) return "changed";
    if (!(await this.captcha.fill(answer)).matches) return "changed";
    await this.verify(email);
    return performAction(this.submit, this.activity, destination, { captcha: true });
  }

  async restoreEmail(email: string) {
    if (!await this.email.locator.isVisible()) return false;
    if ((await this.email.verify("")).matches) await this.email.fill(email);
    await this.verify(email);
    return true;
  }
}
