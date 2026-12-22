import type { Applicant } from "../inputs.js";
import type { PortalForm } from "./PortalForm.js";
import { named } from "../utils/browserLog.js";

export class AddressForm {
  constructor(private readonly form: PortalForm) {}

  private line(number: number) {
    const suffix = number === 1 ? "1?" : String(number);
    const label = new RegExp(`^[\\s*]*(?:Postal )?Address(?:\\s*Line)?\\s*${suffix}\\s*:?$`, "i");
    const byName = this.form.root.locator(`input:is(
      [name*="addr" i][name$="${number}"], [id*="addr" i][id$="${number}"],
      [autocomplete="address-line${number}"]
    )`);
    return named(this.form.field(label).or(byName), `addressLine${number}`, "AddressForm");
  }

  async fill({ address, pinCode, state }: Pick<Applicant, "address" | "pinCode" | "state">) {
    for (const [index, line] of address.entries()) {
      await this.form.fill(this.line(index + 1), line);
    }
    if (pinCode) await this.form.fill(named(this.form.field(/Pin\s*code/i), "pinCode", "AddressForm"), pinCode);
    // The State heading also contains a hidden "Country name" caption.
    const stateDropdown = named(this.form.root.locator("select#stateId"), "state", "AddressForm");
    await this.form.select(stateDropdown, state);
  }
}
