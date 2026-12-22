import { inputRequired, type ElicitRequest } from "@modelcontextprotocol/server";
import { method } from "./inputs.js";

export function reply(text: string) {
  return { content: [{ type: "text" as const, text }] };
}

const question = "How would you like to pay the ₹10 RTI application fee? Continuing submits the approved RTI request and opens the selected option. You authorize payment separately.";

export function askMethod(formSupported: boolean) {
  if (!formSupported) {
    return reply("Ask this single-choice question in chat and wait for the answer before calling select_payment again.\n"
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
