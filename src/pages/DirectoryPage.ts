import type { Authority } from "../directory.js";
import { origin, type PortalContext } from "../utils/activity.js";
import { named, pageContext } from "../utils/browserLog.js";

export class DirectoryPage {
  private readonly context: PortalContext;

  constructor(context: PortalContext) {
    this.context = pageContext(context, "DirectoryPage");
  }

  async load(): Promise<Authority[]> {
    const { page, activity } = this.context;
    await page.goto(origin + "/request/allpa.php");
    const rows = named(page.locator("tr[data-id]"), "authorities");
    await activity.ready(rows.first(), "attached");

    return await rows.evaluateAll((rows) => {
      const entries = new Map<string, { name: string; parent: string }>();
      for (const row of rows) {
        const id = row.getAttribute("data-id")!;
        // The English filing form omits the directory's optional Hindi translation.
        // Keep slashes in English names such as DGA/PDA.
        const name = row.textContent!.trim().replace(/\s+/g, " ").replace(/\s+\/\s+\(?\p{Script=Devanagari}.*$/u, "");
        // Level zero entries are ministry choices even when they reference an external parent.
        const parent = row.getAttribute("data-level") === "0" ? "" : row.getAttribute("data-parent")!;
        if (!parent || !entries.has(id)) entries.set(id, { name, parent });
      }
      return [...entries].map(([id, entry]) => {
        let ministry = entry;
        while (ministry.parent) ministry = entries.get(ministry.parent)!;
        return { id, name: entry.name, ministry: ministry.name };
      });
    });
  }
}
