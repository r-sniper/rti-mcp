import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import type { PortalInput } from "./inputs.js";
import { ApplicationPage } from "./pages/ApplicationPage.js";
import { VerificationPage } from "./pages/VerificationPage.js";
import { PortalActivity, type PortalContext } from "./utils/activity.js";
import { openChrome } from "./utils/chrome.js";
import { trackDownloads, type SaveDownload } from "./utils/downloads.js";

export interface Session extends PortalContext {
  readonly action: PortalInput["action"];
  readonly email: string;
  readonly folder: string;
  readonly saveDownload: SaveDownload;
  showBrowser(): Promise<void>;
  readonly verification: VerificationPage;
  readonly application: ApplicationPage;
}

export async function startSession({ action, email, verification }: PortalInput): Promise<Session> {
  const { browser, page, showBrowser } = await openChrome(action === "request" && verification === "chat");
  const activity = new PortalActivity(page);
  const close = () => browser.close();
  process.stdin.once("end", close);
  browser.once("disconnected", () => process.stdin.off("end", close));
  page.once("close", close);

  const folder = join(process.env.RTI_MCP_OUTPUT_DIR || join(homedir(), "Downloads", "rti-mcp"), randomUUID());
  const context = { page, activity };
  return {
    ...context, action, email, folder,
    saveDownload: trackDownloads(page, folder),
    showBrowser,
    verification: new VerificationPage(context),
    application: new ApplicationPage(context),
  };
}
