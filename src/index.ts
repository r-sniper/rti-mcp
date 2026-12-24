#!/usr/bin/env node
import { CLIENT_CAPABILITIES_META_KEY, McpServer, type ClientCapabilities } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { RtiWorkflow } from "./flows/RtiWorkflow.js";
import { method } from "./inputs.js";
import { logCalls, stage } from "./log.js";
import { askMethod, reply } from "./replies.js";
import { instructions, serverInfo, tools } from "./tools.js";

serveStdio(() => {
  const server = new McpServer(serverInfo, { instructions });
  const workflow = new RtiWorkflow();

  // Older MCP clients declare capabilities once during initialization.
  let legacyCapabilities: ClientCapabilities | undefined;
  server.server.use("initialize", async (request, context, next) => {
    const result = await next(request, context);
    legacyCapabilities = request.params?.capabilities as ClientCapabilities;
    return result;
  });

  server.registerTool("search_authority", tools.search_authority, ({ query }) => workflow.searchAuthority(query));

  server.registerTool("login", tools.login, input => workflow.login(input));

  server.registerTool("draft_rti", tools.draft_rti, input => workflow.draft(input));

  server.registerTool("make_payment", tools.make_payment, async (input, { mcpReq }) => {
    const payment = await workflow.pendingPayment(input.draftId);
    stage("checking the payment choice");
    let choice = input.method;
    const answer = mcpReq.inputResponses?.payment;
    if (answer) {
      const selection = z.discriminatedUnion("action", [
        z.object({ action: z.literal("accept"), content: z.object({ method }) }),
        z.object({ action: z.enum(["decline", "cancel"]) }),
      ]).parse(answer);
      if (selection.action !== "accept") return reply("Payment selection cancelled. No payment was started.", { status: "selection_cancelled" });
      choice = selection.content.method;
    }
    if (choice) return payment.open(choice);
    const envelope: { [CLIENT_CAPABILITIES_META_KEY]?: ClientCapabilities } | undefined = mcpReq.envelope;
    const capabilities = envelope?.[CLIENT_CAPABILITIES_META_KEY] ?? legacyCapabilities;
    const elicitation = capabilities?.elicitation;
    // Before MCP introduced form and URL modes, an empty declaration meant form support.
    return askMethod(!!elicitation && (!!elicitation.form || Object.keys(elicitation).length === 0));
  });

  server.registerTool("save_record", tools.save_record, () => workflow.saveRecord());

  logCalls(server);
  return server;
});
