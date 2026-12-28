import type { Locator } from "playwright-core";
import { performAction } from "../utils/action.js";
import { onGateway, type PortalContext } from "../utils/activity.js";
import { named } from "../utils/browserLog.js";
import { readUpiPayment } from "../utils/upi.js";
import { Checkable } from "./fields/Checkable.js";

const fee = /Amount(?: to be Remitted)?\s*:?\s*(?:₹|Rs\.?|INR)?\s*10(?:\.0+)?(?![\d.,])/i;

export class UpiQr {
  private readonly qr: Locator;
  private readonly radio: Locator;
  private readonly generate: Locator;
  private readonly qrOnlyForm: Locator;
  private readonly qrOnlyConfirm: Locator;
  private readonly details: Locator;

  constructor(private readonly context: PortalContext) {
    const { page } = context;
    this.qr = named(page.locator([
      'img[alt*="qr" i]', 'img[src*="qrcode" i]', 'img[id*="qr" i]', 'canvas[id*="qr" i]',
      '[id*="qrcode" i] img', '[id*="qrcode" i] canvas', '.qr-code img', '.qr-code canvas',
    ].join(",")).filter({ visible: true }), "qr", "UpiQr");
    this.radio = named(page.getByRole("radio", { name: /^QR(?: Code)?$/i })
      .or(page.locator('input[type="radio"][value="QR" i]')), "qrMode", "UpiQr");
    this.generate = named(page.getByRole("button", { name: /^(Show|Generate|Display) (UPI )?QR( Code)?$/i }), "generate", "UpiQr");
    this.qrOnlyForm = named(page.locator("form#paymentForm")
      .filter({ hasText: /RTI Online Payment/i })
      .filter({ hasText: /All the UPI payments will be processed through QR\./i }), "qrOnlyForm", "UpiQr");
    this.qrOnlyConfirm = named(this.qrOnlyForm.locator(
      'input#Go[type="button"][value="Confirm"][onclick*="submitQRCode("]'), "qrOnlyConfirm", "UpiQr");
    this.details = named(page.locator("body"), "paymentDetails", "UpiQr");
  }

  async open(option: Locator) {
    const controls = this.qr.or(this.radio).or(this.generate).or(this.qrOnlyConfirm);
    await performAction(option, this.context.activity, named(controls, "qrControls", "UpiQr"), { timeout: 6000 });
  }

  private async requestQr() {
    const { page, activity } = this.context;
    if (await this.qrOnlyConfirm.isVisible()) {
      // On the QR-only screen SBI removed the VPA/QR selector. Confirm generates the code.
      if (new URL(page.url()).pathname !== "/merchant/merchantotherupidisplay.htm"
        || !fee.test(await this.qrOnlyForm.innerText())) return;
      return performAction(this.qrOnlyConfirm, activity, this.qr, { timeout: 9000 });
    }

    if (!fee.test(await this.details.innerText())) return;
    const qrMode = new Checkable(this.radio, activity);
    if (await this.radio.isVisible() && !(await qrMode.fill(true)).matches) return;
    if (!onGateway(page)) return;
    if (await this.qr.isVisible()) return "advanced";
    if (await this.generate.isVisible()) return performAction(this.generate, activity, this.qr, { timeout: 9000 });

    // On the older form Confirm is only safe in QR mode.
    if (!/^\/merchant\/merchant(?:other)?(?:uni|upi)display\.htm$/i.test(new URL(page.url()).pathname)
      || !(await qrMode.verify(true)).matches) return;
    const form = page.locator("form").filter({ has: this.radio });
    if (!await named(form.getByText(/\bVPA\b/i).first(), "vpa", "UpiQr").isVisible()) return;
    if (await named(form.locator('input:visible:not([type=radio],[type=button],[type=submit],[type=reset])'), "otherInputs", "UpiQr").count()) return;
    return performAction(named(form.getByRole("button", { name: /^Confirm$/i }), "confirm", "UpiQr"), activity, this.qr, { timeout: 9000 });
  }

  async verifiedPayment() {
    const { page, activity } = this.context;
    const { qr } = this;
    if (!onGateway(page) || await qr.count() > 1) return;
    if (!await qr.isVisible() && await this.requestQr() !== "advanced") return;
    await qr.first().waitFor({ timeout: 9000 });
    if (await qr.count() !== 1) return;
    await activity.ready(qr);
    const url = page.url();
    if (!onGateway(page)) return;
    const details = await this.details.innerText();
    if (!fee.test(details)) return;
    await qr.evaluate(element => {
      if (element instanceof HTMLImageElement) return element.decode();
    });
    const bytes = await qr.screenshot();
    const payment = readUpiPayment(bytes);
    if (!payment || page.url() !== url) return;
    const refs = details.matchAll(/(?:SBI|Merchant|UPI)\s+Ref(?:erence)?\s*(?:No\.?|Number|ID)?\s*:?\s*([a-z0-9._-]+)/gi);
    if (![...refs].some((match) => match[1] === payment.reference)) return;
    const payee = details.match(/(?:Payee|Merchant)\s+(?:UPI ID|VPA)\s*:?\s*([\w.-]+@[\w.-]+)/i);
    if (payee && payee[1].toLowerCase() !== payment.payee.toLowerCase()) return;
    return { bytes, payee: payment.payee };
  }
}
