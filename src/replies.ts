import { inputRequired, type CallToolResult, type ElicitRequest } from "@modelcontextprotocol/server";
import type { FormValidationError } from "./components/ValidationMessages.js";
import { method } from "./inputs.js";

export function reply(text: string) {
  return { content: [{ type: "text" as const, text }] };
}

// Keep corrections actionable, including replies that carry a new CAPTCHA.
export function validation(result: CallToolResult, errors: FormValidationError["issues"]) {
  return { ...result, structuredContent: { status: "validation_failed", errors } };
}

const question = "How would you like to pay the ₹10 RTI application fee? You authorize payment separately.";

export function askMethod(formSupported: boolean) {
  if (!formSupported) {
    return reply("Ask this single-choice question in chat and wait for the answer before calling make_payment again.\n"
      + question + "\n" + method.options.map((label, i) => (i + 1) + ". " + label).join("\n"));
  }
  const payment: ElicitRequest = {
    method: "elicitation/create",
    params: {
      mode: "form", message: question,
      requestedSchema: {
        type: "object", required: ["method"],
        properties: { method: { type: "string", title: "Payment method", enum: method.options } },
      },
    },
  };
  return inputRequired({ inputRequests: { payment } });
}
