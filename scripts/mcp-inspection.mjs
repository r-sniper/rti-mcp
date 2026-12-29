import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { verifyChatQr } from "./sbi-qr.mjs";

function message(result) {
  return result.content.filter(item => item.type === "text").map(item => item.text).join("\n");
}

function token(result, name) {
  const id = message(result).match(new RegExp(name + " ([a-f0-9-]{36})\\b"))?.[1];
  if (!id) throw new Error("Missing " + name + " in the MCP response.");
  return id;
}

function challenge(result) {
  const image = result.content.find(item => item.type === "image" && item.mimeType === "image/png");
  return image && Buffer.from(image.data, "base64");
}

async function verifyEmail(call, { email, answer, ask, stop }) {
  const login = fields => call("login", { email, ...fields });
  const undertaking = await login();
  let result = await login({ acceptedUndertakingId: token(undertaking, "acceptedUndertakingId") });
  for (const stage of ["email", "otp"]) {
    await stop(stage);
    const image = challenge(result);
    if (image) result = await login({ challengeId: token(result, "challengeId"), answer: await answer(stage, image) });
  }

  // Use the same single-use local form as chat. Never send the OTP in a tool argument.
  const link = message(result).match(/\]\((http:\/\/127\.0\.0\.1:\d+\/[a-f0-9-]{36})\)/)?.[1];
  if (!link) throw new Error("Missing private verification link.");
  const response = await fetch(link, {
    method: "POST", headers: { Origin: new URL(link).origin }, redirect: "manual",
    body: new URLSearchParams({ code: await ask("RTI email OTP") }),
  });
  await response.body.cancel();
  if (!message(await login()).startsWith("Email verified.")) throw new Error("Email verification incomplete.");
}

async function run(client, options) {
  async function call(name, args) {
    const result = await client.callTool({ name, arguments: args }, { timeout: 120_000 });
    if (result.isError || result.structuredContent?.status === "validation_failed") throw new Error(message(result));
    console.log("MCP " + name + " completed");
    return result;
  }
  async function find(query, name) {
    const entries = JSON.parse(message(await call("search_authority", { query })));
    const matches = entries.filter(entry => entry.name === name && entry.ministry === "Ministry of Railways");
    if (matches.length !== 1) throw new Error("Expected one English directory entry for " + name);
    return matches[0];
  }

  const { applicant, text, answer, stop } = options;
  const ministry = await find("Ministry of Railways", "Ministry of Railways");
  const cris = await find("CRIS", "Centre for Railway Information System (CRIS)");
  await verifyEmail(call, options);
  const draft = args => call("draft_rti", args);
  function reviewId(result, authority) {
    if (!message(result).includes(authority.name + "\n\n" + text + "\n\n")) throw new Error("Unexpected draft review.");
    return token(result, "approvedDraftId");
  }
  const initial = await draft({ mode: "new", authorityId: ministry.id, ...applicant, text });
  const reviews = new Set([reviewId(initial, ministry)]);
  console.log("Verified Ministry of Railways review");
  await stop("application");

  // Exercise a real in-place edit. Only the CRIS test request can proceed to SBI.
  let result = await draft({ mode: "edit", authorityId: cris.id });
  // A separate read-only preview may issue one more review before payment.
  let approvedDraftId;
  do {
    approvedDraftId = reviewId(result, cris);
    if (reviews.has(approvedDraftId)) throw new Error("The server reused a stale draft review.");
    reviews.add(approvedDraftId);
    const image = challenge(result);
    result = await draft({ mode: "edit", approvedDraftId, answer: image && await answer("Application", image) });
  } while (result.structuredContent?.status !== "payment_ready");
  await stop("payment");
  const { draftId } = result.structuredContent;
  if (draftId !== approvedDraftId) throw new Error("Payment does not match the approved CRIS review.");
  const choices = await call("make_payment", { draftId });
  if (!message(choices).includes("UPI QR")) throw new Error("Missing UPI QR choice.");
  await verifyChatQr(await call("make_payment", { draftId, method: "UPI QR" }));
  console.log("Do not scan or pay.");
  await stop("qr");
}

export async function inspectMcp(options) {
  const client = new Client({ name: "inspect-upi", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath, args: ["dist/index.js"],
    // Keep the server's application preview and approved text in this disposable run.
    env: { RTI_MCP_OUTPUT_DIR: options.folder },
  });
  try {
    await client.connect(transport);
    await run(client, options);
  } finally {
    if (!options.close) await options.ask("Press Enter to close Chrome.");
    await client.close();
  }
}
