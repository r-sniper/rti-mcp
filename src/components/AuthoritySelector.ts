import type { Locator } from "playwright-core";
import type { Authority } from "../directory.js";
import type { PortalForm } from "./PortalForm.js";
import { named } from "../utils/browserLog.js";

export class AuthoritySelector {
  private readonly ministry: Locator;
  private readonly authority: Locator;

  constructor(private readonly form: PortalForm) {
    this.ministry = named(form.field(/Select Ministry/i, "select"), "ministry", "AuthoritySelector");
    this.authority = named(form.field(/Select Public Authority/i, "select"), "publicAuthority", "AuthoritySelector");
  }

  async select({ ministry, name }: Authority) {
    await this.form.select(this.ministry, ministry);
    await this.form.select(this.authority, name);
  }

  async matches({ ministry, name }: Authority) {
    return await this.form.selected(this.ministry, ministry) && await this.form.selected(this.authority, name);
  }
}
