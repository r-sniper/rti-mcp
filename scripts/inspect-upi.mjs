import { mkdir, mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { parseArgs } from "node:util";
import { loadDirectory, search } from "../dist/directory.js";
import { Filing } from "../dist/flows/fileApplication.js";
import { openEmailVerification } from "../dist/flows/openPortal.js";
import { loginInput } from "../dist/inputs.js";
import { startSession } from "../dist/session.js";
import { inspectMcp } from "./mcp-inspection.mjs";
import { openQrForInspection } from "./sbi-qr.mjs";
import { observeSbi } from "./sbi-markup.mjs";

const applicant = {
  name: "Test Applicant", gender: "Male", address: ["Test Address", "Mumbai"],
  state: "Maharashtra", belowPovertyLine: false,
};
const text = "Test request for inspecting the UPI payment screen. No information requested.";
const stages = ["email", "otp", "application", "payment", "gateway", "upi", "qr"];

// A terminal or a local agent can supply the current challenge. Never echo input.
const input = createInterface({
  input: process.stdin, terminal: true, output: new Writable({ write(chunk, encoding, done) { done(); } }),
});

async function ask(prompt) {
  process.stdout.write(prompt + "\n");
  return (await input.question("")).trim();
}

async function answer(folder, step, image) {
  const path = join(folder, "challenge.png");
  await writeFile(path, image, { mode: 0o600 });
  try {
    return await ask(step + " CAPTCHA in Chrome or " + path);
  } finally {
    await unlink(path);
  }
}

async function verify({ email, verification, folder }, stop) {
  await verification.email.fill(email);
  await stop("email");
  const challenge = await verification.emailChallenge();
  const result = await verification.requestOtp(email, await answer(folder, "Email", challenge.image));
  if (result !== "advanced") throw new Error("RTI rejected the email CAPTCHA.");
  await stop("otp");
  const otp = await verification.otpChallenge();
  const captcha = otp && await answer(folder, "OTP screen", otp.image);
  const outcome = await verification.verifyOtp(await ask("RTI email OTP"), captcha);
  if (outcome !== "verified") throw new Error(outcome.message ?? "Email verification incomplete.");
}

async function preparePayment(session, authority, stop) {
  const filing = new Filing(session, { authority, applicant, text });
  let review = await filing.fill();
  await stop("application");
  // A separate read-only preview can supply a new review and CAPTCHA.
  while (!filing.payment) {
    const message = review.content.find(item => item.type === "text").text;
    if (review.structuredContent?.status === "validation_failed") throw new Error(message);
    const [, id] = message.match(/approvedDraftId ([a-f0-9-]{36})/);
    const image = review.content.find(item => item.type === "image");
    const captcha = image && await answer(session.folder, "Application", Buffer.from(image.data, "base64"));
    review = await filing.submit(id, captcha);
  }
  await stop("payment");
  return filing.payment;
}

async function inspectUpi({ "stop-at": stopAt, mcp, close }) {
  if (mcp && ["gateway", "upi"].includes(stopAt)) throw new Error("Use direct inspection for stages inside make_payment.");
  const finished = Symbol("stop");
  async function stop(stage) {
    console.log("Reached " + stage);
    if (stopAt === stage) throw finished;
  }

  const email = process.env.RTI_EMAIL || await ask("RTI email");
  await mkdir("tmp", { recursive: true });
  const folder = await mkdtemp(resolve("tmp", "upi-"));
  if (mcp) {
    try {
      await inspectMcp({ email, folder, answer: answer.bind(null, folder), ask, applicant, text, stop, close });
    } catch (error) {
      if (error !== finished) throw error;
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
    return;
  }
  const login = loginInput.parse({ email, action: "request", verification: "chrome" });
  const authority = search(await loadDirectory(), "CRIS").find(entry => entry.id === "959");
  if (!authority) throw new Error("CRIS is unavailable in the RTI directory.");
  console.log(authority.name, text);
  const session = { ...await startSession(login), folder };
  const { page } = session;
  const sbi = observeSbi(session, folder, stop);
  try {
    await openEmailVerification(session);
    await verify(session, stop);
    const observed = { ...session, activity: sbi.activity };
    await preparePayment(observed, authority, stop);
    await openQrForInspection(observed);
    console.log("Do not scan or pay.");
    console.log("Reached qr");
  } catch (error) {
    if (error !== finished) {
      process.exitCode = 1;
      console.error(error.message.split("\n")[0]);
    }
  } finally {
    try {
      await sbi.capture(false);
      while (!close && await ask("Type save to capture the current SBI screen or press Enter to close Chrome.") === "save") {
        await sbi.capture(false);
      }
    } finally {
      // Filing creates these for real applications. Only keep the stripped SBI markup here.
      await Promise.all([
        page.close(),
        rm(join(folder, "application.png"), { force: true }),
        rm(join(folder, "approved.txt"), { force: true }),
      ]);
    }
  }
}

const { values } = parseArgs({ options: {
  live: { type: "boolean" }, mcp: { type: "boolean" }, close: { type: "boolean" },
  "stop-at": { type: "string", default: "qr" },
} });
try {
  if (values.live && stages.includes(values["stop-at"])) await inspectUpi(values);
  else console.log("npm run inspect:upi -- --live [--mcp] [--close] [--stop-at " + stages.join("|") + "]");
} catch (error) {
  process.exitCode = 1;
  console.error(error.message);
} finally {
  input.close();
}
