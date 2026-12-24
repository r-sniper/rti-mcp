import type { Locator } from "playwright-core";
import { performAction } from "../utils/action.js";
import type { Activity } from "../utils/activity.js";
import { named } from "../utils/browserLog.js";
import { Captcha } from "./Captcha.js";
import { TextBox } from "./fields/TextBox.js";
import { FormChecks } from "./ValidationMessages.js";

export class OtpForm {
  readonly code: Locator;
  readonly captcha: Captcha;
  private readonly otp: TextBox;
  private readonly submit: Locator;

  constructor(forms: Locator, private readonly activity: Activity) {
    const label = /^[\s*]*(?:enter\s+(?:the\s+)?)?(?:OTP\b|one[- ]time (?:code|password)\b)/i;
    const row = forms.getByText(label).locator("xpath=ancestor::tr[1]");
    const field = forms.locator('input:is([autocomplete~="one-time-code" i],[name="otp" i],[id="otp" i])')
      .or(forms.getByLabel(label)).or(forms.getByPlaceholder(label)).or(row.locator("input"));
    this.code = field.and(forms.locator('input:is([type=password],[type=text],[type=tel],[type=number],:not([type])):visible:enabled:not([readonly])'));
    named(this.code, "code", "OtpForm");
    this.otp = new TextBox(this.code, activity, { blur: false });
    const form = this.code.locator("xpath=ancestor::form[1]");
    this.captcha = new Captcha(form, activity);
    this.submit = named(form.getByRole("button", { name: /^(Submit|Verify|Validate)( OTP)?$/i }), "submit", "OtpForm");
  }

  async challenge() {
    const { image, input, prompt } = this.captcha;
    const hasCaptcha = await image.isVisible();
    if (hasCaptcha !== await input.isVisible() || (!hasCaptcha && await prompt.isVisible())) {
      throw new Error("The OTP security challenge could not be displayed. Complete verification in the existing RTI Online window.");
    }
    return hasCaptcha ? this.captcha.screenshot("otp") : undefined;
  }

  async verify(code: string, answer?: string, checks = new FormChecks()) {
    checks.add("OTP", await this.otp.verify(code));
    if (answer) checks.add("CAPTCHA", await this.captcha.verify(answer));
    checks.assertValid();
  }

  async submitCode(code: string, answer: string | undefined, destination: Locator, validation: Locator) {
    const checks = new FormChecks();
    checks.add("OTP", await this.otp.fill(code));
    if (answer) await this.captcha.fill(answer);
    await this.verify(code, answer, checks);
    return performAction(this.submit, this.activity, destination, { captcha: true, validation });
  }
}
