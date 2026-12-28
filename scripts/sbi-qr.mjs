import { readFile } from "node:fs/promises";
import { isCallToolResult } from "@modelcontextprotocol/server";
import { PaymentPage } from "../dist/pages/PaymentPage.js";
import { SbiGatewayPage } from "../dist/pages/SbiGatewayPage.js";
import { named, pageContext } from "../dist/utils/browserLog.js";
import { readUpiPayment } from "../dist/utils/upi.js";

// Compare the live tile's pointer target with the link used by the MCP.
function hitTarget(link) {
  const rect = link.getBoundingClientRect();
  const target = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
  if (link.contains(target)) return "UPI link";
  if (target?.matches('a.stretched-link[name="paymoderadio"]')) return "paymoderadio overlay";
  return "outside the UPI link";
}

// Inspect the click target without sending another click to SBI.
export async function openQrForInspection(session) {
  const { page } = pageContext(session, "SbiInspection");
  if (!await new PaymentPage(session).openGateway()) throw new Error("RTI redirect not confirmed.");
  const gateway = new SbiGatewayPage(session);
  if (!await gateway.ready("UPI QR")) throw new Error("SBI UPI option not confirmed.");
  const link = named(page.getByRole("link", { name: "UPI", exact: true }), "upiLink");
  try {
    await link.click({ trial: true, timeout: 2500 });
    console.log("The UPI arrow passed Playwright's click checks.");
  } catch (error) {
    if (!error.message.includes("intercepts pointer events")) throw error;
    console.log("Playwright confirmed that another element intercepts the UPI link click.");
  }
  console.log("Pointer target at the UPI arrow: " + await link.evaluate(hitTarget));
  const upi = await gateway.openUpi();
  if (!await upi.verifiedPayment()) throw new Error("Could not verify the SBI QR.");
  console.log("Decoded ₹10 UPI QR and matched the transaction reference.");
}

// Check both chat representations while the temporary file is still available.
export async function verifyChatQr(payment) {
  await payment.checkScreen();
  const result = await payment.open("UPI QR");
  if (result.isError) throw new Error(result.content[0].text);
  if (!isCallToolResult(result)) throw new Error("Invalid MCP tool response.");
  const image = result.content.find(item => item.type === "image" && item.mimeType === "image/png");
  const message = result.content.find(item => item.type === "text").text;
  const path = message.match(/!\[SBI UPI QR for this RTI\]\((.+)\)/)?.[1];
  if (!image?.annotations?.audience?.includes("user") || !path) throw new Error("Missing chat image or file link.");
  const bytes = Buffer.from(image.data, "base64");
  const qr = readUpiPayment(bytes);
  if (!qr || !message.includes(qr.payee) || !bytes.equals(await readFile(path))) {
    throw new Error("QR image, payee and linked PNG did not match.");
  }
  console.log("Verified MCP response, user-visible ₹10 QR, payee and identical local PNG.");
}
