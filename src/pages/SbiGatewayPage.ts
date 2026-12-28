import { UpiQr } from "../components/UpiQr.js";
import type { manual, PaymentMethod } from "../inputs.js";
import { performAction } from "../utils/action.js";
import { onGateway, type PortalContext } from "../utils/activity.js";
import { named, pageContext } from "../utils/browserLog.js";
import { buttonOrLink } from "../utils/controls.js";

type GatewayMethod = Exclude<PaymentMethod, typeof manual>;

const methods: Record<GatewayMethod, RegExp> = {
  "UPI QR": /^UPI(?:\s*\/\s*(?:BHIM|QR(?: Code)?))?$/i,
  "SBI net banking / YONO": /^SBI (?:Net|Internet) ?Banking(?:\s*\/\s*YONO)?$/i,
  "Other bank net banking": /^Other Banks?(?: (?:Net|Internet) ?Banking)?$/i,
  "SBI debit card": /^(?:State Bank|SBI) Debit Cards?$/i,
  "Other bank debit card": /^Other Banks? Debit Cards?$/i,
  "Credit card": /^Credit Cards?$/i,
};

export class SbiGatewayPage {
  private readonly context: PortalContext;

  constructor(context: PortalContext) {
    this.context = pageContext(context, "SbiGatewayPage");
  }

  private option(choice: GatewayMethod) {
    const { page } = this.context;
    const name = methods[choice];
    // Older tiles use a generic "Click Here" control next to the method label.
    const tile = page.getByText(name).locator("xpath=ancestor::*[.//a or .//button or .//input[@type='submit' or @type='button']][1]");
    return named(buttonOrLink(page, name).or(buttonOrLink(tile, /^click here$/i)), choice);
  }

  async ready(choice: GatewayMethod) {
    const option = this.option(choice);
    await option.waitFor({ timeout: 6000 });
    await this.context.activity.ready(option);
    return onGateway(this.context.page);
  }

  async openUpi() {
    const { page } = this.context;
    const option = this.option("UPI QR");
    // The stretched link covers the arrow. A click on the card reaches its own UPI overlay.
    const card = named(page.locator(".content_inter_section.card")
      .filter({ has: page.getByRole("link", { name: "UPI", exact: true }) })
      .filter({ has: page.locator('a.stretched-link[name="paymoderadio"][onclick*="paySubmitUPI"]') }), "upiCard");
    const upi = new UpiQr(this.context);
    await upi.open(await card.isVisible() ? card : option);
    return upi;
  }

  async openBankOrCard(choice: Exclude<GatewayMethod, "UPI QR">) {
    const { page, activity } = this.context;
    const handoff = /card/i.test(choice)
      ? page.locator('[autocomplete="cc-number"], input[name*="card" i], iframe[title*="card" i]').or(page.getByText(/^(?:enter )?(?:debit |credit )?card (?:details|number)/i))
      : page.locator('select[name*="bank" i], input[autocomplete="username"], input[type=password]').or(page.getByText(/^(?:select|choose) (?:a |your )?bank|^log ?in to |^scan (?:the )?qr/i));
    await performAction(this.option(choice), activity, named(handoff, "bankOrCardDetails"), { timeout: 12000 });
  }
}
