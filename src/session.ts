import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import type { PortalInput } from "./inputs.js";
import { ApplicationPage } from "./pages/ApplicationPage.js";
import { VerificationPage } from "./pages/VerificationPage.js";
import { PortalActivity, type PortalContext } from "./utils/activity.js";
import { browserAction } from "./utils/browserLog.js";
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
  const browser = await browserAction({ page: "Chrome" }, "launch", () => chromium.launch({
    channel: "chrome", headless: false,
    args: action === "request" && verification === "chat" ? ["--start-minimized"] : [],
  }));
  const page = await browserAction({ page: "Chrome" }, "newPage", () => browser.newPage({ viewport: null }));
  const activity = new PortalActivity(page);
  const close = () => browser.close();
  process.stdin.once("end", close);
  browser.once("disconnected", () => process.stdin.off("end", close));
  page.once("close", close);

  const folder = join(homedir(), "Downloads", "rti-mcp", randomUUID());
  const context = { page, activity };
  return {
    ...context, action, email, folder,
    saveDownload: trackDownloads(page, folder),
    showBrowser: () => browserAction({ page: "Chrome" }, "bringToFront", () => page.bringToFront()),
    verification: new VerificationPage(context),
    application: new ApplicationPage(context),
  };
}
