/**
 * Cliente mínimo da API HTTP do Convex (`/api/query|mutation|action`), com o token da
 * sessão e renovação. Sem a lib `convex`: o MCP só precisa de JSON.
 */
import { discover, GateKeyGrantError, refreshGateKey, revokeGateKey, type AuthConfig, type Discovery, type GateKeyTokens } from "./gatekey";
import { jwtClaims, type GateKeySession, type Session, type SessionStore } from "./session";

export type Args = Record<string, unknown>;

/** O que as ferramentas usam; os testes trocam por um cliente falso. */
export interface RubricaClient {
  query<T = unknown>(path: string, args?: Args): Promise<T>;
  mutation<T = unknown>(path: string, args?: Args): Promise<T>;
  action<T = unknown>(path: string, args?: Args): Promise<T>;
  /** Envia bytes para a URL de upload do Convex Storage. */
  upload(url: string, bytes: Uint8Array, contentType: string): Promise<{ storageId: string }>;
}

import { RubricaError, type ErrorKind } from "./errors";

export { RubricaError, type ErrorKind };

/** Tira o ruído do Convex (id da requisição, "Uncaught Error", pilha) e deixa a mensagem. */
export function cleanErrorMessage(raw: string): string {
  let msg = raw.replace(/^\[(?:CONVEX [^\]]*|Request ID: [^\]]*)\]\s*/gim, "");
  msg = msg.replace(/^\s*Server Error\s*$/gim, "");
  const lines = msg.split("\n").filter((l) => !/^\s+at\s/.test(l) && !/^\s*Called by client\s*$/i.test(l));
  msg = lines.join("\n").replace(/Uncaught (?:\w+)?Error:\s*/g, "").trim();
  return msg || raw.trim();
}

export function classifyError(message: string): ErrorKind {
  if (/Could not find (public )?(function|module)/i.test(message)) return "missing-function";
  if (/Não autenticado|Unauthenticated|InvalidAuthHeader|Could not verify OIDC/i.test(message)) return "auth";
  if (/Sem permissão/i.test(message)) return "forbidden";
  if (/ArgumentValidationError|Validator error|Object contains extra field|missing required field/i.test(message)) return "validation";
  return "server";
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Chamada crua, sem login. */
export async function convexCall(
  fetchImpl: FetchLike,
  baseUrl: string,
  type: "query" | "mutation" | "action",
  path: string,
  args: Args,
  token?: string,
): Promise<unknown> {
  const headers: Record<string, string> = { "Content-Type": "application/json", "Convex-Client": "rubrica-mcp-1.0" };
  if (token) headers.Authorization = `Bearer ${token}`;
  let response: Response;
  try {
    response = await fetchImpl(`${baseUrl}/api/${type}`, { method: "POST", headers, body: JSON.stringify({ path, args, format: "json" }) });
  } catch (e) {
    throw new RubricaError(`Falha de rede ao falar com o Convex (${new URL(baseUrl).hostname}): ${(e as Error).message}`, "network");
  }
  let body: { status?: string; value?: unknown; errorMessage?: string; errorData?: unknown } = {};
  try {
    body = (await response.json()) as typeof body;
  } catch {
    if (!response.ok) throw new RubricaError(`O Convex respondeu HTTP ${response.status}`, response.status === 401 ? "auth" : "server");
  }
  if (body.status === "error" || !response.ok) {
    const raw = typeof body.errorData === "string" && body.errorData ? body.errorData : (body.errorMessage ?? `HTTP ${response.status}`);
    const message = cleanErrorMessage(raw);
    throw new RubricaError(message, response.status === 401 ? "auth" : classifyError(`${body.errorMessage ?? ""}\n${message}`));
  }
  return body.value;
}

function tokensOf(value: unknown): { token: string; refreshToken: string } | null {
  const tokens = (value as { tokens?: { token?: unknown; refreshToken?: unknown } } | null)?.tokens;
  return tokens && typeof tokens.token === "string" && typeof tokens.refreshToken === "string"
    ? { token: tokens.token, refreshToken: tokens.refreshToken }
    : null;
}

const RELOGIN = "Peça à pessoa para rodar `npx rubrica mcp login` no terminal dela.";
const EXPIRED = "A sessão expirou. Peça à pessoa para rodar `npx rubrica mcp login` de novo.";
const GATEKEY_EXPIRED = "A sessão do GateKey expirou ou foi revogada (o login foi apagado deste computador). Peça à pessoa para rodar `npx rubrica mcp login` de novo.";

const secondsLeft = (token: string) => (jwtClaims(token).exp ?? 0) - Date.now() / 1000;

/** E-mail do access token do GateKey (`profile.email` ou `email`), em minúsculas. */
function gatekeyEmail(token: string): string {
  const claims = jwtClaims(token) as { email?: unknown; profile?: { email?: unknown } };
  const email = typeof claims.profile?.email === "string" ? claims.profile.email : typeof claims.email === "string" ? claims.email : "";
  return email.trim().toLowerCase();
}

/** Guarda a sessão e entrega um token válido, renovando quando falta menos de um minuto. */
export class AuthManager {
  private refreshing: Promise<Session> | null = null;
  private config: Promise<AuthConfig> | null = null;
  private discovery: { issuer: string; value: Promise<Discovery> } | null = null;
  /** Último token entregue: num 401, é este que o Convex recusou. */
  private lastToken: string | null = null;

  constructor(
    readonly convexUrl: string,
    readonly store: SessionStore,
    private readonly fetchImpl: FetchLike = fetch,
  ) {}

  session(): Session | null {
    const s = this.store.read();
    return s && s.convexUrl === this.convexUrl ? s : null;
  }

  /** Modo da sessão guardada (`null` sem login). */
  authMode(): "password" | "gatekey" | null {
    const s = this.session();
    return s ? (s.authMode ?? "password") : null;
  }

  /** Como este site entra (query pública). Backend sem a função: modo senha. */
  authConfig(): Promise<AuthConfig> {
    this.config ??= convexCall(this.fetchImpl, this.convexUrl, "query", "rubrica/users:authConfig", {}).then(
      (value) => {
        const v = value as Partial<{ mode: string; issuer: string; clientId: string; accountUrl: string }> | null;
        if (v?.mode === "gatekey" && typeof v.issuer === "string" && typeof v.clientId === "string") {
          return { mode: "gatekey", issuer: v.issuer, clientId: v.clientId, ...(typeof v.accountUrl === "string" ? { accountUrl: v.accountUrl } : {}) };
        }
        return { mode: "password" };
      },
      (e) => {
        this.config = null;
        if (e instanceof RubricaError && e.kind === "missing-function") return { mode: "password" } as AuthConfig;
        throw e;
      },
    );
    return this.config;
  }

  private discover(issuer: string): Promise<Discovery> {
    if (this.discovery?.issuer !== issuer) {
      const value = discover(issuer, this.fetchImpl);
      value.catch(() => {
        if (this.discovery?.value === value) this.discovery = null;
      });
      this.discovery = { issuer, value };
    }
    return this.discovery.value;
  }

  async signIn(email: string, password: string): Promise<Session> {
    let value: unknown;
    try {
      value = await convexCall(this.fetchImpl, this.convexUrl, "action", "auth:signIn", {
        provider: "password",
        params: { email, password, flow: "signIn" },
      });
    } catch (e) {
      if (e instanceof RubricaError && e.kind !== "network") {
        throw new RubricaError("Login recusado: e-mail ou senha inválidos (ou tentativas demais; espere uns minutos).", "auth");
      }
      throw e;
    }
    const tokens = tokensOf(value);
    if (!tokens) throw new RubricaError("Login recusado: e-mail ou senha inválidos.", "auth");
    const session: Session = { convexUrl: this.convexUrl, email, ...tokens, savedAt: Date.now() };
    this.store.write(session);
    return session;
  }

  /** Grava a sessão de um login pelo GateKey (só tokens, issuer, app e e-mail). */
  saveGateKey(tokens: GateKeyTokens, from: { issuer: string; clientId: string }): GateKeySession {
    const session: GateKeySession = {
      authMode: "gatekey",
      convexUrl: this.convexUrl,
      email: gatekeyEmail(tokens.accessToken),
      issuer: from.issuer,
      clientId: from.clientId,
      token: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      savedAt: Date.now(),
    };
    this.store.write(session);
    return session;
  }

  async signOut(): Promise<boolean> {
    const s = this.session();
    if (s?.authMode === "gatekey") {
      try {
        await revokeGateKey(await this.discover(s.issuer), s.clientId, s.refreshToken, this.fetchImpl);
      } catch {
        /* a sessão local sai de qualquer forma */
      }
    } else if (s) {
      try {
        await convexCall(this.fetchImpl, this.convexUrl, "action", "auth:signOut", {}, s.token);
      } catch {
        /* a sessão local sai de qualquer forma */
      }
    }
    return this.store.clear();
  }

  private async refresh(stale: string | null): Promise<Session> {
    // Outro processo (outro agente) pode ter renovado: o refresh token só vale uma vez.
    const current = this.session();
    if (!current) throw new RubricaError(`Sem login. ${RELOGIN}`, "auth");
    if (current.authMode === "gatekey") return this.refreshGateKey(stale);
    const fresh = this.store.read();
    if (fresh && fresh.token !== current.token && (jwtClaims(fresh.token).exp ?? 0) - Date.now() / 1000 > 60) return fresh;
    let value: unknown;
    try {
      value = await convexCall(this.fetchImpl, this.convexUrl, "action", "auth:signIn", { refreshToken: current.refreshToken });
    } catch (e) {
      if (e instanceof RubricaError && e.kind === "network") throw e;
      throw new RubricaError(EXPIRED, "auth");
    }
    const tokens = tokensOf(value);
    if (!tokens) throw new RubricaError(EXPIRED, "auth");
    const next: Session = { ...current, ...tokens, savedAt: Date.now() };
    this.store.write(next);
    return next;
  }

  /**
   * Renovação no GateKey, com a trava entre processos: dentro dela relê o arquivo e, se
   * outro processo já renovou (token diferente do que falhou e ainda bom), usa o dele.
   * Mandar o mesmo refresh duas vezes faria o GateKey revogar a família inteira.
   */
  private refreshGateKey(stale: string | null): Promise<Session> {
    return this.store.withLock(async () => {
      const current = this.session();
      if (!current) throw new RubricaError(`Sem login. ${RELOGIN}`, "auth");
      if (current.token !== stale && secondsLeft(current.token) > 60) return current;
      if (current.authMode !== "gatekey") return current;
      let tokens: GateKeyTokens;
      try {
        const d = await this.discover(current.issuer);
        tokens = await refreshGateKey(d.token_endpoint, current.clientId, current.refreshToken, this.fetchImpl);
      } catch (e) {
        if (e instanceof GateKeyGrantError) {
          this.store.clear();
          throw new RubricaError(GATEKEY_EXPIRED, "auth");
        }
        throw e;
      }
      const next: GateKeySession = { ...current, token: tokens.accessToken, refreshToken: tokens.refreshToken, savedAt: Date.now() };
      this.store.write(next);
      return next;
    });
  }

  /** Token válido, ou lança pedindo o login. */
  async token(force = false): Promise<string> {
    const s = this.session();
    if (!s) throw new RubricaError(`Sem login. ${RELOGIN}`, "auth");
    if (!force && secondsLeft(s.token) > 60) {
      this.lastToken = s.token;
      return s.token;
    }
    // Forçado (o Convex recusou): o recusado é o último entregue; senão, o que está a vencer.
    const stale = force ? (this.lastToken ?? s.token) : s.token;
    this.refreshing ??= this.refresh(stale).finally(() => {
      this.refreshing = null;
    });
    const next = await this.refreshing;
    this.lastToken = next.token;
    return next.token;
  }
}

export class ConvexClient implements RubricaClient {
  constructor(
    private readonly auth: AuthManager,
    private readonly fetchImpl: FetchLike = fetch,
  ) {}

  private async call(type: "query" | "mutation" | "action", path: string, args: Args = {}): Promise<unknown> {
    const send = async (force: boolean) => convexCall(this.fetchImpl, this.auth.convexUrl, type, path, args, await this.auth.token(force));
    try {
      return await send(false);
    } catch (e) {
      if (e instanceof RubricaError && e.kind === "auth") return send(true);
      throw e;
    }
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
    let response: Response;
    try {
      response = await this.fetchImpl(url, { method: "POST", headers: { "Content-Type": contentType }, body: bytes as unknown as BodyInit });
    } catch (e) {
      throw new RubricaError(`Falha de rede no envio do arquivo: ${(e as Error).message}`, "network");
    }
    if (!response.ok) throw new RubricaError(`O envio do arquivo falhou (HTTP ${response.status})`, "server");
    const body = (await response.json()) as { storageId?: string };
    if (!body.storageId) throw new RubricaError("O Convex não devolveu o storageId do arquivo enviado", "server");
    return { storageId: body.storageId };
  }
}
