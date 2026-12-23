import type { Locator } from "playwright-core";
import { onPortal, type Activity } from "../utils/activity.js";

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
}
