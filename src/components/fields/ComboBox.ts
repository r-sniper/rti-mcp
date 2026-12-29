import type { Locator } from "playwright-core";
import type { Activity } from "../../utils/activity.js";
import { browserAction, targetOf } from "../../utils/browserLog.js";
import { isTimeout } from "../../utils/errors.js";
import { FormValidationError } from "../ValidationMessages.js";
import { Field } from "./Field.js";

function labelPattern(label: string) {
  const pattern = RegExp.escape(label.trim()).replaceAll("\\x20", "\\s+");
  return new RegExp("^\\s*" + pattern + "\\s*$", "i");
}

export class ComboBox extends Field<string> {
  constructor(private readonly locator: Locator, private readonly activity: Activity,
    private readonly field: string, private readonly publicOptions = false) {
    super();
  }

  protected write(label: string) {
    return browserAction(targetOf(this.locator), "select", async () => {
      // A dependent dropdown can be visible with just a placeholder while it loads.
      const choices = this.locator.locator('option:enabled:not([value=""])');
      const option = this.publicOptions ? "“" + label + "”" : "the requested option";
      try {
        await this.activity.ready(choices.first(), "attached");
      } catch (error) {
        if (!isTimeout(error)) throw error;
        throw new FormValidationError([{ field: this.field, message: "The RTI dropdown did not load in time to select " + option + "." }]);
      }
      const options = choices.filter({ hasText: labelPattern(label) });
      const values = await options.evaluateAll(nodes => nodes.map(node => (node as HTMLOptionElement).value));
      if (values.length !== 1) {
        const problem = values.length ? "Multiple matches for " : "No exact match for ";
        throw new FormValidationError([{ field: this.field, message: problem + option + " in the RTI dropdown. This selection was left unchanged." }]);
      }
      await this.locator.selectOption({ value: values[0] });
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
