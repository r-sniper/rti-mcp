import type { Locator } from "playwright-core";
import type { Activity } from "../../utils/activity.js";
import { browserAction, targetOf } from "../../utils/browserLog.js";
import { Field } from "./Field.js";

export class TextBox extends Field<string> {
  constructor(readonly locator: Locator, private readonly activity: Activity,
    private readonly options: { blur?: boolean } = {}) {
    super();
  }

  protected write(value: string) {
    return browserAction(targetOf(this.locator), "fillField", async () => {
      await this.locator.fill(value);
      await this.activity.ready();
      if (this.options.blur !== false) {
        await this.locator.blur();
        await this.activity.ready();
      }
    });
  }

  protected read() {
    return this.locator.inputValue();
  }
}
