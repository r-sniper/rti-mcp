import type { Locator, Page } from "playwright-core";
import type { Activity } from "../utils/activity.js";
import { named } from "../utils/browserLog.js";
import { TextBox } from "./fields/TextBox.js";
import type { PortalForm } from "./PortalForm.js";
import { FormValidationError } from "./ValidationMessages.js";

const label = /security code|captcha/i;
const codeField = '[name="6_letters_code"]';
const captchaImage = "img#captchaimg";

export class Captcha {
  static readonly rejected = /(?:invalid|incorrect|wrong|expired|enter (?:a )?(?:correct|valid))\s+(?:the )?(?:captcha|security\s*code)|(?:captcha(?:\s*code)?|security\s*code)\s*(?:is |was |has )?(?:invalid|not valid|incorrect|wrong|expired|does not match|mismatch|verification failed)/i;

  static error(page: Page) {
    return named(page.getByText(Captcha.rejected).filter({ visible: true }).first(), "error", "Captcha");
  }

  static mask(form: PortalForm) {
    return form.row(label).or(form.root.getByLabel(label));
  }

  readonly input: Locator;
  readonly image: Locator;
  readonly prompt: Locator;
  private readonly answer: TextBox;
  private readonly refreshButton: Locator;

  constructor(root: Locator | Page, private readonly activity: Activity, variant: "email" | "standard" = "standard") {
    const prompt = root.getByText(/enter security code/i);
    this.prompt = named(prompt.first(), "prompt", "Captcha");
    if (variant === "email") {
      this.input = root.locator("input" + codeField);
      this.image = root.locator(captchaImage);
    } else {
      const row = prompt.locator("xpath=ancestor::tr[1]");
      this.input = root.locator(`input:is(${codeField},[name*="captcha" i],[id*="captcha" i]):visible`)
        .or(root.getByLabel(label))
        .or(row.locator('input:is([type=text],:not([type])):visible'));
      this.image = root.locator(`${captchaImage}:visible, img[src*="captcha" i]:visible`).first();
    }
    named(this.input, "input", "Captcha");
    this.answer = new TextBox(this.input, activity, { blur: false });
    named(this.image, "image", "Captcha");
    const form = this.image.locator("xpath=ancestor::form[1]");
    this.refreshButton = form.locator('a, button[type=button], [role=button]:not(button), span[onclick]')
      .filter({ hasText: /^\s*refresh(?: captcha| security code)?\s*$/i, visible: true });
    named(this.refreshButton, "refresh", "Captcha");
  }

  async focus() {
    await this.activity.ready(this.input);
    await this.input.focus();
  }

  fill(answer: string) {
    return this.answer.fill(answer);
  }

  verify(answer: string) {
    return this.answer.verify(answer);
  }

  async clearAnswer() {
    if (await this.input.isVisible() && !(await this.fill("")).matches) {
      throw new FormValidationError([{ field: "CAPTCHA", message: "Clear the security code in the current window." }]);
    }
  }

  async isPresent() {
    return await this.input.isVisible() || await this.image.isVisible();
  }

  async hasImageAndInput() {
    return await this.input.isVisible() && await this.image.isVisible();
  }

  // Read the rendered image. Requesting its URL separately can change the server-side challenge.
  async screenshot() {
    await this.image.evaluate((img: HTMLImageElement) => img.decode());
    return this.image.screenshot();
  }

  async refresh(previous: Buffer) {
    const current = await this.screenshot();
    if (!previous.equals(current) || !await this.refreshButton.isVisible()) return current;
    await this.refreshButton.click();
    await this.activity.ready(this.image);
    return this.screenshot();
  }
}
