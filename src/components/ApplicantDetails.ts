import type { Applicant } from "../inputs.js";
import { AddressForm } from "./AddressForm.js";
import type { PortalForm } from "./PortalForm.js";
import { named } from "../utils/browserLog.js";

export class ApplicantDetails {
  readonly address: AddressForm;

  constructor(private readonly form: PortalForm) {
    this.address = new AddressForm(form);
  }

  async fill(applicant: Applicant, email: string) {
    const { form } = this;
    for (const [field, label] of [["email", /^[\s*]*E-?mail[\s-]*ID/i], ["confirmEmail", /Confirm E-?mail/i]] as const) {
      const emailInput = named(form.field(label), field, "ApplicantDetails");
      if (await emailInput.isVisible()) await form.fill(emailInput, email);
    }
    await form.fill(named(form.field(/^[\s*]*Name\s*:?$/i), "name", "ApplicantDetails"), applicant.name);
    const choice = form.root.getByRole("radio", { name: applicant.gender, exact: true });
    const gender = form.row(/^[\s*]*Gender/i).locator(`input[type=radio][value="${applicant.gender[0]}" i]`);
    await named(choice.or(gender), "gender", "ApplicantDetails").check();
    await form.activity.ready();
    await this.address.fill(applicant);
    await form.select(named(form.field(/Below Poverty Line/i, "select"), "belowPovertyLine", "ApplicantDetails"), applicant.belowPovertyLine ? "Yes" : "No");
  }
}
