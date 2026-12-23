import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { CaptchaChallenge } from "./components/Captcha.js";
import { debug, info } from "./log.js";
import type { Session } from "./session.js";
import { ActionError } from "./utils/errors.js";

const layout = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>RTI email verification</title>
<style>
  body{font:16px/1.5 system-ui,sans-serif;background:#f3f6fa;color:#17273f;margin:0;padding:8vh 1rem}
  main{max-width:25rem;margin:auto;background:white;border:1px solid #dce3ec;padding:2rem;border-radius:1rem}
  small{color:#49617c}h1{font-size:1.4rem;margin:.5rem 0}
  input,button{display:block;box-sizing:border-box;width:100%;padding:.8rem;font:inherit;border-radius:.5rem;margin:.6rem 0 1rem}
  input{border:1px solid #8191a6}button{background:#10487f;color:white;border:0;cursor:pointer}
  img{display:block;max-width:100%;margin:.5rem 0}
</style><main><small>rti-mcp · Local verification</small>`;

function prompt(image?: Buffer, notice?: string) {
  const challenge = image ? `
  <label for="captcha">Security code</label>
  <img src="data:image/png;base64,${image.toString("base64")}" alt="RTI Online security challenge">
  <input id="captcha" name="captcha" autocomplete="off" spellcheck="false" pattern=".*\\S.*" required>` : "";
  return `<h1>Verify your RTI request</h1>
<p>${notice ?? "This form sends your answers directly to your open RTI Online session. Keep this tab open until you see the result."}</p>
<form method="post" autocomplete="off">
  <label for="code">RTI Online email OTP</label>
  <input type="password" id="code" name="code" autocomplete="one-time-code" inputmode="numeric" maxlength="12" pattern=".*\\S.*" required autofocus>
  ${challenge}
  <button>Verify email</button>
</form><small>Never enter a bank or payment code here.</small></main>`;
}

export type OtpChallenge = CaptchaChallenge & { answer?: string };

// The OTP goes from the user's browser to Playwright, outside the MCP conversation.
export async function privateOtpLink({ page, verification, activity }: Session, challenge?: OtpChallenge) {
  let path = "/" + randomUUID();
  let verificationUrl = page.url();
  const { otp } = verification;
  let notice: string | undefined;
  let update = new AbortController();
  let expired = false;
  function retry(res: ServerResponse, reason: "rejected" | "incomplete") {
    if (expired) return res.end(fail("link_expired", "The private link expired. Finish verification in the existing RTI Online window."));
    notice = reason === "incomplete"
      ? "Complete the required fields in the private tab. Nothing was submitted."
      : "RTI Online rejected the security code. Re-enter your email OTP and answer the current image.";
    notice += " No new OTP was requested.";
    info(reason === "incomplete" ? "verification.incomplete" : "captcha.retry", { step: "otp", reason });
    update.abort({ retry: true, message: notice });
    // A 204 keeps the private form and its unsent answers in the user's browser.
    if (reason === "incomplete") return res.writeHead(204).end();
    verificationUrl = page.url();
    // Retire the rejected POST address so a refresh cannot resubmit the old answers.
    path = "/" + randomUUID();
    res.writeHead(303, { Location: path }).end();
  }
  function fail(reason: string, message: string) {
    close();
    info("verification.failed", { reason });
    if (update.signal.aborted) update = new AbortController();
    update.abort({ reason, message });
    return layout + "<h1>Verification incomplete</h1><p>" + message + "</p></main>";
  }
  const server = createServer();
  let submitting = false;
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const host = "127.0.0.1:" + (server.address() as AddressInfo).port;
  const origin = "http://" + host;
  const timer = setTimeout(() => {
    expired = true;
    if (!submitting) fail("link_expired", "The private verification link expired before submission. The OTP status is unknown.");
  }, 5 * 60_000);
  function onLoad() {
    if (!submitting) close();
  }
  function close() {
    if (!server.listening) return;
    clearTimeout(timer);
    page.off("close", close);
    page.off("load", onLoad);
    server.close();
  }
  page.once("close", close);
  page.on("load", onLoad);
  info("verification.link.ready", { hasCaptcha: !!challenge });

  server.on("request", async (req, res) => {
    res.setHeader("Connection", "close");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Content-Security-Policy", "default-src 'none'; img-src data:; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    // Chat clients may append tracking parameters to the private link.
    const requestPath = req.url?.split("?", 1)[0];
    if (req.headers.host !== host || requestPath !== path || !server.listening) return res.writeHead(404).end();
    if (req.method === "GET") {
      debug("verification.link.opened");
      return res.end(layout + prompt(challenge?.answer ? undefined : challenge?.image, notice));
    }
    if (req.method !== "POST" || req.headers.origin !== origin) return res.writeHead(403).end();

    if (submitting) return res.writeHead(409).end();
    info("verification.link.submitted");
    submitting = true;
    const { submissions } = activity;
    try {
      let body = "";
      for await (const data of req) {
        body += data;
        if (body.length > 128) return res.writeHead(413).end(fail("input_size", "The verification input was too long."));
      }
      const fields = new URLSearchParams(body);
      if (expired || !server.listening) return res.end(fail("link_closed", "The verification link has closed. Nothing was sent."));
      const code = fields.get("code")?.trim();
      const answer = challenge?.answer ?? fields.get("captcha")?.trim();
      const challengeId = challenge?.id;
      debug("verification.otp.received", { challengeId, otp: code });
      if (!await verification.isCurrentOtp(verificationUrl)) {
        return res.end(fail("page_changed", "The RTI verification page changed. Nothing was sent."));
      }
      if (!code || (challenge && !answer)) return retry(res, "incomplete");
      if (challenge) debug("captcha.submitting", {
        step: "otp", challengeId, source: challenge.answer ? "client" : "private_form", answer,
      });
      const outcome = await verification.verifyOtp(code, challenge ? answer : undefined);
      if (challenge) debug("captcha.result", { step: "otp", challengeId, outcome });
      if (outcome === "needsInput" && activity.submissions === submissions && await verification.isCurrentOtp(verificationUrl)) {
        return retry(res, "incomplete");
      }
      if (outcome === "verified") {
        close();
        info("verification.succeeded");
        return res.end(layout + "<h1>Email verified</h1><p>The application form is open. You can close this tab and return to chat.</p></main>");
      }
      if (outcome === "unexpected") {
        return res.end(fail("unexpected_page", "The verification screen changed, but the RTI application form did not appear. Verification could not be confirmed."));
      }
      if (challenge && outcome === "rejected") {
        challenge = await otp.challenge();
        if (challenge) debug("captcha.fallback", { step: "otp", challengeId: challenge.id });
        return retry(res, "rejected");
      }
      if (activity.submissions === submissions) return res.end(fail("submission_blocked", "The OTP form did not send a verification request. Check the required fields in RTI Online."));
      res.end(fail("verification_incomplete", "RTI Online did not open the application after verification. Check the OTP and security code in the existing window."));
    } catch (error) {
      if (error instanceof ActionError) return res.end(fail("verification_incomplete", error.message));
      // Playwright action errors can contain the typed value.
      debug("verification.browser_error", { submitted: activity.submissions !== submissions });
      res.end(fail("browser_error", "The browser could not confirm verification. Check the existing RTI Online window before retrying."));
    } finally {
      submitting = false;
    }
  });
  return {
    url: origin + path, close,
    get active() { return server.listening || submitting; },
    get signal() { return update.signal; },
    takeRetry() {
      if (!update.signal.reason?.retry) return;
      update = new AbortController();
      return notice;
    },
  };
}
