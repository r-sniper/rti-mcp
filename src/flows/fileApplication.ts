import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Applicant, Draft } from "../inputs.js";
import { info, stage } from "../log.js";
import type { Session } from "../session.js";

export async function waitForApplication({ application, verification }: Session, update?: AbortSignal) {
  stage("email verification");
  try {
    if (await application.waitForForm(update)) {
      info("application.ready");
      return true;
    }
  } catch (error) {
    if (!update?.aborted) throw error;
    if (update.reason.retry) return false;
    info("verification.stopped", { reason: update.reason.reason });
    throw new Error(update.reason.message + " The approved draft is saved. No application was filled. Stop polling.");
  }
  await verification.checkPending(!!update);
  info("verification.pending");
  return false;
}

export async function fileApplication({ application, email, folder }: Session, draft: Draft, applicant: Applicant) {
  stage("selecting the authority");
  await application.ready();
  await application.authority.select(draft.authority);
  stage("filling applicant details");
  await application.applicant.fill(applicant, email);
  stage("filling the approved draft");
  await application.enterRequest(draft.text);
  stage("validating the application");
  await application.validate();

  stage("saving the application preview");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "approved.txt"), draft.authority.name + "\n\n" + draft.text);
  await application.savePreview(join(folder, "application.png"));
  if (applicant.belowPovertyLine) {
    return "Form filled. Upload your BPL certificate, complete any security code and submit in Chrome. Tell me when the result appears.";
  }

  // Stop before opening a payment session until the user chooses a method.
  if (await application.needsPreview()) {
    stage("opening the RTI preview");
    await application.preview();
  }
}
