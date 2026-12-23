import type { Locator } from "playwright-core";
import { named } from "../utils/browserLog.js";
import { Checkable } from "./fields/Checkable.js";
import type { PortalForm } from "./PortalForm.js";

export class PaymentForm {
  static readonly onlineSelector = 'input#OnlineModeId[type="radio"][name="OnlineMode"]';
  private readonly online: Checkable;
  private readonly gateway: Checkable;
  private readonly bank: Locator;

  constructor(private readonly form: PortalForm) {
    const online = named(form.root.locator(PaymentForm.onlineSelector), "onlineMode", "PaymentForm");
    this.online = new Checkable(online, form.activity);
    this.bank = named(form.root.locator('input[type="radio"][name="AssociateBank"][id="01"]'), "paymentGateway", "PaymentForm");
    this.gateway = new Checkable(this.bank, form.activity);
  }

  async fill() {
    // Selecting online mode reveals the SBI option and the redirect notice.
    if (!(await this.online.fill(true)).matches) return false;
    await this.form.activity.ready(this.bank);
    if (!/directed\s+to\s+(?:the\s+)?SBI\s+Payment\s+Gateway/i.test(await this.form.root.innerText())) return false;
    return (await this.gateway.fill(true)).matches;
  }

  async verify() {
    return (await this.online.verify(true)).matches && (await this.gateway.verify(true)).matches;
  }
}
