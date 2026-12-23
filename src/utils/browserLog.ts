import { AsyncLocalStorage } from "node:async_hooks";
import { release } from "node:os";
import type { Dialog, Locator, Page } from "playwright-core";
import { debug, debugEnabled, errorDetails } from "../log.js";
import type { PortalContext } from "./activity.js";
import { isTimeout } from "./errors.js";

interface Target {
  page?: string;
  component?: string;
  field?: string;
  selector?: string;
}

interface WaitOptions {
  signal?: AbortSignal;
  state?: string;
  timeout?: number;
}

const targets = new WeakMap<Locator, Target>();
const actions = new AsyncLocalStorage<Target & { actionId: number }>();
let sequence = 0;

// Attach logical names without changing the selector Playwright uses or displays.
export function named(locator: Locator, field: string, component?: string) {
  if (debugEnabled) targets.set(locator, { ...targets.get(locator), field, component });
  return locator;
}

export function targetOf(locator: Locator): Target {
  if (!debugEnabled) return {};
  return { ...targets.get(locator), selector: locator.toString() };
}

export function logChromeSession(version: string, background: boolean) {
  debug("browser.session", { platform: process.platform, release: release(), chromeVersion: version, background });
}

export function browserAction<T>(target: Target, operation: string, run: () => Promise<T>, options?: WaitOptions): Promise<T> {
  if (!debugEnabled) return run();
  const parent = actions.getStore();
  const action = { ...parent, ...target, actionId: ++sequence };
  const fields = { ...action, parentId: parent?.actionId, operation, state: options?.state, timeoutMs: options?.timeout };
  return actions.run(action, async () => {
    const start = Date.now();
    debug("browser.action.started", fields);
    try {
      const result = await run();
      const outcome = typeof result === "boolean" || operation === "count" ? String(result) : undefined;
      debug("browser.action.completed", { ...fields, durationMs: Date.now() - start, outcome });
      return result;
    } catch (error) {
      const durationMs = Date.now() - start;
      // performAction cancels the remaining waits once one destination wins.
      if (options?.signal?.aborted && !isTimeout(options.signal.reason)) {
        debug("browser.action.cancelled", { ...fields, durationMs });
      } else {
        debug("browser.action.failed", { ...fields, durationMs, timeout: isTimeout(error), ...errorDetails(error) });
      }
      throw error;
    }
  });
}

// Dialogs arrive as events, outside the Page and Locator proxies.
export function respondToDialog(button: Locator, dialog: Dialog, accept: boolean) {
  return browserAction(targetOf(button), accept ? "acceptDialog" : "dismissDialog",
    () => accept ? dialog.accept() : dialog.dismiss());
}

const factories = new Set(["locator", "filter", "and", "or", "first", "last", "nth", "describe"]);
const operations = new Set([
  "goto", "waitForURL", "waitForLoadState", "waitForEvent", "bringToFront", "screenshot", "pdf",
  "fill", "blur", "check", "uncheck", "setChecked", "focus", "click", "selectOption", "waitFor", "press",
  "isVisible", "isChecked", "isEnabled", "isEditable", "inputValue", "count", "innerText", "allInnerTexts",
  "evaluate", "evaluateAll", "elementHandles", "getAttribute", "textContent", "setInputFiles",
]);

// Intercept public Page and Locator calls only. Keep typed values and page content out of the log.
export function pageContext(context: PortalContext, pageName: string): PortalContext {
  if (!debugEnabled) return context;
  const scope = { page: pageName };

  function observe<T extends Page | Locator>(source: T): T {
    return new Proxy(source, {
      get(target, key, receiver) {
        const method = Reflect.get(target, key);
        if (typeof key !== "string" || typeof method !== "function") return method;
        if (key === "page") return () => page;
        if (factories.has(key) || key.startsWith("getBy")) {
          return (...args: unknown[]) => {
            const child: Locator = method.apply(target, args);
            const observed = observe(child);
            targets.set(observed, targets.get(receiver) ?? scope);
            return observed;
          };
        }
        if (!operations.has(key)) return method.bind(target);
        return (...args: unknown[]) => {
          const metadata = target === context.page ? scope : targetOf(receiver);
          const options = key.startsWith("waitFor") ? args.at(-1) as WaitOptions : undefined;
          return browserAction(metadata, key, () => method.apply(target, args), options);
        };
      },
    });
  }

  const page = observe(context.page);
  const activity = {
    get submissions() { return context.activity.submissions; },
    ready(expected?: Locator, state: "visible" | "attached" = "visible") {
      return browserAction(expected ? targetOf(expected) : scope, "ready", () => context.activity.ready(expected, state),
        expected ? { state } : undefined);
    },
  };
  return { page, activity };
}
