import type { Locator } from "playwright-core";
import type { Applicant, ApplicantChanges } from "../inputs.js";
import { named } from "../utils/browserLog.js";
import { AddressForm } from "./AddressForm.js";
import type { PortalForm } from "./PortalForm.js";
import { FormValidationError } from "./ValidationMessages.js";

export class ApplicantDetails {
  readonly address: AddressForm;
  private readonly name: Locator;
  private readonly bpl: Locator;
  private readonly emails: Locator[];

  constructor(private readonly form: PortalForm) {
    this.address = new AddressForm(form);
    this.name = named(form.field(/^[\s*]*Name\s*:?$/i), "name", "ApplicantDetails");
    this.bpl = named(form.field(/Below Poverty Line/i, "select"), "belowPovertyLine", "ApplicantDetails");
    this.emails = [
      named(form.field(/^[\s*]*E-?mail[\s-]*ID/i, "input:visible"), "email", "ApplicantDetails"),
      named(form.field(/Confirm E-?mail/i, "input:visible"), "confirmEmail", "ApplicantDetails"),
    ];
  }

  private gender(value: Applicant["gender"]) {
    const choice = this.form.root.getByRole("radio", { name: value, exact: true });
    const radio = this.form.row(/^[\s*]*Gender/i).locator('input[type=radio][value="' + value[0] + '" i]');
    return named(choice.or(radio), "gender", "ApplicantDetails");
  }

  async matchesEmail(email: string) {
    for (const input of this.emails) {
      if (await input.isVisible() && await input.inputValue() !== email) return false;
    }
    return true;
  }

  async fill(applicant: Applicant, email: string) {
    for (const input of this.emails) {
      if (await input.isVisible() && await input.isEditable()) await this.form.fill(input, email);
    }
    await this.update(applicant);
  }

  async update(changes: ApplicantChanges, previousLines = 0) {
    const { name, gender, belowPovertyLine } = changes;
    if (name) await this.form.fill(this.name, name);
    if (gender) {
      await this.gender(gender).check();
      await this.form.activity.ready();
    }
    await this.address.fill(changes, previousLines);
    if (belowPovertyLine !== undefined) await this.form.select(this.bpl, belowPovertyLine ? "Yes" : "No");
  }

  async checkRetained(applicant: Applicant, previousLines: number) {
    const { name, gender, address, pinCode, state, belowPovertyLine } = applicant;
    const missing: string[] = [];
    if (await this.name.inputValue() !== name) missing.push("Name");
    if (!await this.gender(gender).isChecked()) missing.push("Gender");
    if (!await this.address.retained(address, previousLines)) missing.push("Address");
    if (pinCode !== undefined && await this.address.pinCode.inputValue() !== (pinCode ?? "")) missing.push("Pin code");
    if (!await this.form.selected(this.address.state, state)) missing.push("State");
    if (!await this.form.selected(this.bpl, belowPovertyLine ? "Yes" : "No")) missing.push("BPL");
    if (missing.length) throw new FormValidationError(missing.map(field => ({ field, message: "The form did not retain this value." })));
  }
}
