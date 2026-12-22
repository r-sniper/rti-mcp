import { onPortal, type PortalContext } from "../utils/activity.js";
import { named, pageContext } from "../utils/browserLog.js";
import type { SaveDownload } from "../utils/downloads.js";

export class ReceiptPage {
  private readonly context: PortalContext;

  constructor(context: PortalContext) {
    this.context = pageContext(context, "ReceiptPage");
  }

  async read() {
    const { page, activity } = this.context;
    if (!onPortal(page)) throw new Error("Finish payment privately and return to RTI Online first.");
    await activity.ready();
    if (await named(page.locator("input:visible:not([type=submit],[type=button],[type=reset]), textarea:visible"), "unfinishedFields").count()) {
      throw new Error("Finish the form or verification in Chrome before saving the result.");
    }

    const outcome = /\/[RA]\/|payment (?:status|failed|successful|unsuccessful)|(?:transaction|request) (?:failed|successful)|no (?:records?|data|requests?)|registration number (?:not|could not)|failure/i;
    await activity.ready(named(page.getByText(outcome).filter({ visible: true }).first(), "outcome"));
    if (!onPortal(page)) throw new Error("Return to RTI Online before saving the result.");
    const text = await named(page.locator("body"), "receipt").innerText();
    const numbers = [...new Set(text.match(/[\w&.-]+\/[RA]\/(?:\w+\/)?\d{2,4}\/\d{4,}/gi))];
    const status = await named(page.getByRole("row").filter({ has: page.getByText(/^(Payment )?Status\s*:?$/i) }), "status").allInnerTexts();
    return { numbers, status };
  }

  async save(path: string) {
    const { page } = this.context;
    await page.screenshot({ path: path + ".png", fullPage: true });
    await page.pdf({ path: path + ".pdf", format: "A4", printBackground: true });
  }

  async download(saveDownload: SaveDownload) {
    const { page, activity } = this.context;
    const save = named(page.getByRole("button", { name: "Save", exact: true }), "save");
    if (!await save.isVisible()) return;
    await saveDownload(save);
    await activity.ready();
  }
}
