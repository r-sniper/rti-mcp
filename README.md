# RTI Online MCP server

This local server helps Indian citizens draft, file and track one central government RTI request at a time. It uses Chrome on your computer. State authorities are outside its scope.

| Tool | What it does |
| --- | --- |
| `search_authority` | Finds central public authorities and their ministries in the RTI Online directory. |
| `login` | Handles the undertaking and email verification for a filing, or opens a status, history or payment reconciliation lookup. |
| `draft_rti` | Previews a draft before login. After verification it fills and edits the form, then submits the approved review for payment or opens Chrome for BPL evidence. |
| `make_payment` | Offers payment methods and opens the selected option. You authorize the payment yourself. |
| `save_record` | Saves the visible filing or lookup result locally and returns registration numbers, status rows and the folder path. |

The [tool definitions](src/tools.ts) describe the workflow and results. The [input schemas](src/inputs.ts) publish the field dependencies for `login` and `draft_rti` through `tools/list`. If a partial application reaches the server after verification, the workflow returns the missing fields together as `validation_failed` before filling the form.

## Install rti-mcp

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

After you approve CAPTCHA assistance, the server sends the client a cropped image at email entry, on the OTP screen if a CAPTCHA appears, and on the application form. If the client can't answer or the portal rejects the answer, use the image in the RTI Online Chrome window for email entry and the application, or on the private verification page for the OTP step. Enter the emailed OTP only on the private page or RTI Online. You can also choose **Chrome** verification at the start.

RTI Online checks the OTP. Keep the private tab open for the result. If a correction is possible, use the updated form in that tab. A CAPTCHA retry requires a replacement image and answer field. After an expired OTP or terminal rejection, the next `login` with the same email can restart verification only while that rejection is still current. Your approval still applies to the unchanged request. An unrecognized response stops the flow without resubmitting.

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
| `verification.outcome` | The reason and next action reported by `login`. A generic rejection of verification details does not identify which field failed. |

The OTP screen's CAPTCHA answer can arrive minutes before the private form submits both values. Use the timestamps to distinguish receipt from submission. An image shows what the server captured at that moment. The portal can change the image later. Direct entry in the portal's Chrome window bypasses the private form.

Debug logs can contain portal text, selectors and browser error details. Review them before sharing.
