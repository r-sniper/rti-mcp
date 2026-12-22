import { origin, type PortalContext } from "../utils/activity.js";
import { named, pageContext } from "../utils/browserLog.js";

const lookups = {
  status: "View Status",
  history: "View History",
  reconcile: "Payment Reconciliation",
};

export class HomePage {
  private readonly context: PortalContext;

  constructor(context: PortalContext) {
    this.context = pageContext(context, "HomePage");
  }

  async openLookup(action: keyof typeof lookups) {
    const { page, activity } = this.context;
    // Navigation links carry the portal's current page IDs.
    await page.goto(origin);
    const link = named(page.getByRole("link", { name: lookups[action] }), action);
    await activity.ready(link);
    const url = await link.evaluate((link: HTMLAnchorElement) => link.href);
    await page.goto(url, { referer: origin + "/" });
  }
}
