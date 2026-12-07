/**
 * Conector online do Rubrica (MCP remoto), parte que roda no runtime padrão do Convex.
 *
 * O componente `@convex-dev/mcp` cuida do OAuth (registro do app, autorização, tokens,
 * conexões e desconexão). O endpoint `/mcp` é daqui: autentica a conexão pelo
 * componente e repassa ferramentas, recursos e prompts para a action Node
 * (`rubrica/mcpNode:rpc`), que roda o mesmo motor do MCP local. Assim a lista de
 * ferramentas sai com o JSON Schema completo e só com o que o papel do usuário permite.
 *
 * No projeto (gerado pelo CLI):
 *
 * ```ts
 * // convex/http.ts
 * import { registerMcpRoutes } from "@rubrica/mcp/convex";
 * import { rubrica } from "./rubrica.config";
 * const http = rubrica.http;
 * registerMcpRoutes(http);
 * export default http;
 *
 * // convex/rubrica/mcp.ts
 * import { rubricaMcpApi } from "@rubrica/mcp/convex";
 * export const { getAuthRequest, authorize, listConnections, revokeConnection } = rubricaMcpApi();
 * ```
 */
import { LEGACY_PROTOCOL_VERSIONS, McpServer, MODERN_PROTOCOL_VERSIONS, PROTOCOL_VERSIONS, type McpUser } from "@convex-dev/mcp";
import type { ComponentApi } from "@convex-dev/mcp/_generated/component.js";
import {
  componentsGeneric,
  httpActionGeneric,
  makeFunctionReference,
  type GenericActionCtx,
  type GenericDataModel,
  type HttpRouter,
  type RouteSpec,
} from "convex/server";
import { REMOTE_INSTRUCTIONS } from "../instructions";
import { AI_CONNECTOR_PLUGIN, CONSENT_PATH, MCP_PATH, SCOPES } from "./shared";

export { AI_CONNECTOR_PLUGIN, CONSENT_PATH, MCP_PATH, READ_SCOPE, SCOPES, WRITE_SCOPE } from "./shared";

type Ctx = GenericActionCtx<GenericDataModel>;
type Json = Record<string, unknown>;

const META = "io.modelcontextprotocol/";
const HEADER_MISMATCH = -32020;
const UNSUPPORTED_PROTOCOL_VERSION = -32022;
const LIST_TTL_MS = 5 * 60_000;
/** Métodos respondidos pela action Node (o resto é do protocolo). */
const RPC_METHODS = new Set(["tools/list", "tools/call", "resources/list", "resources/read", "prompts/list", "prompts/get"]);
const NAMED_METHODS = ["tools/call", "resources/read", "prompts/get"];

const RPC = makeFunctionReference<"action", { userId: string; connectionId: string; scopes: string[]; clientId?: string; method: string; params?: string }, string>("rubrica/mcpNode:rpc");
const ME = makeFunctionReference<"query", Record<string, never>, { userId: string; role: string | null; suspended?: boolean; mustChangePassword?: boolean } | null>("rubrica/users:me");
const PLUGINS = makeFunctionReference<"query", Record<string, never>, { id: string; enabled: boolean }[]>("rubrica/settings:plugins");

export const SERVER_INFO = { name: "rubrica", title: "Rubrica", version: "2" };
const CAPABILITIES = { tools: { listChanged: false }, resources: {}, prompts: {} };

/** Página de autorização: `MCP_CONSENT_URL` ou `<SITE_URL>/admin/conectar`. */
export function consentUrl(env: Record<string, string | undefined> = process.env): string {
  if (env.MCP_CONSENT_URL) return env.MCP_CONSENT_URL;
  return env.SITE_URL ? `${env.SITE_URL.replace(/\/+$/, "")}${CONSENT_PATH}` : "";
}

let server: McpServer | null = null;

/** O servidor do componente (só OAuth e conexões; as ferramentas vêm da action Node). */
export function rubricaMcpServer(): McpServer {
  server ??= new McpServer(componentsGeneric().mcp as unknown as ComponentApi, {
    ...SERVER_INFO,
    instructions: REMOTE_INSTRUCTIONS,
    consentUrl: consentUrl(),
    deviceFlow: false,
    scopes: SCOPES,
    tools: {},
    warnings: false,
  });
  return server;
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
const rpcResult = (id: unknown, result: unknown) => ({ jsonrpc: "2.0", id, result });
const rpcError = (id: unknown, code: number, message: string, data?: unknown) => ({ jsonrpc: "2.0", id, error: { code, message, ...(data === undefined ? {} : { data }) } });
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

function unauthorized(hasToken: boolean): Response {
  const site = rubricaMcpServer().siteUrl;
  const params = [`resource_metadata="${site}/.well-known/oauth-protected-resource${MCP_PATH}"`];
  if (hasToken) params.push('error="invalid_token"');
  params.push(`scope="${Object.keys(SCOPES).join(" ")}"`);
  return json({ error: hasToken ? "invalid_token" : "unauthorized" }, 401, { "WWW-Authenticate": `Bearer ${params.join(", ")}` });
}

/** Decodifica o `=?base64?…?=` dos cabeçalhos com texto fora do ASCII. */
function decodeHeaderValue(value: string | null): string | null {
  if (value === null) return null;
  const match = /^=\?base64\?(.*)\?=$/.exec(value);
  if (!match) return value;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(match[1]!), (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

/** Repassa a mensagem para a action Node. `{ result }` ou `{ error: { code, message } }`. */
async function callNode(ctx: Ctx, user: McpUser, method: string, params: Json): Promise<{ result?: unknown; error?: { code: number; message: string } }> {
  const out = await ctx.runAction(RPC, {
    userId: user.userId,
    connectionId: user.connectionId,
    scopes: user.scopes,
    ...(user.clientId ? { clientId: user.clientId } : {}),
    method,
    params: JSON.stringify(params),
  });
  return JSON.parse(out) as { result?: unknown; error?: { code: number; message: string } };
}

/** Protocolo com `initialize` (MCP 2025-03-26 a 2025-11-25). */
async function handleLegacyMessage(ctx: Ctx, user: McpUser, message: unknown): Promise<Json | undefined> {
  if (!isObject(message) || message.jsonrpc !== "2.0") return rpcError(null, -32600, "Invalid Request");
  const { id, method } = message;
  if (typeof method !== "string" || id === undefined) return undefined; // resposta ou notificação
  if (typeof id !== "string" && typeof id !== "number") return rpcError(null, -32600, "Invalid Request");
  const params = isObject(message.params) ? message.params : {};
  if (method === "initialize") {
    const requested = params.protocolVersion;
    const protocolVersion = typeof requested === "string" && LEGACY_PROTOCOL_VERSIONS.includes(requested) ? requested : LEGACY_PROTOCOL_VERSIONS[0];
    return rpcResult(id, { protocolVersion, capabilities: CAPABILITIES, serverInfo: SERVER_INFO, instructions: REMOTE_INSTRUCTIONS });
  }
  if (method === "ping") return rpcResult(id, {});
  if (!RPC_METHODS.has(method)) return rpcError(id, -32601, `Method not found: ${method}`);
  const out = await callNode(ctx, user, method, params);
  return out.error ? rpcError(id, out.error.code, out.error.message) : rpcResult(id, out.result);
}

async function handleLegacy(ctx: Ctx, user: McpUser, body: unknown, headerVersion: string | null): Promise<Response> {
  const batch = Array.isArray(body);
  if (batch && headerVersion && headerVersion !== "2025-03-26") return json(rpcError(null, -32600, "JSON-RPC batching is not supported"), 400);
  const messages = batch ? body : [body];
  if (messages.length === 0) return json(rpcError(null, -32600, "Invalid Request"), 400);
  const responses: Json[] = [];
  for (const message of messages) {
    const reply = await handleLegacyMessage(ctx, user, message);
    if (reply) responses.push(reply);
  }
  if (responses.length === 0) return new Response(null, { status: 202 });
  return json(batch ? responses : responses[0], 200);
}

/** MCP 2026-07-28: uma requisição sem estado por POST, com versão e capacidades em `_meta`. */
async function handleModern(ctx: Ctx, user: McpUser, request: Request, body: unknown): Promise<Response> {
  if (!isObject(body) || body.jsonrpc !== "2.0" || typeof body.method !== "string") return json(rpcError(null, -32600, "Invalid Request"), 400);
  const { id, method } = body as { id: unknown; method: string };
  if (id === undefined) return new Response(null, { status: 202 });
  if (typeof id !== "string" && typeof id !== "number") return json(rpcError(null, -32600, "Invalid Request"), 400);
  const params = isObject(body.params) ? body.params : {};
  const meta = isObject(params._meta) ? params._meta : {};
  const version = meta[`${META}protocolVersion`];
  if (typeof version !== "string" || !isObject(meta[`${META}clientCapabilities`])) {
    return json(rpcError(id, -32602, `Missing _meta["${META}protocolVersion"] or _meta["${META}clientCapabilities"]`), 400);
  }
  if (!MODERN_PROTOCOL_VERSIONS.includes(version)) return json(rpcError(id, UNSUPPORTED_PROTOCOL_VERSION, "Unsupported protocol version", { supported: PROTOCOL_VERSIONS, requested: version }), 400);
  const mismatch = (message: string) => json(rpcError(id, HEADER_MISMATCH, `Header mismatch: ${message}`), 400);
  const headerVersion = request.headers.get("MCP-Protocol-Version");
  if (headerVersion !== version) return mismatch(`MCP-Protocol-Version is ${headerVersion ?? "missing"}, body says ${version}`);
  const headerMethod = request.headers.get("Mcp-Method");
  if (headerMethod !== method) return mismatch(`Mcp-Method is ${headerMethod ?? "missing"}, body says ${method}`);
  if (NAMED_METHODS.includes(method)) {
    const bodyName = method === "resources/read" ? params.uri : params.name;
    const headerName = decodeHeaderValue(request.headers.get("Mcp-Name"));
    if (headerName === null || headerName !== bodyName) return mismatch("Mcp-Name does not match the request body");
  }
  const result = (value: Json) => json(rpcResult(id, { resultType: "complete", ...value, _meta: { [`${META}serverInfo`]: SERVER_INFO } }), 200);
  if (method === "server/discover") {
    return result({ supportedVersions: PROTOCOL_VERSIONS, capabilities: CAPABILITIES, instructions: REMOTE_INSTRUCTIONS, ttlMs: LIST_TTL_MS, cacheScope: "public" });
  }
  if (!RPC_METHODS.has(method)) return json(rpcError(id, -32601, `Method not found: ${method}`), 404);
  const { _meta: _ignored, ...rest } = params;
  const out = await callNode(ctx, user, method, rest);
  if (out.error) return json(rpcError(id, out.error.code, out.error.message), 200);
  const value = isObject(out.result) ? out.result : {};
  // A lista depende do papel e dos escopos de quem conectou.
  return result(method.endsWith("/list") ? { ...value, ttlMs: LIST_TTL_MS, cacheScope: "private" } : value);
}

/** POST /mcp. */
export async function handleMcpRequest(ctx: Ctx, request: Request): Promise<Response> {
  if (request.headers.get("Origin")) return json(rpcError(null, -32000, "Origin not allowed"), 403);
  const user = await rubricaMcpServer().authenticate(ctx, request);
  if (!user) return unauthorized(request.headers.has("Authorization"));
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json(rpcError(null, -32700, "Parse error"), 400);
  }
  const headerVersion = request.headers.get("MCP-Protocol-Version");
  const metaVersion = isObject(body) && isObject(body.params) && isObject(body.params._meta) ? body.params._meta[`${META}protocolVersion`] : undefined;
  if (metaVersion !== undefined || (headerVersion && MODERN_PROTOCOL_VERSIONS.includes(headerVersion))) return handleModern(ctx, user, request, body);
  if (headerVersion && !PROTOCOL_VERSIONS.includes(headerVersion)) {
    return json(rpcError(null, UNSUPPORTED_PROTOCOL_VERSION, "Unsupported protocol version", { supported: PROTOCOL_VERSIONS, requested: headerVersion }), 400);
  }
  return handleLegacy(ctx, user, body, headerVersion);
}

/**
 * Rotas do conector no roteador HTTP do projeto: as do OAuth (do componente) e o
 * endpoint `/mcp` (daqui). O roteador não pode ter `httpPrefix`.
 */
export function registerMcpRoutes(http: HttpRouter): void {
  const mcp = rubricaMcpServer();
  // O componente registra também o /mcp; esse fica com o daqui.
  const oauthOnly = { route: (spec: RouteSpec) => ("path" in spec && spec.path === MCP_PATH ? undefined : http.route(spec)) } as unknown as HttpRouter;
  mcp.registerRoutes(oauthOnly);
  http.route({ path: MCP_PATH, method: "POST", handler: httpActionGeneric(handleMcpRequest) });
  http.route({
    path: MCP_PATH,
    method: "GET",
    handler: httpActionGeneric(async (_ctx, request) => {
      if ((request.headers.get("Accept") ?? "").includes("text/event-stream")) return new Response(null, { status: 405, headers: { Allow: "POST" } });
      return new Response(mcp.guide(), { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=300" } });
    }),
  });
  http.route({ path: MCP_PATH, method: "DELETE", handler: httpActionGeneric(async () => new Response(null, { status: 405, headers: { Allow: "POST" } })) });
  http.route({ path: MCP_PATH, method: "OPTIONS", handler: httpActionGeneric(async () => new Response(null, { status: 204 })) });
}

type AnyCtx = { runQuery: Ctx["runQuery"] };

/** Usuário do painel com papel ativo (sem suspensão nem troca de senha pendente). */
async function activeUserId(ctx: AnyCtx): Promise<string | null> {
  const me = await ctx.runQuery(ME, {});
  return me && me.role && !me.suspended && !me.mustChangePassword ? me.userId : null;
}

async function connectorEnabled(ctx: AnyCtx): Promise<boolean> {
  const plugins = await ctx.runQuery(PLUGINS, {});
  return plugins.some((p) => p.id === AI_CONNECTOR_PLUGIN && p.enabled);
}

/**
 * Funções da página de autorização e da lista de conexões, para `convex/rubrica/mcp.ts`.
 * Autorizar exige o plugin ligado; ver e desconectar, não (para cortar o acesso
 * mesmo depois de desligar o plugin).
 */
export function rubricaMcpApi() {
  const mcp = rubricaMcpServer();
  const base = mcp.api({ getUserId: (ctx) => activeUserId(ctx as unknown as AnyCtx) });
  const gated = mcp.api({
    getUserId: async (ctx) => {
      const userId = await activeUserId(ctx as unknown as AnyCtx);
      return userId && (await connectorEnabled(ctx as unknown as AnyCtx)) ? userId : null;
    },
  });
  return {
    getAuthRequest: base.getAuthRequest,
    authorize: gated.authorize,
    listConnections: base.listConnections,
    revokeConnection: base.revokeConnection,
  };
}
