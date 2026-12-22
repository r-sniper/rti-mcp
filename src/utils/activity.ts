import { EventEmitter, once } from "node:events";
import type { Locator, Page, Request } from "playwright-core";
import { network } from "../log.js";
import { browserAction, targetOf } from "./browserLog.js";

export const origin = "https://rtionline.gov.in";
export const sbiOrigins = new Set(["https://merchant.sbi.bank.in", "https://merchant.onlinesbi.sbi"]);

export function onPortal(page: Page) {
  return new URL(page.url()).origin === origin;
}

export function onGateway(page: Page) {
  return sbiOrigins.has(new URL(page.url()).origin);
}

export interface Activity {
  readonly submissions: number;
  ready(expected?: Locator, state?: "visible" | "attached"): Promise<void>;
}

export interface PortalContext {
  readonly page: Page;
  readonly activity: Activity;
}

const loading = [
  '[aria-busy="true"]', '[role="progressbar"]', "progress:indeterminate",
  ".loading", ".loader", ".spinner", ".spinner-border", "#loading", "#loader",
  'img[src*="loading" i]', 'img[src*="spinner" i]',
].join(",");

/** Observe before navigation so even requests that finish during a click are accounted for. */
export class PortalActivity implements Activity {
  submissions = 0;
  private readonly pending = new Set<Request>();
  private readonly events = new EventEmitter();
  private readonly busy: Locator;
  private failure?: Error;

  constructor(private readonly page: Page) {
    this.busy = page.locator(loading).filter({ visible: true }).first();
    const trace = (request: Request, event: string) => {
      const resource = request.resourceType();
      if (!["document", "xhr", "fetch"].includes(resource)) return;
      network(event, {
        site: new URL(request.url()).origin === origin ? "RTI" : "SBI",
        resource, method: request.method(), pending: this.pending.size,
        status: request.existingResponse()?.status(), failed: !!request.failure(),
      });
    };
    page.on("request", (request) => {
      const source = new URL(request.url()).origin;
      if (source !== origin && !sbiOrigins.has(source)) return;
      // A portal navigation or write can have submitted the form, even when the URL is unchanged.
      if (request.isNavigationRequest() || !["GET", "HEAD", "OPTIONS"].includes(request.method())) this.submissions++;
      if (!["eventsource", "websocket"].includes(request.resourceType())) this.pending.add(request);
      trace(request, "request.started");
    });
    const finish = (request: Request) => {
      if (!this.pending.delete(request)) return;
      trace(request, "request.finished");
      const status = request.existingResponse()?.status();
      if (request.resourceType() === "document" && status && status >= 400 && request.frame() === page.mainFrame()) {
        this.failure = new Error(`The portal returned HTTP ${status}. Check Chrome before continuing.`);
      }
      if (["xhr", "fetch"].includes(request.resourceType()) && (request.failure() || (status && status >= 400))) {
        this.failure = new Error("RTI Online could not load the requested data. Check Chrome before continuing.");
      }
      if (!this.pending.size) this.events.emit("idle");
    };
    page.on("requestfinished", finish);
    page.on("requestfailed", finish);
  }

  async ready(expected?: Locator, state: "visible" | "attached" = "visible") {
    const signal = AbortSignal.timeout(30_000);
    if (expected) {
      // On cached responses the result can arrive without a visible spinner.
      const target = state === "visible" ? expected.filter({ visible: true }) : expected;
      const first = this.busy.or(target).first();
      await browserAction(targetOf(first), "waitForControlOrLoader", () => first.waitFor({ state: "attached", signal }));
    }
    do {
      await browserAction({}, "waitForLoadState", () => this.page.waitForLoadState("load", { signal }));
      await expected?.waitFor({ state, signal });
      if (this.pending.size) await browserAction({}, "waitForNetworkIdle", () => once(this.events, "idle", { signal }));
      await browserAction(targetOf(this.busy), "waitForLoaderHidden", () => this.busy.waitFor({ state: "hidden", signal }));
      if (this.failure) {
        const error = this.failure;
        this.failure = undefined;
        throw error;
      }
    } while (this.pending.size);
  }
}
