import type { Locator } from "playwright-core";
import type { ApplicantChanges } from "../inputs.js";
import type { PortalForm } from "./PortalForm.js";
import { named } from "../utils/browserLog.js";

export class AddressForm {
  readonly pinCode: Locator;
  readonly state: Locator;

  constructor(private readonly form: PortalForm) {
    this.pinCode = named(form.field(/Pin\s*code/i), "pinCode", "AddressForm");
    // The State heading also contains a hidden "Country name" caption.
    this.state = named(form.root.locator("select#stateId"), "state", "AddressForm");
  }

  private line(number: number) {
    const suffix = number === 1 ? "1?" : String(number);
    const label = new RegExp(`^[\\s*]*(?:Postal )?Address(?:\\s*Line)?\\s*${suffix}\\s*:?$`, "i");
    const byName = this.form.root.locator(`input:is(
      [name*="addr" i][name$="${number}"], [id*="addr" i][id$="${number}"],
      [autocomplete="address-line${number}"]
    )`);
    return named(this.form.field(label).or(byName), `addressLine${number}`, "AddressForm");
  }

  async fill({ address, pinCode, state }: ApplicantChanges, previousLines = 0) {
    if (address) {
      // A shorter replacement must not leave part of the old address in the form.
      for (let i = 0; i < Math.max(address.length, previousLines); i++) {
        await this.form.fill(this.line(i + 1), address[i] ?? "");
      }
    }
    if (pinCode !== undefined) await this.form.fill(this.pinCode, pinCode ?? "");
    // A free-text state may not match a portal option. Let the form report it with the other missing fields.
    if (state && await this.form.option(this.state, state).count()) await this.form.select(this.state, state);
  }

  async retained(lines: string[], previousLines: number) {
    for (let i = 0; i < Math.max(lines.length, previousLines); i++) {
      if (await this.line(i + 1).inputValue() !== (lines[i] ?? "")) return false;
    }
    return true;
  }
}
