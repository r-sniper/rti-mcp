import { randomUUID } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/server";
import type { Page } from "playwright-core";

// Some local clients render files in chat, others display the MCP image directly.
export async function chatImage(page: Page, bytes: Buffer, label: string, instruction: string): Promise<CallToolResult> {
  const path = join(tmpdir(), "rti-" + randomUUID() + ".png");
  await writeFile(path, bytes, { mode: 0o600 });
  const timer = setTimeout(clean, 5 * 60_000);
  timer.unref();
  function clean() {
    clearTimeout(timer);
    page.off("load", clean);
    page.off("close", clean);
    return rm(path, { force: true });
  }
  page.once("load", clean);
  page.once("close", clean);
  return {
    content: [
      { type: "image", mimeType: "image/png", data: bytes.toString("base64"), annotations: { audience: ["user"] } },
      { type: "text", text: "Show this image once: ![" + label + "](" + path.replaceAll("\\", "/") + ")\n" + instruction },
    ],
  };
}
