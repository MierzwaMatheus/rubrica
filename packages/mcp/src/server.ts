import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  type CallToolResult,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { INSTRUCTIONS } from "./guide";
import { getPrompt, listPrompts, listResources, readResource } from "./rpc";
import type { Runtime } from "./runtime";

import pkg from "../package.json" with { type: "json" };

export const SERVER_INFO = { name: "rubrica", title: "Rubrica", version: pkg.version };

export function createServer(runtime: Runtime): Server {
  const server = new Server(SERVER_INFO, {
    capabilities: { tools: { listChanged: true }, resources: {}, prompts: {} },
    instructions: INSTRUCTIONS,
  });

  runtime.onToolsChanged = () => {
    void server.sendToolListChanged().catch(() => {});
  };

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: await runtime.listTools() }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => (await runtime.callTool(req.params.name, (req.params.arguments ?? {}) as Record<string, unknown>)) as CallToolResult);

  server.setRequestHandler(ListResourcesRequestSchema, async () => listResources(runtime));
  server.setRequestHandler(ReadResourceRequestSchema, async (req) => readResource(runtime, req.params.uri));
  server.setRequestHandler(ListPromptsRequestSchema, async () => listPrompts());
  server.setRequestHandler(GetPromptRequestSchema, async (req) => getPrompt(req.params.name, (req.params.arguments ?? {}) as Record<string, string>));

  return server;
}

export async function serveStdio(runtime: Runtime): Promise<void> {
  const server = createServer(runtime);
  await server.connect(new StdioServerTransport());
  // Aquece o estado sem travar o handshake (a lista de ferramentas espera por ele).
  void runtime.refresh().catch(() => {});
}
