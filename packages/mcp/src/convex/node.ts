/**
 * Conector online, parte que roda numa action Node do Convex (`"use node"`): monta o
 * mesmo `Runtime` do MCP local e responde às mensagens do MCP.
 *
 * As ferramentas chamam as funções públicas do próprio deployment, pela API HTTP, com
 * um token de 5 minutos do usuário que autorizou o app (assinado com a chave do Convex
 * Auth do site). Assim papel, plugins, suspensão e auditoria valem como no painel. O
 * token nunca sai do Convex. A validação dos argumentos usa o Ajv, que gera código e
 * por isso não roda no runtime padrão do Convex.
 *
 * No projeto (gerado pelo CLI, `convex/rubrica/mcpNode.ts`):
 *
 * ```ts
 * "use node";
 * import { createRpcAction } from "@rubrica/mcp/convex/node";
 * import theme from "../rubrica.theme.json";
 * export const rpc = createRpcAction({ theme });
 * ```
 */
import { createPrivateKey, createSign } from "node:crypto";
import { internalActionGeneric, makeFunctionReference, type GenericActionCtx, type GenericDataModel } from "convex/server";
import { v } from "convex/values";
import { convexCall, RubricaError, type Args, type RubricaClient } from "../client";
import { RpcError, handleRpc } from "../rpc";
import { Runtime, type SessionPort } from "../runtime";
import { pluginEnabled } from "../state";
import { CORE_THEME, type ThemeInfo } from "../theme";
import { AI_CONNECTOR_PLUGIN, WRITE_SCOPE } from "./shared";

/** Validade do token que as ferramentas usam para falar com o backend. */
export const USER_TOKEN_TTL_SECONDS = 5 * 60;

const base64url = (value: string | Buffer) => Buffer.from(value).toString("base64url");

/**
 * Token do Convex Auth para o usuário da conexão, no mesmo formato que o login do
 * painel emite (`sub = <userId>|<sessão>`, emissor = o `.convex.site`, público
 * "convex"), com `via: "mcp"` para a auditoria saber que veio do conector.
 */
/**
 * O Convex Auth grava o `JWT_PRIVATE_KEY` com espaços no lugar das quebras de linha
 * (o `jose` dele aceita; o `node:crypto` não). Remonta o PEM com o corpo em linhas.
 */
export function normalizePem(key: string): string {
  const match = key.trim().match(/^(-----BEGIN [A-Z ]+-----)\s*([\s\S]+?)\s*(-----END [A-Z ]+-----)$/);
  if (!match) return key;
  const body = (match[2] ?? "").replace(/\s+/g, "").match(/.{1,64}/g)?.join("\n") ?? "";
  return `${match[1]}\n${body}\n${match[3]}\n`;
}

export function mintUserToken(opts: { userId: string; connectionId: string; privateKey: string; issuer: string; now?: number; ttlSeconds?: number; role?: string }): string {
  const iat = Math.floor((opts.now ?? Date.now()) / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const payload = {
    sub: `${opts.userId}|mcp-${opts.connectionId}`,
    iss: opts.issuer,
    aud: "convex",
    iat,
    exp: iat + (opts.ttlSeconds ?? USER_TOKEN_TTL_SECONDS),
    via: "mcp",
    // Modo gatekey: o papel que o conector acabou de conferir no GateKey (o núcleo só aceita
    // este papel para conta do GateKey ligada).
    ...(opts.role ? { role: opts.role } : {}),
  };
  const unsigned = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payload))}`;
  const signature = createSign("RSA-SHA256").update(unsigned).end().sign(createPrivateKey(normalizePem(opts.privateKey)));
  return `${unsigned}.${base64url(signature)}`;
}

/** Cliente da API HTTP do Convex com um token fixo (o do usuário da conexão). */
export class TokenClient implements RubricaClient {
  constructor(
    private readonly convexUrl: string,
    private readonly token: string,
  ) {}

  private call(type: "query" | "mutation" | "action", path: string, args: Args = {}) {
    return convexCall(fetch, this.convexUrl, type, path, args, this.token);
  }
  query<T>(path: string, args?: Args) {
    return this.call("query", path, args) as Promise<T>;
  }
  mutation<T>(path: string, args?: Args) {
    return this.call("mutation", path, args) as Promise<T>;
  }
  action<T>(path: string, args?: Args) {
    return this.call("action", path, args) as Promise<T>;
  }
  async upload(url: string, bytes: Uint8Array, contentType: string) {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": contentType }, body: bytes as unknown as BodyInit });
    if (!response.ok) throw new RubricaError(`O envio do arquivo falhou (HTTP ${response.status})`, "server");
    const body = (await response.json()) as { storageId?: string };
    if (!body.storageId) throw new RubricaError("O Convex não devolveu o storageId do arquivo enviado", "server");
    return { storageId: body.storageId };
  }
}

/** A sessão do conector é a da conexão: não há login nem logout por ferramenta. */
const CONNECTION_SESSION: SessionPort = {
  session: () => ({}),
  signIn: async () => {
    throw new RubricaError("No conector online o login é o do app: a pessoa autoriza pelo site.", "auth");
  },
  signOut: async () => false,
};

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Falta a variável ${name} no Convex (o setup do Rubrica grava).`);
  return value;
}

export interface RemoteCall {
  userId: string;
  connectionId: string;
  scopes: string[];
  clientId?: string;
  method: string;
  params?: Record<string, unknown>;
  /** Modo gatekey: papel atual da pessoa no GateKey, conferido nesta chamada. */
  role?: string;
}

/** O tema como o CLI grava em `convex/rubrica.theme.ts` (JSON, tipos largos). */
export interface ThemeInput {
  package?: string | null;
  id: string;
  label?: string;
  variants?: object;
  overridden?: readonly string[];
  recipes?: object;
  source?: string;
  problem?: string;
}

function toThemeInfo(input: ThemeInput): ThemeInfo {
  // Tema não lido: as variações e receitas do núcleo, com o motivo.
  if (input.source === "nucleo") return { ...CORE_THEME, package: input.package ?? null, ...(input.problem ? { problem: input.problem } : {}) };
  return {
    package: input.package ?? null,
    id: input.id,
    ...(input.label ? { label: input.label } : {}),
    source: input.source === "nucleo" ? "nucleo" : "tema",
    variants: (input.variants ?? {}) as ThemeInfo["variants"],
    overridden: [...(input.overridden ?? [])],
    recipes: (input.recipes ?? {}) as ThemeInfo["recipes"],
    ...(input.problem ? { problem: input.problem } : {}),
  };
}

export interface RemoteRuntimeOptions {
  /** Tema do site (`convex/rubrica.theme.ts`, gerado pelo CLI). Sem ele, valem as variações do núcleo. */
  theme?: ThemeInput;
  convexUrl?: string;
  /** Troca o cliente HTTP (testes). */
  client?: RubricaClient;
}

export function remoteRuntime(call: Pick<RemoteCall, "userId" | "connectionId" | "scopes" | "role">, opts: RemoteRuntimeOptions = {}): Runtime {
  const convexUrl = opts.convexUrl ?? requireEnv("CONVEX_CLOUD_URL");
  const client =
    opts.client ??
    new TokenClient(convexUrl, mintUserToken({ userId: call.userId, connectionId: call.connectionId, ...(call.role ? { role: call.role } : {}), privateKey: requireEnv("JWT_PRIVATE_KEY"), issuer: requireEnv("CONVEX_SITE_URL") }));
  const theme: ThemeInfo = opts.theme ? toThemeInfo(opts.theme) : { ...CORE_THEME, problem: "O projeto não informou o tema (rode o update do Rubrica): valem as variações e receitas do núcleo." };
  return new Runtime(
    { root: null, name: "conector", convexUrl, source: "conector online", environment: "desconhecido" },
    CONNECTION_SESSION,
    client,
    { defaultDryRun: true, allowPasswordArg: false, stateTtlMs: 60_000, remote: { canWrite: call.scopes.includes(WRITE_SCOPE) } },
    async () => theme,
  );
}

const OFF_MESSAGE = "O conector de IA está desligado neste site. Para usar, ligue o plugin \"Conector de IA\" em Plugins, no painel.";

const reply = (value: unknown) => JSON.stringify(value);

/** Recusa a mensagem inteira com um motivo: lista vazia, ferramenta com erro, o resto como erro. */
function refuse(method: string, message: string): string {
  if (method === "tools/call") return reply({ result: { content: [{ type: "text", text: message }], isError: true } });
  if (method === "tools/list") return reply({ result: { tools: [] } });
  if (method === "resources/list") return reply({ result: { resources: [] } });
  if (method === "prompts/list") return reply({ result: { prompts: [] } });
  return reply({ error: { code: -32001, message } });
}

/** Responde a uma mensagem do MCP. Devolve JSON em texto (o JSON Schema tem chaves como `$schema`, que o Convex não aceita em objetos). */
export async function remoteRpc(call: RemoteCall, opts: RemoteRuntimeOptions = {}): Promise<string> {
  try {
    const runtime = remoteRuntime(call, opts);
    const state = await runtime.ensureState();
    if (state.me && !pluginEnabled(state, AI_CONNECTOR_PLUGIN)) return refuse(call.method, OFF_MESSAGE);
    return reply({ result: await handleRpc(runtime, call.method, call.params ?? {}) });
  } catch (e) {
    if (e instanceof RpcError) return reply({ error: { code: e.code, message: e.message } });
    console.error("[rubrica] conector MCP", e);
    return reply({ error: { code: -32603, message: "Erro interno do conector do Rubrica. Tente de novo." } });
  }
}

type ConnectorAccess = { role: string } | { denied: string } | null;
const CONNECTOR_ROLE = makeFunctionReference<"action", { userId: string }, ConnectorAccess>("rubrica/users:connectorRole");

/** Login do site pelo GateKey (`RUBRICA_AUTH=gatekey`, mesma variável do núcleo). */
export function isGateKeyMode(env: Record<string, string | undefined> = process.env): boolean {
  return env.RUBRICA_AUTH?.trim().toLowerCase() === "gatekey";
}

/**
 * Uma mensagem do conector. No modo gatekey o papel não vem do token da conexão: o núcleo
 * confere o papel atual da pessoa no GateKey (`users.connectorRole`, cache curto) e recusa
 * suspenso ou sem acesso; o papel conferido vai no token que as ferramentas usam.
 */
export async function connectorRpc(
  ctx: Pick<GenericActionCtx<GenericDataModel>, "runAction">,
  call: RemoteCall,
  opts: RemoteRuntimeOptions = {},
  env: Record<string, string | undefined> = process.env,
): Promise<string> {
  if (!isGateKeyMode(env)) return remoteRpc(call, opts);
  const access = await ctx.runAction(CONNECTOR_ROLE, { userId: call.userId });
  if (access && "denied" in access) return refuse(call.method, access.denied);
  return remoteRpc({ ...call, ...(access ? { role: access.role } : {}) }, opts);
}

/** A action interna que o endpoint `/mcp` chama. */
export function createRpcAction(opts: RemoteRuntimeOptions = {}) {
  return internalActionGeneric({
    args: {
      userId: v.string(),
      connectionId: v.string(),
      scopes: v.array(v.string()),
      clientId: v.optional(v.string()),
      method: v.string(),
      /** Parâmetros da mensagem em JSON (texto: o Convex recusa chaves como `$ref`). */
      params: v.optional(v.string()),
    },
    returns: v.string(),
    handler: async (ctx, { params, ...call }) => connectorRpc(ctx, { ...call, params: params ? (JSON.parse(params) as Record<string, unknown>) : {} }, opts),
  });
}
