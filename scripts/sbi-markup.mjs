import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { onGateway } from "../dist/utils/activity.js";

// Retain the control hierarchy and labels, without copying the live payment form.
function markup() {
  const labels = new Set([
    "Other Payment Modes", "Bank Charges(₹): 0.0", "UPI", "Click here", "QR", "QR Code", "VPA",
    "Confirm", "Cancel", "Submit", "Amount", "Amount to be Remitted", "10", "Rs 10 /-",
    "SBI Reference number", "Merchant Reference No", "RTI Online Payment", "RTI Online Transaction ID",
    "Transaction Status", "As per NPCI guidelines UPI Collect feature using VPA ID has been disabled. "
      + "All the UPI payments will be processed through QR.",
  ].map(text => text.toLowerCase()));
  const keep = text => labels.has(text.trim().replace(/\s+/g, " ").toLowerCase());
  const copy = document.body.cloneNode(true);
  copy.querySelectorAll("script,style,noscript,template,svg,iframe,object,input[type=hidden]").forEach(el => el.remove());
  for (const el of [copy, ...copy.querySelectorAll("*")]) {
    for (const node of [...el.childNodes]) {
      if (node.nodeType === Node.COMMENT_NODE) node.remove();
      if (node.nodeType === Node.TEXT_NODE && !keep(node.textContent)) node.remove();
    }
    for (const { name, value } of [...el.attributes]) {
      if (/^(?:id|class|name|type|role|for|disabled|checked|hidden|aria-hidden)$/.test(name)) continue;
      if (/^(?:value|title|aria-label|alt)$/.test(name) && keep(value)) continue;
      if (name === "href") el.setAttribute(name, "#");
      else if (name === "src" && value.startsWith("data:image/png;base64,")) el.setAttribute(name, "data:image/png;base64,");
      else {
        if (name === "onclick") el.setAttribute("data-click", value.match(/\w+(?=\()/)?.[0] ?? "");
        el.removeAttribute(name);
      }
    }
  }
  return copy.outerHTML.replaceAll("><", ">\n<");
}

export function observeSbi({ page, activity }, folder, stop) {
  const seen = new Set();
  const stages = new Set();
  async function capture(reportStage = true) {
    if (!onGateway(page)) return;
    const html = await page.evaluate(markup);
    if (seen.has(html)) return;
    seen.add(html);
    const path = join(folder, "sbi-" + seen.size + ".html");
    await writeFile(path, html, { mode: 0o600 });
    console.log("Saved " + path);
    const stage = />\s*Other Payment Modes\s*</i.test(html) ? "gateway"
      : /data-click="submitQRCode"|>\s*VPA\s*<|value="QR"/i.test(html) ? "upi" : undefined;
    if (reportStage && stage && !stages.has(stage)) {
      stages.add(stage);
      await stop(stage);
    }
  }
  return {
    capture,
    activity: {
      get submissions() { return activity.submissions; },
      async ready(...args) {
        await activity.ready(...args);
        await capture();
      },
    },
  };
}
