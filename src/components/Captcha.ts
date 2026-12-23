import { randomUUID } from "node:crypto";
import type { Locator, Page } from "playwright-core";
import { debugCaptchaImage } from "../log.js";
import type { Activity } from "../utils/activity.js";
import { named } from "../utils/browserLog.js";
import { ActionError } from "../utils/errors.js";
import { TextBox } from "./fields/TextBox.js";
import type { PortalForm } from "./PortalForm.js";
import { FormValidationError } from "./ValidationMessages.js";

const label = /security code|captcha/i;
const codeField = '[name="6_letters_code"]';
const captchaImage = "img#captchaimg";

export interface CaptchaChallenge {
  id: string;
  image: Buffer;
}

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
  }

  async focus() {
    await this.activity.ready(this.input);
    await this.input.focus();
  }

  async fill(answer: string) {
    if (!(await this.answer.fill(answer)).matches) {
      throw new ActionError("The security code field did not retain the answer. Nothing was submitted. Check the existing RTI window.");
    }
  }

  verify(answer: string) {
    return this.answer.verify(answer);
  }

  async clearAnswer() {
    if (await this.input.isVisible() && !(await this.answer.fill("")).matches) {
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
  async screenshot(step: "email" | "otp" | "application"): Promise<CaptchaChallenge> {
    await this.image.evaluate((img: HTMLImageElement) => img.decode());
    const image = await this.image.screenshot();
    const id = randomUUID();
    debugCaptchaImage(step, id, image);
    return { id, image };
  }
}
