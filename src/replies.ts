import { inputRequired, type CallToolResult, type ElicitRequest } from "@modelcontextprotocol/server";
import type { FormValidationError } from "./components/ValidationMessages.js";
import { method } from "./inputs.js";

type ToolReply = CallToolResult & { structuredContent?: Record<string, unknown> };

export function reply(text: string, structuredContent?: Record<string, unknown>): ToolReply {
  return { content: [{ type: "text" as const, text }], structuredContent };
}

// Send only the cropped challenge to the client. Chrome or the private form
// displays it to the user when the client can't provide an answer.
export function captchaReply(image: Buffer, text: string, data: Record<string, unknown>): ToolReply {
  return {
    structuredContent: { ...data, captcha: "image" },
    content: [
      { type: "image", mimeType: "image/png", data: image.toString("base64"), annotations: { audience: ["assistant"] } },
      { type: "text", text },
    ],
  };
}

// Keep corrections actionable, including replies that carry a new CAPTCHA.
export function validation(result: ToolReply, errors: FormValidationError["issues"]) {
  return { ...result, structuredContent: { ...result.structuredContent, status: "validation_failed", errors } };
}

const question = "How would you like to pay the ₹10 RTI application fee? You authorize payment separately.";

export function askMethod(formSupported: boolean) {
  if (!formSupported) {
    return reply("Available payment methods for the ₹10 fee\n" + method.options.join("\n"),
      { status: "method_required", methods: method.options });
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
