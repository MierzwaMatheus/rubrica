/**
 * Management API do GateKey, falada pelo servidor do Rubrica (actions): token de
 * `client_credentials` do app (Basic `<GATEKEY_CLIENT_ID>:<GATEKEY_SERVER_SECRET>`), guardado
 * até perto de vencer, e as chamadas em `<serverBase>/api/v1`. Erros viram `GateKeyApiError`
 * com a mensagem em pt-BR que o painel mostra.
 */
import { gatekeyConfig, singleRole, type Env } from "./gatekey";
import type { Role } from "./roles";

export const MANAGEMENT_SCOPES = "grants:read grants:write invites:read invites:write";

const MESSAGES: Record<string, string> = {
  last_holder: "O site precisa de pelo menos um root",
  exclusive_conflict: "Esta pessoa já tem outro papel neste site no GateKey",
  duplicate_invite: "Já existe um convite pendente para esse e-mail",
  duplicate_grant: "Esta pessoa já tem esse papel",
  invite_not_pending: "Este convite não está mais pendente",
  not_found: "Pessoa ou convite não encontrado no GateKey",
  unknown_profile: "O papel não existe no app do GateKey: confira os perfis do app",
  invalid_request: "O GateKey recusou os dados enviados",
  unauthorized: "O GateKey recusou a credencial de servidor do site (GATEKEY_SERVER_SECRET)",
  insufficient_scope: "O app do site no GateKey não tem as permissões de gestão (grants e invites)",
  forbidden: "O app do site no GateKey não tem as permissões de gestão (grants e invites)",
  rate_limited: "Muitas chamadas ao GateKey: tente de novo em instantes",
};

export class GateKeyApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "GateKeyApiError";
  }
}

/** Erro a partir da resposta: `{ error: { code, message } }` ou `{ error: "code", message }`. */
export function apiErrorFrom(status: number, body: unknown): GateKeyApiError {
  const raw = (body && typeof body === "object" ? (body as { error?: unknown }).error : undefined) as unknown;
  const code =
    typeof raw === "string" ? raw : raw && typeof raw === "object" && typeof (raw as { code?: unknown }).code === "string" ? (raw as { code: string }).code : `http_${status}`;
  return new GateKeyApiError(status, code, MESSAGES[code] ?? `O GateKey recusou a operação (${status} ${code})`);
}

let cached: { key: string; token: string; until: number } | null = null;

/** Esquece o token de servidor guardado (testes e troca de credencial). */
export function resetGateKeyTokenCache(): void {
  cached = null;
}

async function serverToken(env: Env): Promise<string> {
  const { clientId, serverBase, serverSecret } = gatekeyConfig(env);
  if (!serverSecret) throw new Error("Falta a variável GATEKEY_SERVER_SECRET no Convex (gestão de usuários pelo GateKey).");
  const key = `${serverBase}|${clientId}|${serverSecret}`;
  if (cached && cached.key === key && cached.until > Date.now()) return cached.token;
  const res = await fetch(`${serverBase}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: `Basic ${btoa(`${clientId}:${serverSecret}`)}` },
    body: new URLSearchParams({ grant_type: "client_credentials", scope: MANAGEMENT_SCOPES }).toString(),
  });
  if (!res.ok) throw new GateKeyApiError(res.status, "unauthorized", MESSAGES.unauthorized!);
  const body = (await res.json()) as { access_token: string; expires_in?: number };
  cached = { key, token: body.access_token, until: Date.now() + Math.max(0, (body.expires_in ?? 60) - 30) * 1000 };
  return body.access_token;
}

/** Chamada à Management API. Token recusado (401): pede outro e tenta uma vez mais. */
export async function gatekeyApi<R>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown, env: Env = process.env): Promise<R> {
  const { serverBase } = gatekeyConfig(env);
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${serverBase}/api/v1${path}`, {
      method,
      headers: { Authorization: `Bearer ${await serverToken(env)}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (res.status === 401 && attempt === 0) {
      cached = null;
      continue;
    }
    const text = await res.text();
    const parsed: unknown = text ? safeJson(text) : null;
    if (!res.ok) throw apiErrorFrom(res.status, parsed);
    return parsed as R;
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// ── Formatos da API ─────────────────────────────────────────────────────

export interface GrantsRow {
  userId: string;
  email?: string | null;
  suspended?: boolean;
  grants: { id?: string; profile: string }[];
}

export interface InviteRow {
  id: string;
  email: string;
  profile: string;
  expiresAt: number;
}

export type InviteResult =
  | { status: "granted"; userId: string }
  | { status: "pending"; id: string; email: string; profile: string; expiresAt: number; emailSent?: boolean };

type Page<R> = { data: R[]; nextCursor: string | null };

/** Todas as páginas de uma lista (até `maxPages`). */
export async function listAll<R>(path: string, env: Env = process.env, maxPages = 20): Promise<R[]> {
  const out: R[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < maxPages; i++) {
    const sep = path.includes("?") ? "&" : "?";
    const page: Page<R> = await gatekeyApi<Page<R>>("GET", `${path}${sep}limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, undefined, env);
    out.push(...page.data);
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return out;
}

export const userPath = (gatekeyUserId: string) => encodeURIComponent(gatekeyUserId);

/** Papel do Rubrica entre os grants da pessoa no app. */
export function roleOfRow(row: GrantsRow): Role | null {
  return singleRole(row.grants.map((g) => g.profile));
}

// ── Conector de IA: acesso atual de uma conta, com cache curto ──────────

export type ConnectorAccess = { role: Role } | { denied: string };

export const CONNECTOR_CACHE_MS = 30_000;
const accessCache = new Map<string, { value: ConnectorAccess; until: number }>();

export function resetConnectorAccessCache(): void {
  accessCache.clear();
}

/** Papel atual da conta do GateKey (`sub`) no app, ou o motivo da recusa. Guarda por 30 s. */
export async function connectorAccess(sub: string, env: Env = process.env, now = Date.now()): Promise<ConnectorAccess> {
  const hit = accessCache.get(sub);
  if (hit && hit.until > now) return hit.value;
  const page = await gatekeyApi<Page<GrantsRow>>("GET", `/grants?userId=${encodeURIComponent(sub)}`, undefined, env);
  const row = page.data[0];
  const role = row ? roleOfRow(row) : null;
  const value: ConnectorAccess = !row
    ? { denied: "Você não tem mais acesso a este site no GateKey" }
    : row.suspended
      ? { denied: "Seu acesso a este site está suspenso no GateKey" }
      : role
        ? { role }
        : { denied: "Sem permissão para esta ação" };
  accessCache.set(sub, { value, until: now + CONNECTOR_CACHE_MS });
  return value;
}
