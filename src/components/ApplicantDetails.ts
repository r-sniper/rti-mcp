import type { Applicant, ApplicantChanges } from "../inputs.js";
import { named } from "../utils/browserLog.js";
import { AddressForm } from "./AddressForm.js";
import { Checkable } from "./fields/Checkable.js";
import { ComboBox } from "./fields/ComboBox.js";
import { TextBox } from "./fields/TextBox.js";
import type { PortalForm } from "./PortalForm.js";
import type { FormChecks } from "./ValidationMessages.js";

export class ApplicantDetails {
  private readonly address: AddressForm;
  private readonly name: TextBox;
  private readonly bpl: ComboBox;
  private readonly emails: [string, TextBox][];

  constructor(private readonly form: PortalForm) {
    const { activity } = form;
    this.address = new AddressForm(form);
    this.name = new TextBox(named(form.field(/^[\s*]*Name\s*:?$/i), "name", "ApplicantDetails"), activity);
    this.bpl = new ComboBox(named(form.field(/Below Poverty Line/i, "select"), "belowPovertyLine", "ApplicantDetails"), activity, "BPL");
    const email = named(form.field(/^[\s*]*E-?mail[\s-]*ID/i, "input:visible"), "email", "ApplicantDetails");
    const confirm = named(form.field(/Confirm E-?mail/i, "input:visible"), "confirmEmail", "ApplicantDetails");
    this.emails = [["Email", new TextBox(email, activity)], ["Confirm email", new TextBox(confirm, activity)]];
  }

  private gender(value: Applicant["gender"]) {
    const choice = this.form.root.getByRole("radio", { name: value, exact: true });
    const radio = this.form.row(/^[\s*]*Gender/i).locator('input[type=radio][value="' + value[0] + '" i]');
    return new Checkable(named(choice.or(radio), "gender", "ApplicantDetails"), this.form.activity);
  }

  async fill(changes: ApplicantChanges, checks: FormChecks, email?: string) {
    if (email) {
      for (const [label, input] of this.emails) {
        if (await input.locator.isVisible() && await input.locator.isEditable()) checks.add(label, await input.fill(email));
      }
    }
    const { name, gender, belowPovertyLine } = changes;
    if (name) checks.add("Name", await this.name.fill(name));
    if (gender) checks.add("Gender", await this.gender(gender).fill(true));
    await this.address.fill(changes, checks);
    if (belowPovertyLine !== undefined) checks.add("BPL", await this.bpl.fill(belowPovertyLine ? "Yes" : "No"));
  }

  async verifyEmail(email: string, checks: FormChecks) {
    for (const [label, input] of this.emails) {
      if (await input.locator.isVisible()) checks.add(label, await input.verify(email));
    }
  }

  async verify(applicant: Applicant, email: string, checks: FormChecks) {
    await this.verifyEmail(email, checks);
    checks.add("Name", await this.name.verify(applicant.name));
    checks.add("Gender", await this.gender(applicant.gender).verify(true));
    await this.address.verify(applicant, checks);
    checks.add("BPL", await this.bpl.verify(applicant.belowPovertyLine ? "Yes" : "No"));
  }
}
