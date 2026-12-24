import { z } from "zod";
import type { Authority } from "./directory.js";

const required = z.string().trim().min(1);
const captchaAnswer = z.string().trim().regex(/^[a-zA-Z0-9]{1,6}$/).optional();
export const draftLimit = 3000;

export function measureDraft(input: string) {
  // A textarea exposes LF, but HTML forms submit each line break as CRLF.
  const text = input.replace(/\r\n?/g, "\n");
  const lineBreaks = text.split("\n").length - 1;
  const used = text.length + lineBreaks;
  return { text, used, remaining: draftLimit - used };
}

export const loginInput = z.strictObject({
  action: z.enum(["request", "status", "history", "reconcile"]).default("request")
    .describe("Request starts or resumes a filing. Status looks up one registration, history lists prior requests and reconcile checks a payment."),
  email: z.email().describe("Applicant email for this session. Changing email starts a separate login."),
  verification: z.enum(["chat", "chrome"]).default("chat")
    .describe("Request verification via a private OTP link with CAPTCHA assistance, or direct entry in Chrome. Lookups use Chrome."),
  registration: required.optional().describe("RTI registration number. Required for status and excluded from other actions."),
  acceptedUndertakingId: z.uuid().optional().describe("ID returned with the undertaking for this email. Valid after the user accepts all four points and the exact request."),
  challengeId: z.uuid().optional().describe("Current login CAPTCHA ID. Without an answer, opens manual entry in Chrome or the private tab."),
  answer: captchaAnswer.describe("Answer for this challengeId. The email screen accepts up to two characters. The emailed OTP stays private."),
}).refine(input => !input.answer || !!input.challengeId, "A CAPTCHA answer requires its challengeId.")
  .refine(input => input.action === "status" ? !!input.registration : !input.registration, "Only status requires a registration number.")
  .refine(input => input.action === "request" || !(input.acceptedUndertakingId || input.challengeId), "Undertaking and CAPTCHA IDs belong to request verification.")
  .refine(input => !(input.acceptedUndertakingId && input.challengeId), "Undertaking acceptance and CAPTCHA entry are separate login stages.");

export type PortalInput = z.infer<typeof loginInput>;

export const applicantDetails = z.object({
  name: required.describe("Applicant's full name for the RTI form."),
  gender: z.enum(["Male", "Female", "Third Gender"]).describe("Applicant's selection from the portal's gender options."),
  address: z.array(required).min(1).max(3).describe("Complete postal address in one to three lines. An edit replaces all lines."),
  pinCode: z.string().regex(/^\d{6}$/).nullable().optional().describe("Optional six-digit postal PIN. Null clears a previous value."),
  state: required.describe("Applicant's state or union territory in India"),
  belowPovertyLine: z.boolean().describe("Whether the applicant claims the BPL fee exemption. A claim requires a certificate upload in Chrome."),
});

export type Applicant = z.infer<typeof applicantDetails>;
export type ApplicantChanges = Partial<Applicant>;

export const draftInput = z.strictObject({
  mode: z.enum(["new", "edit"]).describe("New requires authorityId and text. Edit accepts either changed fields or a separate submission with approvedDraftId."),
  authorityId: required.optional().describe("Central authority ID from search_authority in this session."),
  text: required.regex(/^[a-zA-Z0-9 ,.\-_()/@:&?\\%\r\n]+$/, "Use the RTI portal's allowed characters only.").optional()
    .describe(`Exact request for existing records, excluding applicant contact details. Limit ${draftLimit} characters, counting each line break twice.`),
  ...applicantDetails.partial().shape,
  approvedDraftId: z.uuid().optional().describe("Latest review ID for the approved authority and text. Submitting it in edit mode excludes all form fields. Edits replace this ID."),
  answer: captchaAnswer.describe("Application CAPTCHA for this approvedDraftId. Omitting a required answer shows the image in Chrome."),
}).refine(({ mode, approvedDraftId, answer, ...fields }) => {
  if (approvedDraftId) return mode === "edit" && !Object.keys(fields).length;
  return !answer && (mode === "edit" ? Object.keys(fields).length > 0 : !!fields.authorityId && !!fields.text);
}, "New requires authorityId and text. Edit requires fields to change or an approvedDraftId with an optional CAPTCHA answer.");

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
  draftId: z.uuid().describe("ID returned by draft_rti at payment_ready for this application."),
  method: method.optional().describe("User's selected payment method. Omission requests a choice without starting the gateway handoff."),
});
