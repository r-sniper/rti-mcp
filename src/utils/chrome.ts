import { chromium, type Browser } from "playwright-core";
import { browserAction, logChromeSession } from "./browserLog.js";

const chrome = { page: "Chrome" };

// A background tab can still open a window over chat. Set both properties when
// creating the first window, before Playwright starts navigating the portal.
async function newMinimizedPage(browser: Browser) {
  const context = await browserAction(chrome, "newContext", () => browser.newContext({ viewport: null }));
  const cdp = await browserAction(chrome, "newBrowserCDPSession", () => browser.newBrowserCDPSession());
  // Each filing launches its own Chrome with exactly one Playwright context.
  const { browserContextIds: [browserContextId] } = await browserAction(chrome, "Target.getBrowserContexts",
    () => cdp.send("Target.getBrowserContexts"));
  const [page] = await Promise.all([
    browserAction(chrome, "waitForEvent", () => context.waitForEvent("page"), { state: "page" }),
    browserAction(chrome, "Target.createTarget", () => cdp.send("Target.createTarget", {
      url: "about:blank", browserContextId, newWindow: true, background: true, windowState: "minimized",
    })),
  ]);
  await browserAction(chrome, "detach", () => cdp.detach());
  return page;
}

export async function openChrome(background: boolean) {
  const browser = await browserAction(chrome, "launch", () => chromium.launch({ channel: "chrome", headless: false }));
  logChromeSession(browser.version(), background);
  try {
    const page = await browserAction(chrome, "newPage", () =>
      background ? newMinimizedPage(browser) : browser.newPage({ viewport: null }));
    const showBrowser = () => browserAction(chrome, "bringToFront", () => page.bringToFront());
    return { browser, page, showBrowser };
  } catch (error) {
    await browser.close();
    throw error;
  }
}
