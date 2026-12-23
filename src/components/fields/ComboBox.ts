import type { Locator } from "playwright-core";
import type { Activity } from "../../utils/activity.js";
import { browserAction, targetOf } from "../../utils/browserLog.js";
import { Field } from "./Field.js";

function labelPattern(label: string) {
  const pattern = RegExp.escape(label.trim()).replaceAll("\\x20", "\\s+");
  return new RegExp("^\\s*" + pattern + "\\s*$", "i");
}

export class ComboBox extends Field<string> {
  constructor(private readonly locator: Locator, private readonly activity: Activity) {
    super();
  }

  private option(label: string) {
    return this.locator.locator("option").filter({ hasText: labelPattern(label) });
  }

  async hasOption(label: string) {
    return await this.option(label).count() > 0;
  }

  protected write(label: string) {
    return browserAction(targetOf(this.locator), "select", async () => {
      const option = this.option(label);
      await this.activity.ready(option, "attached");
      const value = await option.evaluate((option: HTMLOptionElement) => option.value);
      await this.locator.selectOption({ value });
      await this.activity.ready();
    });
  }

  protected read() {
    return this.locator.evaluate((select: HTMLSelectElement) => select.selectedOptions[0]?.text ?? "");
  }

  protected matches(retained: string, expected: string) {
    return labelPattern(expected).test(retained);
  }
}
