import { inputRequired, type CallToolResult, type ElicitRequest } from "@modelcontextprotocol/server";
import type { FormValidationError } from "./components/ValidationMessages.js";
import { method } from "./inputs.js";

export function reply(text: string) {
  return { content: [{ type: "text" as const, text }] };
}

// Send only the cropped challenge to the client. Chrome or the private form
// displays it to the user when the client can't provide an answer.
export function captchaReply(image: Buffer, instructions: string): CallToolResult {
  return {
    content: [
      { type: "image", mimeType: "image/png", data: image.toString("base64"), annotations: { audience: ["assistant"] } },
      { type: "text", text: instructions },
    ],
  };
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
