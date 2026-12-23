import type { Locator } from "playwright-core";
import type { Activity } from "../../utils/activity.js";
import { Field } from "./Field.js";

// A checkbox or one specific option in a radio group.
export class Checkable extends Field<boolean> {
  constructor(private readonly locator: Locator, private readonly activity: Activity) {
    super();
  }

  protected async write(checked: boolean) {
    await this.locator.setChecked(checked);
    await this.activity.ready();
  }

  protected read() {
    return this.locator.isChecked();
  }
}
