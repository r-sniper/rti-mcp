import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { step } from "../log.js";
import { ReceiptPage } from "../pages/ReceiptPage.js";
import type { Session } from "../session.js";

export async function saveRecord(session: Session) {
  const { action, folder, saveDownload } = session;
  const receipt = new ReceiptPage(session);
  const { numbers, status } = await step("reading the RTI result", () => receipt.read());
  const result = numbers.length ? "Registration numbers seen: " + numbers.join(", ") : "No registration number found.";
  const caution = action === "request" || action === "reconcile"
    ? "If the result is unclear, check history and payment reconciliation. Do not pay or submit again."
    : "";
  const name = action + "-" + Date.now();
  await mkdir(folder, { recursive: true });
  await receipt.save(join(folder, name));
  if (action === "request" && numbers.length) await step("downloading the RTI receipt", () => receipt.download(saveDownload));
  const message = [result, ...status, caution, "Saved PNG and PDF in " + folder].filter(Boolean).join("\n");
  return {
    message, complete: action !== "request" || numbers.length > 0,
    record: { registrationNumbers: numbers, portalStatus: status, folder },
  };
}
