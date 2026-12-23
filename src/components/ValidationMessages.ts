import type { ElementHandle, Locator, Page } from "playwright-core";
import { onPortal } from "../utils/activity.js";
import { named } from "../utils/browserLog.js";
import { ActionError } from "../utils/errors.js";
import { debug, debugEnabled, info } from "../log.js";
import type { FieldResult } from "./fields/Field.js";

type Issue = { field: string; message: string };

// Collect failures from nested forms without keeping entered or retained values.
export class FormChecks {
  private readonly issues = new Map<string, Issue>();

  get valid() {
    return this.issues.size === 0;
  }

  add(field: string, result: FieldResult<unknown>) {
    if (result.matches) return;
    const message = result.retained === "" ? "The field is blank." : "The form did not retain the expected value.";
    this.report(field, message);
  }

  report(field: string, message: string) {
    this.issues.set(field, { field, message });
  }

  assertValid() {
    if (!this.valid) throw new FormValidationError([...this.issues.values()]);
  }
}

// Keep field identity through performAction. Timeouts and ambiguous outcomes stay ActionErrors.
export class FormValidationError extends ActionError {
  constructor(readonly issues: Issue[]) {
    super("Form validation failed. " + issues.map(issue => issue.field + " — " + issue.message).join(" "));
  }
}

const invalidControls = 'input:invalid, select:invalid, textarea:invalid, [aria-invalid="true"], .is-invalid';

export function invalidFields(page: Page) {
  const controls = page.locator(invalidControls);
  const notices = page.locator('[role="alert"], .error, .validation-error, .invalid-feedback, .field-validation-error, [aria-live="assertive"]')
    .filter({ hasText: /\S/ });
  // Some RTI rows display plain text without an error class or accessibility attributes.
  const inline = page.getByText(/^(?:please (?:select|choose|enter|provide|fill in)\b|invalid\b|.{1,50} (?:is required|is invalid|cannot be blank)\b)/i);
  return named(controls.or(notices).or(inline).filter({ visible: true }), "invalidFields", "ValidationMessages");
}

export async function debugValidation(elements: Locator, ignored: ElementHandle[] = []) {
  if (!debugEnabled) return;
  const messages = await elements.evaluateAll((nodes, skip) => nodes.flatMap(node => {
    if (skip.includes(node)) return [];
    if (node instanceof HTMLInputElement || node instanceof HTMLSelectElement || node instanceof HTMLTextAreaElement) {
      return [node.validationMessage, ...(node.ariaErrorMessageElements ?? []).map(error => error.textContent)];
    }
    return [node.textContent];
  }), ignored);
  for (const message of new Set(messages)) {
    if (message) debug("form.validation_message", { message });
  }
}

// Keep the standard messages for info logs, tool results and the private verification page.
async function readIssues(elements: Locator, deferred?: Locator): Promise<Issue[]> {
  const ignored = await deferred?.elementHandles() ?? [];
  await debugValidation(elements, ignored);
  if (!onPortal(elements.page())) {
    return [{ field: "Form", message: "Check the highlighted fields in the current window." }];
  }
  return elements.evaluateAll((nodes, ignored) => {
    const issues = new Map<string, { field: string; message: string }>();
    const captionText = (element?: Element | null) => {
      const copy = element?.cloneNode(true) as Element | undefined;
      copy?.querySelectorAll("input, select, textarea, button, .error, [role=alert]").forEach(child => child.remove());
      return copy?.textContent?.trim();
    };
    for (const node of nodes) {
      if (ignored.some(element => element === node)) continue;
      const row = node.closest("tr");
      const owner = node instanceof HTMLLabelElement ? node.control : null;
      const field = node.matches("input,select,textarea") ? node : owner ??
        node.closest("td, .form-group, .field")?.querySelector("input,select,textarea");
      const control = field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement
        ? field : null;
      if (control && ignored.includes(control)) continue;
      const label = captionText(control?.labels?.[0]);
      const caption = row?.cells[0];
      const heading = caption && !caption.contains(node) ? captionText(caption) : null;
      const text = node === field ? "" : node.textContent?.trim() ?? "";
      const prompt = text.match(/^please (select|choose|enter|provide|fill in) (?:a |an |the )?([a-z -]{1,40}[1-3]?)[.!]?$/i);
      const constraint = text.match(/^([a-z -]{1,40}[1-3]?) (is required|is invalid|cannot be blank)[.!]?$/i);
      const raw = (field?.getAttribute("aria-label") || label || heading || prompt?.[2] || constraint?.[1] || field?.getAttribute("name") || "")
        .replace(/[_*:\s]+/g, " ").replace(/\?$/, "").trim();
      const name = /^[a-z][a-z ()/-]{0,47}[1-3]?$/i.test(raw) ? raw[0].toUpperCase() + raw.slice(1) : "Form";
      const missing = control?.validity.valueMissing || control?.matches('[aria-required="true"]') && !control.value;
      if (control === node && !missing && control.validity.valid && !control.matches('[aria-invalid="true"], .is-invalid')) continue;
      const verb = prompt?.[1] || (missing ? field instanceof HTMLSelectElement ? "select" : "enter" : null);
      const message = name === "Form" ? "The portal displayed a validation error."
        : verb ? "Please " + verb.toLowerCase() + " " + name.toLowerCase() + "."
        : constraint ? name + " " + constraint[2].toLowerCase() + "."
        : "Check the highlighted field.";
      if (!issues.has(name) || verb) issues.set(name, { field: name, message });
    }
    return [...issues.values()];
  }, ignored);
}

// Notices can survive until the next click. Check the current controls here and read notices in performAction.
export function checkFilledForm(form: Locator, deferred: Locator) {
  const fields = named(form.locator(`:is(${invalidControls}, [aria-required="true"]):not(input[type=file]):visible`), "requiredFields", "ValidationMessages");
  return checkValidation(fields, deferred);
}

export async function checkValidation(fields: Locator, deferred?: Locator) {
  const issues = await readIssues(fields, deferred);
  if (!issues.length) return;
  info("form.validation_failed", { errors: issues });
  throw new FormValidationError(issues);
}
