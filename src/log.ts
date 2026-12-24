import { AsyncLocalStorage } from "node:async_hooks";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";

const directory = join(homedir(), ".rti-mcp", "logs");
export const debugEnabled = process.env.RTI_MCP_LOG_LEVEL === "debug" || process.argv.includes("--debug");
type Fields = Record<string, string | number | boolean | undefined | { field: string; message: string }[]>;
const calls = new AsyncLocalStorage<{ ref: string; tool: string; stage: string }>();

// Verification values and portal text belong only in explicit local debug events.
function write(level: "info" | "debug", event: string, fields?: Fields) {
  const time = new Date().toISOString();
  const entry = { time, level, pid: process.pid, ...calls.getStore(), event, ...fields };
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    appendFileSync(join(directory, time.slice(0, 10) + ".jsonl"), JSON.stringify(entry) + "\n", { mode: 0o600 });
  } catch {
    // Logging must never interrupt a filing or write to the MCP stdout stream.
    console.error("rti-mcp could not write its local log.");
  }
}

export function info(event: string, fields?: Fields) {
  write("info", event, fields);
}

export function debug(event: string, fields?: Fields) {
  if (debugEnabled) write("debug", event, fields);
}

export function debugCaptchaImage(step: "email" | "otp" | "application", challengeId: string, image: Buffer) {
  if (!debugEnabled) return;
  const folder = join(directory, "captchas");
  const imagePath = join(folder, step + "-" + challengeId + ".png");
  try {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    writeFileSync(imagePath, image, { mode: 0o600 });
    debug("captcha.image.captured", { step, challengeId, imagePath, sizeBytes: image.length });
  } catch (error) {
    debug("captcha.image.save_failed", { step, challengeId, imagePath, ...errorDetails(error) });
  }
}

// Playwright call logs can echo typed values and the markup of matched inputs.
function diagnosticText(text: string) {
  return stripVTControlCharacters(text)
    .replace(/(\b(?:fill|type|pressSequentially)\s*\(\s*)"(?:\\.|[^"\\])*"/gis, '$1"[redacted]"')
    .replace(/(\bvalue=)(["']).*?\2/gi, '$1"[redacted]"');
}

export function errorDetails(error: unknown) {
  if (!(error instanceof Error)) return { message: diagnosticText(String(error)) };
  return {
    error: error.name,
    message: diagnosticText(error.message),
    stack: error.stack && diagnosticText(error.stack.replace(error.message, "").trim()),
  };
}

// Playwright's network listeners inherit the context that launched Chrome, even during later calls.
export function network(event: string, fields: Fields) {
  if (debugEnabled) calls.exit(() => write("debug", event, fields));
}

export function stage(name: string) {
  const call = calls.getStore();
  if (call) call.stage = name;
  debug("stage.started", { stage: name });
}

// A completed operation must not label the next failure. On rejection, keep the
// failing step until the flow or the MCP SDK turns the exception into a reply.
export async function step<T>(name: string, run: () => Promise<T>) {
  const call = calls.getStore();
  if (!call) return run();
  const parent = call.stage;
  stage(name);
  const result = await run();
  call.stage = parent;
  return result;
}

export function logCalls(server: McpServer) {
  info("server.started", { debug: debugEnabled });
  const tools = new Set(["search_authority", "login", "draft_rti", "make_payment", "save_record"]);
  let sequence = 0;
  server.server.use("tools/call", (request, context, next) => {
    const name = request.params?.name;
    const tool = typeof name === "string" && tools.has(name) ? name : "unknown";
    const call = { ref: `RTI-${process.pid}-${++sequence}`, tool, stage: "checking tool inputs" };
    return calls.run(call, async () => {
      const start = Date.now();
      const args = request.params?.arguments as { challengeId?: string; approvedDraftId?: string; answer?: string } | undefined;
      debug("tool.started", tool === "login" || tool === "draft_rti" ? {
        challengeId: args?.challengeId,
        approvedDraftId: args?.approvedDraftId,
        answer: args?.answer,
      } : undefined);
      let event = "tool.failed";
      try {
        const result = await next(request, context) as CallToolResult;
        const data = result.structuredContent as { status: string } | undefined;
        if (result.isError) {
          const first = result.content[0];
          if (first?.type === "text" && /^(?:page|locator|browserType|browserContext|frame)\.|^The operation was aborted due to timeout/.test(first.text)) {
            const timeout = /timeout/i.test(first.text);
            if (debugEnabled) debug("browser.error", errorDetails(first.text));
            info("browser.failed", { timeout });
            first.text = timeout
              ? "The expected portal response or control did not appear in time. Check the existing window before retrying."
              : "The browser could not complete this step. Check the existing window before retrying.";
          }
        } else if (data?.status === "validation_failed") {
          event = "tool.validation_failed";
          result.structuredContent = { ...data, stage: call.stage, logReference: call.ref };
        } else {
          event = "tool.returned";
          return result;
        }
        result.content.push({ type: "text", text: `Stopped while ${call.stage}. Log reference ${call.ref}.` });
        return result;
      } finally {
        info(event, { durationMs: Date.now() - start });
      }
    });
  });
}
