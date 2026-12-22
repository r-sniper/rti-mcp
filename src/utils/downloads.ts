import { basename, join } from "node:path";
import type { Download, Locator, Page } from "playwright-core";
import { browserAction, targetOf } from "./browserLog.js";
import { onPortal, origin } from "./activity.js";

export type SaveDownload = (button: Locator) => Promise<void>;

export function trackDownloads(page: Page, folder: string): SaveDownload {
  const downloads = new WeakMap<Download, Promise<void>>();
  page.on("download", (file) => {
    if (onPortal(page) && new URL(file.url()).origin === origin) {
      downloads.set(file, file.saveAs(join(folder, basename(file.suggestedFilename()))));
    }
  });
  return button => browserAction(targetOf(button), "download", async () => {
    const [file] = await Promise.all([button.page().waitForEvent("download"), button.click()]);
    await downloads.get(file);
  });
}
