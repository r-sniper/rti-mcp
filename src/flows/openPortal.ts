import type { PortalInput } from "../inputs.js";
import { stage } from "../log.js";
import { GuidelinesPage } from "../pages/GuidelinesPage.js";
import { HomePage } from "../pages/HomePage.js";
import { startSession } from "../session.js";

export function undertaking(email: string) {
  return [
    "Please confirm all four points for this RTI.",
    "1. I am an Indian citizen requesting records from a Central Government authority.",
    "2. I have read and understood the [RTI Online guidelines](" + GuidelinesPage.url + ").",
    "3. I will complete verification and authorize any payment myself, or provide my BPL certificate.",
    "4. I authorize the MCP to accept the undertaking and use **" + email + "** for this request.",
  ].join("\n");
}

export async function openPortal(input: PortalInput) {
  const { action, email, registration } = input;
  if (action === "status" && !registration) throw new Error("Supply the registration number for View Status.");

  stage("opening Chrome");
  const session = await startSession(input);
  if (action === "request") {
    stage("accepting the RTI undertaking");
    await new GuidelinesPage(session).acceptUndertaking();
  } else {
    stage("opening the requested RTI lookup");
    await new HomePage(session).openLookup(action);
  }

  stage("preparing email verification");
  await session.verification.email.prepare(email, action === "status" ? registration : undefined);
  return session;
}
