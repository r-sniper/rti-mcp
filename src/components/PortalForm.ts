import type { Locator } from "playwright-core";
import { onPortal, type Activity } from "../utils/activity.js";
import { browserAction, targetOf } from "../utils/browserLog.js";

const editable = 'input:is([type=text],[type=email],:not([type])):visible:enabled:not([readonly])';

export class PortalForm {
  constructor(readonly root: Locator, readonly activity: Activity) {}

  // Capture the form before an action so a same-URL submission invalidates later edits.
  checkpoint() {
    const page = this.root.page();
    const url = page.url();
    const { submissions } = this.activity;
    return async () => {
      await this.activity.ready();
      return onPortal(page) && page.url() === url && await this.root.isVisible()
        && this.activity.submissions === submissions;
    };
  }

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

  option(dropdown: Locator, label: string) {
    const pattern = RegExp.escape(label).replaceAll("\\x20", "\\s+");
    return dropdown.locator("option").filter({ hasText: new RegExp("^\\s*" + pattern + "\\s*$", "i") });
  }

  selected(dropdown: Locator, label: string) {
    return this.option(dropdown, label).evaluateAll((options: HTMLOptionElement[]) => options.some(option => option.selected));
  }

  select(dropdown: Locator, label: string) {
    return browserAction(targetOf(dropdown), "select", async () => {
      const option = this.option(dropdown, label);
      await this.activity.ready(option, "attached");
      const value = await option.evaluate((option: HTMLOptionElement) => option.value);
      await dropdown.selectOption({ value });
      await this.activity.ready();
    });
  }
}
