# Install rti-mcp

Install [Node.js 24 or newer](https://nodejs.org/), [Git](https://git-scm.com/downloads) and [Google Chrome](https://www.google.com/chrome/) on the computer where your agent runs.

## Set up a local copy

```sh
git clone https://github.com/r-sniper/rti-mcp.git
cd rti-mcp
npm ci
npm run build
node -p "require('node:path').resolve('dist/index.js')"
```

Copy the path printed by the last command. Replace `<absolute-path>` below with that path. Keep the folder in place. Your agent starts the server for you.

## Codex

```sh
codex mcp add rti-mcp -- node "<absolute-path>"
```

Alternatively, open **Settings → MCP servers → Add server**. Choose **STDIO**, name it `rti-mcp`, set the command to `node` and add the copied path as the only argument. Save and select **Restart**.

Use `/mcp` in a new session to check the connection.

## Claude Code

```sh
claude mcp add --scope user --transport stdio rti-mcp -- node "<absolute-path>"
claude mcp get rti-mcp
```

## VS Code

Open the Command Palette, run **MCP: Add Server** and select **Command (stdio)**. Enter `node "<absolute-path>"` and use `rti-mcp` as the server ID.

## Other MCP clients

Add a local stdio server named `rti-mcp`. Use `node` as the command and the copied path as its only argument. If your client uses `mcpServers`, add this entry to its configuration. Use forward slashes in Windows paths.

```json
{
  "mcpServers": {
    "rti-mcp": {
      "command": "node",
      "args": ["<absolute-path>"]
    }
  }
}
```

Restart the client.

## Using Chrome during a filing

With chat verification, Chrome starts minimized. You can restore the window at any time. Validation messages and payment errors stay in chat. The server brings Chrome forward for a BPL certificate upload, for bank or card entry, or when you select **Choose in Chrome**. Direct Chrome verification and lookups open in the foreground.

Use English names for authority searches in any chat language. The directory and filing form use the same English names. Request text can retain wording supplied in another language, subject to the portal's validation.

If the Ministry or Public authority dropdown has no exact match or has several matches, the client reports the field, expected name, step and log reference. Correct the authority with `draft_rti` in edit mode. An interrupted initial fill can also be retried in new mode on the same verified form. If submission is uncertain, check history or reconciliation before doing anything else.

After you approve CAPTCHA assistance, the server sends the client a cropped image at email entry, on the OTP screen if a CAPTCHA appears, and on the application form. If the client can't answer or the portal rejects the answer, use the image in the RTI Online Chrome window for email entry and the application, or on the private verification page for the OTP step. Enter the emailed OTP only on the private page or RTI Online. You can also choose **Chrome** verification at the start.

## Inspect the live UPI flow locally

Run `npm run inspect:upi -- --live --mcp --close` from the repo in an interactive terminal. This builds the project, launches the production MCP server over stdio and opens Chrome. The command accepts the [RTI Online undertaking](https://rtionline.gov.in/guidelines.php?request) for the supplied email. Use it only with the applicant's authorization. A full run sends a labelled test request with dummy applicant details for CRIS to RTI Online and opens a real ₹10 SBI session. **Stop at the QR. Do not scan it or authorize payment.** Keep this command out of unattended CI.

Supply the email at the prompt or through `RTI_EMAIL`. Enter each CAPTCHA and the new RTI email OTP at the hidden terminal prompts. An authorized local agent can supply these inputs through the same terminal using the current challenge image and the matching email. The script has no mailbox credentials.

| Option | Behavior |
| --- | --- |
| `--stop-at email`, `otp`, `application`, `payment` or `qr` | Stop at the selected stage. The default is `qr`. Use `--mcp --stop-at application` for the Ministry of Railways review without submitting anything for payment. |
| `--mcp` | Call `search_authority` and `login`, send the OTP to the private loopback form, then use `draft_rti` to review the Ministry of Railways draft and edit it to CRIS. Check that the review ID changes. Ask for choices through `make_payment`, choose UPI QR, decode the user-facing image, check the payee and compare the image with the linked PNG. |
| `--close` | Close Chrome at the end. Otherwise inspect the open page and press Enter to close it. |

Each run opens the gateway at most once. A failed handoff never switches paths. The `--mcp` check ends at the tool response. It does not launch a chat UI. The script sets `RTI_MCP_OUTPUT_DIR` for its server to place the application preview and approved text in a temporary folder and removes that folder on exit. Ordinary filings use `~/Downloads/rti-mcp` by default.

For SBI markup inspection, omit `--mcp`. This direct browser mode checks the arrow's click target, also supports `--stop-at gateway` and `--stop-at upi`, and saves stripped HTML under `tmp/upi-*/` with scripts, hidden fields, transaction references and QR images removed. Type `save` at the final prompt to capture a changed SBI screen. Run folders are ignored by Git. Keep them private, especially if a run is interrupted before the temporary challenge and application preview are removed.

## Diagnose a browser failure

Add `--debug` after the path to `dist/index.js` in your MCP client configuration, or set `RTI_MCP_LOG_LEVEL=debug` for the server. Restart the server after changing the configuration or rebuilding the code.

**Debug mode saves sensitive data locally.** It records CAPTCHA answers and RTI email OTPs in plaintext in the daily log and saves the CAPTCHA images in `~/.rti-mcp/logs/captchas/`. The images and values remain on disk after the verification link expires. Enable debug mode only while troubleshooting. Remove the flag or environment setting and restart the server afterward. Keep the logs and images private, redact them before sharing and delete them when finished.

The server writes daily JSON Lines files under `~/.rti-mcp/logs/`. Search for the log reference from the tool response. A `tool.validation_failed` event records the step that needs correction, even with debug logging off. In PowerShell, replace the example reference with yours.

```powershell
Get-Content "$HOME/.rti-mcp/logs/*.jsonl" |
  ConvertFrom-Json |
  Where-Object { $_.ref -eq "RTI-12345-6" -and $_.event -in "tool.validation_failed", "tool.failed", "browser.action.failed" } |
  Format-List time, event, stage, page, component, field, operation, selector, durationMs, error, message, stack
```

The first failure usually identifies the specific Playwright operation. Enclosing actions such as a dropdown selection can report the same exception. Match `parentId` to `actionId` to follow nested operations. A `browser.action.cancelled` event can mean another wait finished first.

For focus issues, the `browser.session` debug event includes the OS, Chrome version and requested background mode. A `bringToFront` operation records when the server asked Chrome to come forward. Please include the chat client and which window actually came forward at each step in a report.

### Trace a CAPTCHA or email verification

Use `ref` to follow one tool call and `challengeId` to follow a challenge across calls. On the application screen the same ID is called `approvedDraftId` in the tool input. The three steps are `email`, `otp` and `application`.

| Debug event | What to check |
| --- | --- |
| `captcha.image.captured` | Open `imagePath` to see the exact PNG captured for this challenge. A retry gets a new ID and file. |
| `tool.started` | Check which tool the client called and whether it supplied an `answer` with the matching ID. |
| `captcha.fallback` | The server requested manual help. |
| `verification.otp.received` | The private form received the RTI email OTP. |
| `captcha.submitting` | Compare the answer used for this attempt with the image. The source is `client` for MCP input, including answers relayed from chat, or `private_form` for direct entry. |
| `captcha.result` | Check the outcome alongside `form.validation_message`, `captcha.retry` or `verification.succeeded`. |
| `verification.outcome` | The verification problem and available recovery. “Invalid Details” does not identify which field failed. |

The OTP screen's CAPTCHA answer can arrive minutes before the private form submits both values. Use the timestamps to distinguish receipt from submission. An image shows what the server captured at that moment. The portal can change the image later. Direct entry in the portal's Chrome window bypasses the private form.

Debug logs can contain portal text, selectors and browser error details. Review them before sharing.
