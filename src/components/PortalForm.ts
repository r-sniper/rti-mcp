import type { Locator } from "playwright-core";
import type { Activity } from "../utils/activity.js";
import { browserAction, targetOf } from "../utils/browserLog.js";

const editable = 'input:is([type=text],[type=email],:not([type])):visible:enabled:not([readonly])';

export class PortalForm {
  constructor(readonly root: Locator, readonly activity: Activity) {}

  row(pattern: RegExp) {
    return this.root.locator("tr").filter({
      has: this.root.page().locator(":scope > th, :scope > td").filter({ hasText: pattern }),
    });
  }

  // RTI Online also uses table cells as captions without linking a <label> to the input.
  field(label: RegExp, selector = editable) {
    return this.root.getByLabel(label).and(this.root.locator(selector)).or(this.row(label).locator(selector));
  }

  fill(field: Locator, value: string) {
    return browserAction(targetOf(field), "fillField", async () => {
      await field.fill(value);
      await this.activity.ready();
      await field.blur();
      await this.activity.ready();
    });
  }

  select(dropdown: Locator, label: string) {
    return browserAction(targetOf(dropdown), "select", async () => {
      const pattern = RegExp.escape(label).replaceAll("\\x20", "\\s+");
      const option = dropdown.locator("option").filter({ hasText: new RegExp("^\\s*" + pattern + "\\s*$", "i") });
      await this.activity.ready(option, "attached");
      const value = await option.evaluate((option: HTMLOptionElement) => option.value);
      await dropdown.selectOption({ value });
      await this.activity.ready();
      if (await dropdown.inputValue() !== value) throw new Error("RTI Online did not retain the selected option.");
    });
  }
}
