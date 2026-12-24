import { AsyncLocalStorage } from "node:async_hooks";
import type { Dialog, Locator } from "playwright-core";
import type { Activity } from "./activity.js";
import { browserAction, respondToDialog, targetOf } from "./browserLog.js";
import { ActionError, isTimeout } from "./errors.js";
import { Captcha } from "../components/Captcha.js";
import { checkValidation, debugValidation, invalidFields } from "../components/ValidationMessages.js";
import { debug, info } from "../log.js";

type Destination = Locator | ((url: URL) => boolean);

interface ActionOptions {
  captcha?: boolean;
  validation?: Locator;
  timeout?: number;
  confirmation?: { url: string; message: string; waitForRedirectOnDismissal?: boolean };
}

/** A click completes only when its destination is observed. Never repeat an uncertain action. */
export function performAction(button: Locator, activity: Activity, destination: Destination,
  options: ActionOptions = {}) {
  return browserAction(targetOf(button), "performAction", () => clickAndWait(button, activity, destination, options));
}

async function clickAndWait(button: Locator, activity: Activity, destination: Destination,
  options: ActionOptions) {
  const page = button.page();
  const target = typeof destination === "function" ? destination : destination.filter({ visible: true }).first();
  const reached = () => typeof target === "function" ? target(new URL(page.url())) : target.isVisible();
  const fields = invalidFields(page);
  const invalid = options.validation ? fields.or(options.validation) : fields;
  const challenge = Captcha.error(page);
  let priorCaptcha = options.captcha && await challenge.isVisible();
  let confirmation = options.confirmation;
  const loaded = () => {
    priorCaptcha = false;
    confirmation = undefined;
  };
  const dialog = Promise.withResolvers<"captcha" | "blocked">();
  let sawAlert = false;
  // Playwright dispatches events in the browser's context. Retain this tool's log reference.
  const onDialog = AsyncLocalStorage.bind(async (event: Dialog) => {
    const type = event.type();
    const message = event.message();
    debug("form.dialog", { type, message });
    // Only the first dialog on the initiating page can be approved by this click.
    const expected = type === "confirm" && page.url() === confirmation?.url ? confirmation : undefined;
    const accept = expected?.message === message;
    confirmation = undefined;
    await respondToDialog(button, event, accept);
    // Some forms navigate even after Cancel. The destination still has to appear.
    if (accept || expected?.waitForRedirectOnDismissal) return;
    if (type !== "alert") dialog.resolve("blocked");
    else if (options.captcha && Captcha.rejected.test(message)) dialog.resolve("captcha");
    // An alert can precede a redirect. Wait for the destination or a visible validation error.
    else sawAlert = true;
  });
  const cancel = new AbortController();
  const wait = { timeout: options.timeout ?? 30_000, signal: cancel.signal };
  await activity.ready(button);
  if (await reached()) {
    info("form.not_attempted", { reason: "destination_already_visible" });
    throw new ActionError("The next step was already visible. No action was taken.");
  }
  page.on("dialog", onDialog);
  page.on("load", loaded);
  try {
    await button.click();
    await activity.ready();
    const outcome = await Promise.race([
      dialog.promise,
      typeof target === "function" ? page.waitForURL(target, wait) : target.waitFor(wait),
      invalid.first().waitFor(wait),
      ...(options.captcha && !priorCaptcha ? [challenge.waitFor(wait)] : []),
    ]);
    await activity.ready();
    if (outcome === "blocked") {
      info("form.blocked", { reason: "dialog_dismissed" });
      throw new ActionError("The portal requested confirmation or input. The dialog was dismissed without approval.");
    }
    if (outcome === "captcha") return "captcha";
    if (options.captcha && !priorCaptcha && await challenge.isVisible()) {
      await debugValidation(challenge);
      return "captcha";
    }
    if (await reached()) {
      info("form.advanced");
      return "advanced";
    }
    await checkValidation(invalid);
  } catch (error) {
    if (!isTimeout(error)) throw error;
  } finally {
    cancel.abort();
    page.off("dialog", onDialog);
    page.off("load", loaded);
  }
  info("form.unconfirmed", { sawAlert });
  const notice = sawAlert ? "The portal displayed an alert. " : "";
  throw new ActionError(notice + "The expected next step did not appear. The outcome is unconfirmed. Check the existing window before any further action.");
}
