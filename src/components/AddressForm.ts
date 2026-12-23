import type { Applicant, ApplicantChanges } from "../inputs.js";
import { ComboBox } from "./fields/ComboBox.js";
import { TextBox } from "./fields/TextBox.js";
import type { PortalForm } from "./PortalForm.js";
import type { FormChecks } from "./ValidationMessages.js";
import { named } from "../utils/browserLog.js";

export class AddressForm {
  private readonly pinCode: TextBox;
  private readonly state: ComboBox;
  private lineCount = 0;

  constructor(private readonly form: PortalForm) {
    this.pinCode = new TextBox(named(form.field(/Pin\s*code/i), "pinCode", "AddressForm"), form.activity);
    // The State heading also contains a hidden "Country name" caption.
    this.state = new ComboBox(named(form.root.locator("select#stateId"), "state", "AddressForm"), form.activity);
  }

  private line(number: number) {
    const suffix = number === 1 ? "1?" : String(number);
    const label = new RegExp(`^[\\s*]*(?:Postal )?Address(?:\\s*Line)?\\s*${suffix}\\s*:?$`, "i");
    const byName = this.form.root.locator(`input:is(
      [name*="addr" i][name$="${number}"], [id*="addr" i][id$="${number}"],
      [autocomplete="address-line${number}"]
    )`);
    const input = named(this.form.field(label).or(byName), `addressLine${number}`, "AddressForm");
    return new TextBox(input, this.form.activity);
  }

  async fill({ address, pinCode, state }: ApplicantChanges, checks: FormChecks) {
    if (address) {
      // Keep checking cleared lines even after a shorter replacement or a failed edit.
      this.lineCount = Math.max(address.length, this.lineCount);
      for (let i = 0; i < this.lineCount; i++) {
        checks.add("Address line " + (i + 1), await this.line(i + 1).fill(address[i] ?? ""));
      }
    }
    if (pinCode !== undefined) checks.add("Pin code", await this.pinCode.fill(pinCode ?? ""));
    // A free-text state may not match a portal option. Let the form report it with the other missing fields.
    if (state && await this.state.hasOption(state)) checks.add("State", await this.state.fill(state));
  }

  async verify({ address, pinCode, state }: Applicant, checks: FormChecks) {
    for (let i = 0; i < Math.max(address.length, this.lineCount); i++) {
      checks.add("Address line " + (i + 1), await this.line(i + 1).verify(address[i] ?? ""));
    }
    if (pinCode !== undefined) checks.add("Pin code", await this.pinCode.verify(pinCode ?? ""));
    checks.add("State", await this.state.verify(state));
  }
}
