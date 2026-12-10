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
import { AI_CONNECTOR_PLUGIN, UPLOAD_PATH, WRITE_SCOPE } from "./shared";
import {
  mintUploadTicket,
  normalizePem,
  UPLOAD_TICKET_TTL_SECONDS,
  UploadTicketError,
  verifyUploadTicket,
} from "./uploadTicket";

export { mintUploadTicket, normalizePem, UPLOAD_TICKET_TTL_SECONDS, UploadTicketError, verifyUploadTicket } from "./uploadTicket";

/** Validade do token que as ferramentas usam para falar com o backend. */
export const USER_TOKEN_TTL_SECONDS = 5 * 60;

const base64url = (value: string | Buffer) => Buffer.from(value).toString("base64url");

/**
 * Token do Convex Auth para o usuário da conexão, no mesmo formato que o login do
 * painel emite (`sub = <userId>|<sessão>`, emissor = o `.convex.site`, público
 * "convex"), com `via: "mcp"` para a auditoria saber que veio do conector.
 */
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
  /** URL `.convex.site` (padrão: `CONVEX_SITE_URL`). Usada para o link de upload pelo navegador. */
  siteUrl?: string;
  /** Chave privada RS256 (padrão: `JWT_PRIVATE_KEY`). */
  privateKey?: string;
  /** Troca o cliente HTTP (testes). */
  client?: RubricaClient;
}

export function remoteRuntime(call: Pick<RemoteCall, "userId" | "connectionId" | "scopes" | "role">, opts: RemoteRuntimeOptions = {}): Runtime {
  const convexUrl = opts.convexUrl ?? requireEnv("CONVEX_CLOUD_URL");
  const siteUrl = opts.siteUrl ?? process.env.CONVEX_SITE_URL;
  const privateKey = opts.privateKey ?? process.env.JWT_PRIVATE_KEY;
  const client =
    opts.client ??
    new TokenClient(convexUrl, mintUserToken({ userId: call.userId, connectionId: call.connectionId, ...(call.role ? { role: call.role } : {}), privateKey: privateKey ?? requireEnv("JWT_PRIVATE_KEY"), issuer: siteUrl ?? requireEnv("CONVEX_SITE_URL") }));
  const theme: ThemeInfo = opts.theme ? toThemeInfo(opts.theme) : { ...CORE_THEME, problem: "O projeto não informou o tema (rode o update do Rubrica): valem as variações e receitas do núcleo." };
  const createUploadUrl =
    siteUrl && privateKey
      ? (uploadOpts: { name?: string; folder?: string; alt?: Record<string, string> }) => {
          const ticket = mintUploadTicket({
            userId: call.userId,
            connectionId: call.connectionId,
            ...(call.role ? { role: call.role } : {}),
            privateKey,
            issuer: siteUrl,
            ...uploadOpts,
          });
          return {
            browserUrl: `${siteUrl.replace(/\/+$/, "")}${UPLOAD_PATH}?t=${ticket}`,
            expiresInMinutes: Math.round(UPLOAD_TICKET_TTL_SECONDS / 60),
          };
        }
      : undefined;
  return new Runtime(
    { root: null, name: "conector", convexUrl, source: "conector online", environment: "desconhecido" },
    CONNECTION_SESSION,
    client,
    { defaultDryRun: true, allowPasswordArg: false, stateTtlMs: 60_000, remote: { canWrite: call.scopes.includes(WRITE_SCOPE), ...(createUploadUrl ? { createUploadUrl } : {}) } },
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
 * Rotas internas de upload pelo navegador (`GET/POST /mcp/upload`), chamadas apenas
 * pelo endpoint HTTP do próprio Convex (nunca expostas no `/mcp`).
 */
async function handleUploadRpc(
  ctx: Pick<GenericActionCtx<GenericDataModel>, "runAction">,
  method: "upload/verify" | "upload/save",
  params: Record<string, unknown>,
  opts: RemoteRuntimeOptions,
  env: Record<string, string | undefined>,
): Promise<string> {
  try {
    const ticket = typeof params.ticket === "string" ? params.ticket : "";
    const privateKey = opts.privateKey ?? requireEnv("JWT_PRIVATE_KEY");
    const issuer = opts.siteUrl ?? requireEnv("CONVEX_SITE_URL");
    const payload = verifyUploadTicket(ticket, { privateKey, issuer });

    let role = payload.role;
    if (isGateKeyMode(env)) {
      const access = await ctx.runAction(CONNECTOR_ROLE, { userId: payload.sub });
      if (access && "denied" in access) return reply({ error: { code: -32001, message: access.denied } });
      if (access) role = access.role;
    }

    const convexUrl = opts.convexUrl ?? requireEnv("CONVEX_CLOUD_URL");
    const client =
      opts.client ??
      new TokenClient(convexUrl, mintUserToken({ userId: payload.sub, connectionId: payload.connectionId, ...(role ? { role } : {}), privateKey, issuer }));

    const runtime = remoteRuntime({ userId: payload.sub, connectionId: payload.connectionId, scopes: [WRITE_SCOPE], ...(role ? { role } : {}) }, { ...opts, client, convexUrl, siteUrl: issuer, privateKey });
    const state = await runtime.ensureState();
    if (state.me && !pluginEnabled(state, AI_CONNECTOR_PLUGIN)) return reply({ error: { code: -32001, message: OFF_MESSAGE } });
    if (!state.me?.role) return reply({ error: { code: -32001, message: "Conta sem acesso ao painel." } });

    if (method === "upload/verify") {
      return reply({
        result: {
          ok: true,
          ...(payload.name ? { name: payload.name } : {}),
          ...(payload.folder ? { folder: payload.folder } : {}),
          ...(payload.alt ? { alt: payload.alt } : {}),
          expiresAt: payload.exp * 1000,
        },
      });
    }

    const storageId = typeof params.storageId === "string" ? params.storageId.trim() : "";
    if (!storageId) return reply({ error: { code: -32602, message: "Falta o storageId." } });
    const name = (typeof params.name === "string" && params.name.trim() ? params.name.trim() : payload.name) || "imagem";
    const folder = (typeof params.folder === "string" && params.folder.trim() ? params.folder.trim() : payload.folder) || "/";
    const width = typeof params.width === "number" && Number.isInteger(params.width) && params.width >= 1 && params.width <= 20000 ? params.width : undefined;
    const height = typeof params.height === "number" && Number.isInteger(params.height) && params.height >= 1 && params.height <= 20000 ? params.height : undefined;
    const saved = await client.mutation<{ id: string; url: string | null }>("rubrica/media:save", {
      storageId,
      name,
      folder,
      ...(payload.alt ? { alt: payload.alt } : {}),
      ...(width ? { width } : {}),
      ...(height ? { height } : {}),
    });
    return reply({
      result: {
        ok: true,
        id: saved.id,
        name,
        folder,
        image: {
          url: saved.url ?? "",
          storageId,
          ...(payload.alt && Object.keys(payload.alt).length ? { alt: payload.alt } : {}),
          ...(width ? { width } : {}),
          ...(height ? { height } : {}),
        },
      },
    });
  } catch (e) {
    if (e instanceof UploadTicketError) return reply({ error: { code: -32001, message: e.message } });
    if (e instanceof RubricaError) return reply({ error: { code: -32001, message: e.message } });
    console.error("[rubrica] upload MCP", e);
    return reply({ error: { code: -32603, message: "Não foi possível concluir o envio da imagem." } });
  }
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
  if (call.method === "upload/verify" || call.method === "upload/save") {
    return handleUploadRpc(ctx, call.method, call.params ?? {}, opts, env);
  }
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
