import type { Locator } from "playwright-core";
import { performAction } from "../utils/action.js";
import type { Activity } from "../utils/activity.js";
import { named } from "../utils/browserLog.js";
import { Captcha } from "./Captcha.js";

export class EmailForm {
  static readonly emailSelector = 'input[name="Email" i]';
  readonly captcha: Captcha;
  private readonly email: Locator;
  private readonly registration: Locator;
  private readonly submit: Locator;

  constructor(form: Locator, private readonly activity: Activity) {
    this.email = named(form.locator(EmailForm.emailSelector), "email", "EmailForm");
    this.registration = named(form.locator('input[name="registration_no"]'), "registration", "EmailForm");
    this.captcha = new Captcha(form, activity, "email");
    this.submit = named(form.getByRole("button", { name: "Submit", exact: true }), "submit", "EmailForm");
  }

  async prepare(email: string, registration?: string) {
    await this.activity.ready(this.email);
    await this.email.fill(email);
    await this.activity.ready();
    if (registration) {
      await this.registration.fill(registration);
      await this.activity.ready();
    }
    await this.captcha.focus();
  }

  async challenge(previous?: Buffer) {
    await this.activity.ready(this.captcha.image);
    return previous ? this.captcha.refresh(previous) : this.captcha.screenshot();
  }

  async requestOtp(email: string, challenge: Buffer, answer: string, destination: Locator) {
    if (await this.email.inputValue() !== email) {
      throw new Error("The verification email changed. Confirm the new address before continuing.");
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
