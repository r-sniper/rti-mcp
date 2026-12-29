import type { Locator } from "playwright-core";
import type { Authority } from "../directory.js";
import type { ApplicantChanges, Draft } from "../inputs.js";
import { ApplicantDetails } from "./ApplicantDetails.js";
import { AuthoritySelector } from "./AuthoritySelector.js";
import { Captcha } from "./Captcha.js";
import { TextBox } from "./fields/TextBox.js";
import type { PortalForm } from "./PortalForm.js";
import { checkFilledForm, FormChecks } from "./ValidationMessages.js";

export interface ApplicationChanges {
  applicant: ApplicantChanges;
  authority?: Authority;
  text?: string;
}

export class ApplicationForm {
  readonly captcha: Captcha;
  private readonly applicant: ApplicantDetails;
  private readonly authority: AuthoritySelector;
  private readonly request: TextBox;

  constructor(private readonly form: PortalForm, request: Locator) {
    this.applicant = new ApplicantDetails(form);
    this.authority = new AuthoritySelector(form);
    this.captcha = new Captcha(form.root, form.activity);
    this.request = new TextBox(request, form.activity);
  }

  async fill({ authority, applicant, text }: ApplicationChanges, email?: string) {
    const checks = new FormChecks();
    if (authority) await this.authority.fill(authority, checks);
    await this.applicant.fill(applicant, checks, email);
    if (text) checks.add("Request text", await this.request.fill(text));
    return checks;
  }

  async verify(draft: Draft, email: string, checks = new FormChecks()) {
    await this.authority.verify(draft.authority, checks);
    await this.applicant.verify(draft.applicant, email, checks);
    checks.add("Request text", await this.request.verify(draft.text));
    checks.assertValid();
    await checkFilledForm(this.form.root, this.captcha.input);
  }

  checkpoint(draft: Draft, email: string) {
    // A failed fill can be corrected in place. A review also binds the request, authority and email.
    const editable = this.form.checkpoint();
    const reviewed = async () => {
      if (!await editable()) return false;
      const checks = new FormChecks();
      await this.authority.verify(draft.authority, checks);
      await this.applicant.verifyEmail(email, checks);
      checks.add("Request text", await this.request.verify(draft.text));
      return checks.valid;
    };
    return { editable, reviewed };
  }
}
