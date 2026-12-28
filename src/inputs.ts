import { z } from "zod";
import type { Authority } from "./directory.js";

const required = z.string().trim().min(1);
export const draftLimit = 3000;

export function measureDraft(input: string) {
  // A textarea exposes LF, but HTML forms submit each line break as CRLF.
  const text = input.replace(/\r\n?/g, "\n");
  const lineBreaks = text.split("\n").length - 1;
  const used = text.length + lineBreaks;
  return { text, used, remaining: draftLimit - used };
}

export const loginInput = z.strictObject({
  action: z.enum(["request", "status", "history", "reconcile"]).default("request"),
  email: z.email(),
  verification: z.enum(["chat", "chrome"]).default("chat").describe("For requests, verify privately from chat or manually in Chrome."),
  registration: required.optional().describe("Required for status only"),
  acceptedUndertakingId: z.uuid().optional().describe("Only after the user confirms all four points for this email."),
  challengeId: z.uuid().optional().describe("Latest email or OTP-screen CAPTCHA ID. Omit answer to show the user the challenge."),
  answer: z.string().trim().regex(/^[a-zA-Z0-9]{1,6}$/).optional().describe("Answer to the current CAPTCHA image only. Never the emailed OTP."),
}).refine(input => !input.answer || !!input.challengeId, "Supply the challengeId with the CAPTCHA answer.").meta({
  if: { required: ["action"], properties: { action: { const: "status" } } },
  then: { required: ["registration"] },
  else: { properties: { registration: false } },
  dependentRequired: { answer: ["challengeId"] },
  dependentSchemas: {
    acceptedUndertakingId: { properties: { action: { const: "request" }, challengeId: false } },
    challengeId: { properties: { action: { const: "request" } } },
  },
});

export type PortalInput = z.infer<typeof loginInput>;

export const applicantDetails = z.object({
  name: required,
  gender: z.enum(["Male", "Female", "Third Gender"]),
  address: z.array(required).min(1).max(3).describe("Complete postal address, one to three lines. Include unchanged lines when correcting one line."),
  pinCode: z.string().regex(/^\d{6}$/).nullable().optional().describe("Optional. Use null to clear a previous PIN code."),
  state: required.describe("Applicant's state or union territory in India"),
  belowPovertyLine: z.boolean(),
});

export type Applicant = z.infer<typeof applicantDetails>;
export type ApplicantChanges = Partial<Applicant>;

export const draftInput = z.strictObject({
  mode: z.enum(["new", "edit"]).describe("New fills the application. Edit changes only supplied fields or submits the current review."),
  authorityId: required.optional().describe("ID from search_authority"),
  text: required.regex(/^[\p{L}\p{M}\p{Nd}।॥ ,.\-_()/@:&?\\%\r\n]+$/u, "Use the RTI portal's allowed characters only.").optional(),
  ...applicantDetails.partial().shape,
  approvedDraftId: z.uuid().optional().describe("Use in edit mode only after approval of this exact request. Omit all form fields."),
  answer: z.string().trim().regex(/^[a-zA-Z0-9]{1,6}$/).optional().describe("Current application CAPTCHA answer. When a CAPTCHA is pending, omit answer to show it in Chrome."),
}).refine(({ mode, approvedDraftId, answer, ...fields }) => {
  if (approvedDraftId) return mode === "edit" && !Object.keys(fields).length;
  return !answer && (mode === "edit" ? Object.keys(fields).length > 0 : !!fields.authorityId && !!fields.text);
}, "New requires authorityId and text. Submit separately with edit, approvedDraftId and the current CAPTCHA answer if shown.").meta({
  if: { properties: { mode: { const: "new" } } },
  then: {
    required: ["authorityId", "text"],
    // A preview has no applicant. The workflow reports missing filing fields together.
    if: { anyOf: Object.keys(applicantDetails.shape).map(field => ({ required: [field] })) },
    then: { required: applicantDetails.toJSONSchema({ io: "input" }).required },
  },
  else: { title: "Edit at least one field or submit a review", minProperties: 2 },
  dependentRequired: { answer: ["approvedDraftId"] },
  dependentSchemas: {
    approvedDraftId: {
      properties: { mode: { const: "edit" } },
      propertyNames: { enum: ["mode", "approvedDraftId", "answer"] },
    },
  },
});

export type DraftInput = z.infer<typeof draftInput>;

export interface Draft {
  authority: Authority;
  text: string;
  applicant: Applicant;
}

export const manual = "Choose in Chrome";
export const method = z.enum([
  "UPI QR", "SBI net banking / YONO", "Other bank net banking", "SBI debit card", "Other bank debit card", "Credit card", manual,
]);
export type PaymentMethod = z.infer<typeof method>;

export const paymentInput = z.strictObject({
  draftId: z.uuid().describe("ID returned when draft_rti reaches the payment screen"),
  method: method.optional().describe("Omit to ask the user. Supply only their choice on the payment screen."),
});
