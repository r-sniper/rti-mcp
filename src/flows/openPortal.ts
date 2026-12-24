import type { PortalInput } from "../inputs.js";
import { stage } from "../log.js";
import { GuidelinesPage } from "../pages/GuidelinesPage.js";
import { HomePage } from "../pages/HomePage.js";
import { startSession, type Session } from "../session.js";

export function undertaking(email: string) {
  return [
    "RTI undertaking and permissions for this request",
    "1. I am an Indian citizen requesting records from a Central Government authority.",
    "2. I have read and understood the [RTI Online guidelines](" + GuidelinesPage.url + ").",
    "3. I authorize my assistant to answer RTI CAPTCHAs for this request. I will enter the email OTP and authorize any payment myself, or provide my BPL certificate.",
    "4. I authorize the MCP to accept the undertaking and use **" + email + "** for this request.",
  ].join("\n");
}

export async function openEmailVerification(session: Session) {
  stage("accepting the RTI undertaking");
  await new GuidelinesPage(session).acceptUndertaking();
}

export async function openPortal(input: PortalInput) {
  const { action } = input;

  stage("opening Chrome");
  const session = await startSession(input);
  if (action === "request") {
    await openEmailVerification(session);
  } else {
    stage("opening the requested RTI lookup");
    await new HomePage(session).openLookup(action);
  }

  return session;
}
