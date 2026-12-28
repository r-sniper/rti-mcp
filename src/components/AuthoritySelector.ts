import type { Authority } from "../directory.js";
import { step } from "../log.js";
import { ComboBox } from "./fields/ComboBox.js";
import type { PortalForm } from "./PortalForm.js";
import type { FormChecks } from "./ValidationMessages.js";
import { named } from "../utils/browserLog.js";

export class AuthoritySelector {
  private readonly ministry: ComboBox;
  private readonly authority: ComboBox;

  constructor(form: PortalForm) {
    this.ministry = new ComboBox(named(form.field(/Select Ministry/i, "select"), "ministry", "AuthoritySelector"), form.activity, "Ministry", true);
    this.authority = new ComboBox(named(form.field(/Select Public Authority/i, "select"), "publicAuthority", "AuthoritySelector"), form.activity, "Public authority", true);
  }

  async fill({ ministry, name }: Authority, checks: FormChecks) {
    const result = await step("selecting the ministry", () => this.ministry.fill(ministry));
    checks.add("Ministry", result);
    if (result.matches) checks.add("Public authority", await step("selecting the public authority", () => this.authority.fill(name)));
  }

  async verify({ ministry, name }: Authority, checks: FormChecks) {
    checks.add("Ministry", await this.ministry.verify(ministry));
    checks.add("Public authority", await this.authority.verify(name));
  }
}
