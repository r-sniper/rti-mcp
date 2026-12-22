import { z } from "zod";
import type { Authority } from "./directory.js";

const genders = ["Male", "Female", "Third Gender"] as const;
const required = z.string().trim().min(1);
export const draftLimit = 3000;

export const draftInput = z.object({
  authorityId: required.describe("ID returned by search_authority"),
  text: required.regex(/^[a-zA-Z0-9 ,.\-_()/@:&?\\%\r\n]+$/, "Use the RTI portal's allowed characters only."),
});

export function measureDraft(input: string) {
  // A textarea exposes LF, but HTML forms submit each line break as CRLF.
  const text = input.replace(/\r\n?/g, "\n");
  const lineBreaks = text.split("\n").length - 1;
  const used = text.length + lineBreaks;
  return { text, lineBreaks, used, remaining: draftLimit - used };
}

export const filingInput = z.object({
  draftId: z.uuid(),
  approved: z.literal(true).describe("Only after the user explicitly approves this exact draft"),
  applicant: z.object({
    indianCitizen: z.literal(true),
    name: required,
    gender: z.enum(genders),
    address: z.array(required).min(1).max(3).describe("Postal address, one to three lines"),
    pinCode: z.string().regex(/^\d{6}$/).optional(),
    state: required.describe("State or union territory of the applicant's postal address in India"),
    belowPovertyLine: z.boolean(),
  }),
});

export interface Draft {
  id: string;
  authority: Authority;
  text: string;
}

export type Applicant = z.infer<typeof filingInput>["applicant"];

export const portalInput = z.object({
  action: z.enum(["request", "status", "history", "reconcile"]),
  email: z.email(),
  verification: z.enum(["chat", "chrome"]).default("chat").describe(
    "Requests only. Show the CAPTCHA and a private OTP link in chat, or let the user verify directly in Chrome."
  ),
  registration: z.string().trim().min(1).optional().describe("Required for status only"),
  acceptedUndertakingId: z.uuid().optional().describe(
    "For requests only. Omit first. Supply the returned ID only after explicit chat confirmation of all points for this email."
  ),
});

export type PortalInput = z.infer<typeof portalInput>;

export const captchaInput = z.object({
  challengeId: z.uuid(),
  answer: z.string().trim().regex(/^[a-z0-9]{1,2}$/i).describe("Only the user's own answer to this CAPTCHA image"),
});

export type CaptchaInput = z.infer<typeof captchaInput>;

export const manual = "Choose in Chrome";
export const method = z.enum([
  "UPI QR", "SBI net banking / YONO", "Other bank net banking", "SBI debit card", "Other bank debit card", "Credit card", manual,
]);
export type PaymentMethod = z.infer<typeof method>;

export const paymentInput = z.object({
  draftId: z.uuid(),
  method: method.optional().describe("Omit to ask the user initially. Omit on CAPTCHA replies to keep the selected method. Never infer a preference."),
  challengeId: z.uuid().optional().describe("Include the latest application challenge ID with the user's answer."),
  applicationCaptcha: z.string().regex(/^[a-zA-Z0-9]{1,6}$/).optional()
    .describe("Only the user's answer to the RTI application CAPTCHA. Never supply a payment code."),
});
