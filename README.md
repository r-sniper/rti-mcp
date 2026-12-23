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

## Diagnose a browser failure

Add `--debug` after the path to `dist/index.js` in your MCP client configuration, or set `RTI_MCP_LOG_LEVEL=debug` for the server. Restart the server after changing the configuration or rebuilding the code.

The server writes daily JSON Lines files under `~/.rti-mcp/logs/`. Search for the log reference from the tool response. A `tool.validation_failed` event records the step that needs correction, even with debug logging off. In PowerShell, replace the example reference with yours.

```powershell
Get-Content "$HOME/.rti-mcp/logs/*.jsonl" |
  ConvertFrom-Json |
  Where-Object { $_.ref -eq "RTI-12345-6" -and $_.event -in "tool.validation_failed", "tool.failed", "browser.action.failed" } |
  Format-List time, event, stage, page, component, field, operation, selector, durationMs, error, message, stack
```

The first failure usually identifies the specific Playwright operation. Enclosing actions such as a dropdown selection can report the same exception. Match `parentId` to `actionId` to follow nested operations. A `browser.action.cancelled` event can mean another wait finished first.

For focus issues, the `browser.session` debug event includes the OS, Chrome version and requested background mode. A `bringToFront` operation records when the server asked Chrome to come forward. Please include the chat client and which window actually came forward at each step in a report.

For CAPTCHA issues, look for `captcha.image.captured` in debug logs. Each successful capture records the PNG size in bytes. The event omits the URL, image contents and answer. Chrome can reload the image between captures without producing a log entry. A `captcha.retry` event means the portal rejected the answer.

Debug logs can contain portal text, selectors and browser error details. Review them before sharing.
