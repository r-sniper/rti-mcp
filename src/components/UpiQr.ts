import type { Locator } from "playwright-core";
import { performAction } from "../utils/action.js";
import { onGateway, type PortalContext } from "../utils/activity.js";
import { named } from "../utils/browserLog.js";
import { readUpiPayment } from "../utils/upi.js";
import { Checkable } from "./fields/Checkable.js";

const fee = /Amount(?: to be Remitted)?\s*:?\s*(?:₹|Rs\.?|INR)?\s*10(?:\.0+)?(?![\d.,])/i;

export class UpiQr {
  constructor(private readonly context: PortalContext) {}

  async open(option: Locator) {
    const { page, activity } = this.context;
    const qr = page.locator([
      'img[alt*="qr" i]', 'img[src*="qrcode" i]', 'img[id*="qr" i]', 'canvas[id*="qr" i]',
      '[id*="qrcode" i] img', '[id*="qrcode" i] canvas', '.qr-code img', '.qr-code canvas',
      'img[src^="data:image/png;base64,"]',
    ].join(",")).filter({ visible: true });
    const radio = page.getByRole("radio", { name: /^QR(?: Code)?$/i })
      .or(page.locator('input[type="radio"][value="QR" i]'));
    const generate = page.getByRole("button", { name: /^(Show|Generate|Display) (UPI )?QR( Code)?$/i });
    named(qr, "qr", "UpiQr");
    named(radio, "qrMode", "UpiQr");
    const qrMode = new Checkable(radio, activity);
    named(generate, "generate", "UpiQr");
    await performAction(option, activity, named(qr.or(radio).or(generate), "qrControls", "UpiQr"), { timeout: 6000 });
    if (!onGateway(page)) return;

    if (await qr.count() > 1) return;
    if (!await qr.isVisible()) {
      if (!fee.test(await named(page.locator("body"), "paymentDetails", "UpiQr").innerText())) return;
      if (await radio.isVisible() && !(await qrMode.fill(true)).matches) return;
      if (!onGateway(page)) return;
      if (!await qr.isVisible() && await generate.isVisible()) {
        await performAction(generate, activity, qr, { timeout: 9000 });
      } else if (!await qr.isVisible()) {
        // On the SBI UPI method screen, Confirm requests a QR only when QR mode is selected.
        const url = new URL(page.url());
        if (!/^\/merchant\/merchant(?:other)?(?:uni|upi)display\.htm$/i.test(url.pathname)
          || !(await qrMode.verify(true)).matches) return;
        const form = page.locator("form").filter({ has: radio });
        if (!await named(form.getByText(/\bVPA\b/i).first(), "vpa", "UpiQr").isVisible()) return;
        if (await named(form.locator('input:visible:not([type=radio],[type=button],[type=submit],[type=reset])'), "otherInputs", "UpiQr").count()) return;
        await performAction(named(form.getByRole("button", { name: /^Confirm$/i }), "confirm", "UpiQr"), activity, qr, { timeout: 9000 });
      }
    }

    await qr.first().waitFor({ timeout: 9000 });
    if (await qr.count() !== 1) return;
    await activity.ready(qr);
    const url = page.url();
    if (!onGateway(page)) return;
    const details = await named(page.locator("body"), "paymentDetails", "UpiQr").innerText();
    if (!fee.test(details)) return;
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
