/**
 * Login pelo GateKey (OIDC) no terminal: authorization code + PKCE S256 com redirect
 * loopback (RFC 8252). O CLI sobe um servidor HTTP efêmero em 127.0.0.1, abre o navegador
 * no /authorize do GateKey e recebe o code em /callback. Cliente público: sem segredo.
 *
 * O access token (5 min) vale direto como token do Convex do site; o refresh token é
 * rotativo e de uso único (reuso revoga a família inteira).
 */
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { RubricaError } from "./errors";
import { jwtClaims } from "./session";

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** `offline_access` pede o refresh token (o discovery do GateKey o anuncia). */
export const GATEKEY_SCOPE = "openid email profile offline_access";
export const CALLBACK_PATH = "/callback";
export const LOGIN_TIMEOUT_MS = 5 * 60_000;

export type AuthConfig = { mode: "password" } | { mode: "gatekey"; issuer: string; clientId: string; accountUrl?: string };

export interface Discovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  revocation_endpoint?: string;
}

export interface GateKeyTokens {
  accessToken: string;
  refreshToken: string;
}

/** Recusa do GateKey no /token (`invalid_grant`: refresh expirado, revogado ou reusado). */
export class GateKeyGrantError extends RubricaError {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message, "auth");
    this.name = "GateKeyGrantError";
  }
}

export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");

export function createPkce(): { verifier: string; challenge: string; method: "S256" } {
  const verifier = randomToken(48); // 64 caracteres base64url
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url"), method: "S256" };
}

const trimSlash = (url: string) => url.trim().replace(/\/+$/, "");

function isLoopback(url: URL): boolean {
  return url.hostname === "127.0.0.1" || url.hostname === "[::1]" || url.hostname === "localhost";
}

function assertSecure(raw: string, what: string): void {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new RubricaError(`O ${what} do GateKey não é uma URL válida: ${raw}`, "server");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback(url))) {
    throw new RubricaError(`O ${what} do GateKey precisa ser https: ${raw}`, "server");
  }
}

async function getJson(fetchImpl: FetchLike, url: string, init?: RequestInit): Promise<{ response: Response; body: Record<string, unknown> }> {
  let response: Response;
  try {
    response = await fetchImpl(url, init);
  } catch (e) {
    throw new RubricaError(`Falha de rede ao falar com o GateKey (${new URL(url).host}): ${(e as Error).message}`, "network");
  }
  let body: Record<string, unknown> = {};
  try {
    body = (await response.json()) as Record<string, unknown>;
  } catch {
    /* corpo vazio ou não-JSON */
  }
  return { response, body };
}

/** Lê `<issuer>/.well-known/openid-configuration` e confere o issuer. */
export async function discover(issuer: string, fetchImpl: FetchLike = fetch): Promise<Discovery> {
  const base = trimSlash(issuer);
  assertSecure(base, "issuer");
  const { response, body } = await getJson(fetchImpl, `${base}/.well-known/openid-configuration`);
  if (!response.ok) throw new RubricaError(`O GateKey não respondeu o discovery (HTTP ${response.status}) em ${base}`, "server");
  if (typeof body.issuer !== "string" || trimSlash(body.issuer) !== base) {
    throw new RubricaError(`O discovery do GateKey devolveu outro issuer (${String(body.issuer)}); esperado ${base}.`, "server");
  }
  for (const key of ["authorization_endpoint", "token_endpoint"] as const) {
    if (typeof body[key] !== "string") throw new RubricaError(`O discovery do GateKey não traz ${key}.`, "server");
    assertSecure(body[key] as string, key);
  }
  const revocation = typeof body.revocation_endpoint === "string" ? body.revocation_endpoint : undefined;
  if (revocation) assertSecure(revocation, "revocation_endpoint");
  return {
    issuer: base,
    authorization_endpoint: body.authorization_endpoint as string,
    token_endpoint: body.token_endpoint as string,
    ...(revocation ? { revocation_endpoint: revocation } : {}),
  };
}

export function authorizeUrl(d: Discovery, p: { clientId: string; redirectUri: string; challenge: string; state: string; nonce: string }): string {
  const url = new URL(d.authorization_endpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", p.clientId);
  url.searchParams.set("redirect_uri", p.redirectUri);
  url.searchParams.set("scope", GATEKEY_SCOPE);
  url.searchParams.set("code_challenge", p.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", p.state);
  url.searchParams.set("nonce", p.nonce);
  return url.toString();
}

const page = (title: string, message: string) =>
  `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Rubrica</title>` +
  `<style>body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.5rem;color:#1a1a1a}h1{font-size:1.4rem}</style></head>` +
  `<body><h1>${title}</h1><p>${message}</p></body></html>`;

export interface CallbackServer {
  /** `http://127.0.0.1:<porta>/callback`: o mesmo vai no /authorize e no /token. */
  redirectUri: string;
  /** O code, quando o GateKey redireciona de volta com o state certo. */
  code: Promise<string>;
  close(): Promise<void>;
}

/**
 * Servidor efêmero do callback. Pedido com state ausente ou errado é ignorado (400) e o
 * servidor segue esperando; com o state certo, entrega o code (ou o erro do GateKey).
 */
export async function startCallbackServer(opts: { state: string; timeoutMs?: number }): Promise<CallbackServer> {
  const timeoutMs = opts.timeoutMs ?? LOGIN_TIMEOUT_MS;
  let resolve!: (code: string) => void;
  let reject!: (e: Error) => void;
  const code = new Promise<string>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  code.catch(() => {}); // quem chama trata; evita rejeição solta se ninguém esperar
  let settled = false;
  const finish = (fn: () => void) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    fn();
  };

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const send = (status: number, title: string, message: string) => {
      res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", Connection: "close" });
      res.end(page(title, message));
    };
    if (req.method !== "GET" || url.pathname !== CALLBACK_PATH) {
      res.writeHead(404, { Connection: "close" });
      return res.end();
    }
    if (settled || url.searchParams.get("state") !== opts.state) {
      return send(400, "Pedido de login inválido", "Este retorno não corresponde ao login em andamento no terminal. Volte ao terminal.");
    }
    const error = url.searchParams.get("error");
    if (error) {
      send(400, "Login não concluído", "O GateKey não liberou o acesso. Volte ao terminal para ver o motivo.");
      const message =
        error === "access_denied"
          ? "Acesso negado no GateKey: esta conta não tem acesso a este site (ou o pedido foi cancelado)."
          : `O GateKey recusou o login (${error}${url.searchParams.get("error_description") ? `: ${url.searchParams.get("error_description")}` : ""}).`;
      return finish(() => reject(new RubricaError(message, "auth")));
    }
    const received = url.searchParams.get("code");
    if (!received) return send(400, "Pedido de login inválido", "O retorno do GateKey veio sem o código. Volte ao terminal e tente de novo.");
    send(200, "Login concluído", "Pronto: pode fechar esta aba e voltar ao terminal.");
    finish(() => resolve(received));
  });

  const timer = setTimeout(() => {
    const minutes = Math.round(timeoutMs / 60_000);
    finish(() => reject(new RubricaError(`O login no navegador não terminou a tempo${minutes ? ` (${minutes} min)` : ""}. Rode \`npx rubrica mcp login\` de novo.`, "auth")));
  }, timeoutMs);
  timer.unref?.();

  await new Promise<void>((res, rej) => {
    server.once("error", rej);
    server.listen(0, "127.0.0.1", () => res());
  });
  const { port } = server.address() as AddressInfo;
  return {
    redirectUri: `http://127.0.0.1:${port}${CALLBACK_PATH}`,
    code,
    close: () =>
      new Promise<void>((res) => {
        finish(() => reject(new RubricaError("Login cancelado.", "auth")));
        server.closeAllConnections?.();
        server.close(() => res());
      }),
  };
}

async function tokenRequest(fetchImpl: FetchLike, endpoint: string, form: Record<string, string>): Promise<GateKeyTokens & { idToken?: string }> {
  const { response, body } = await getJson(fetchImpl, endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams(form).toString(),
  });
  if (!response.ok || typeof body.access_token !== "string") {
    const code = typeof body.error === "string" ? body.error : `http_${response.status}`;
    if (code === "invalid_grant") throw new GateKeyGrantError("O GateKey recusou a sessão (expirada, revogada ou já usada).", code);
    if (code === "invalid_client") throw new GateKeyGrantError("O GateKey não reconhece este app como cliente público (confira o clientId e o tipo do app).", code);
    throw new RubricaError(`O GateKey recusou o pedido de token (${code}).`, response.status >= 500 ? "server" : "auth");
  }
  if (typeof body.refresh_token !== "string") throw new RubricaError("O GateKey não devolveu o refresh token (o app precisa permitir offline_access).", "auth");
  return { accessToken: body.access_token, refreshToken: body.refresh_token, ...(typeof body.id_token === "string" ? { idToken: body.id_token } : {}) };
}

/** Troca o code por tokens (cliente público: só client_id e o verifier). Confere o nonce. */
export async function exchangeCode(
  d: Discovery,
  p: { clientId: string; code: string; redirectUri: string; verifier: string; nonce: string },
  fetchImpl: FetchLike = fetch,
): Promise<GateKeyTokens> {
  const tokens = await tokenRequest(fetchImpl, d.token_endpoint, {
    grant_type: "authorization_code",
    client_id: p.clientId,
    code: p.code,
    redirect_uri: p.redirectUri,
    code_verifier: p.verifier,
  });
  if (tokens.idToken && (jwtClaims(tokens.idToken) as { nonce?: unknown }).nonce !== p.nonce) {
    throw new RubricaError("O id_token do GateKey veio com outro nonce: login recusado.", "auth");
  }
  return { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken };
}

export async function refreshGateKey(tokenEndpoint: string, clientId: string, refreshToken: string, fetchImpl: FetchLike = fetch): Promise<GateKeyTokens> {
  const t = await tokenRequest(fetchImpl, tokenEndpoint, { grant_type: "refresh_token", client_id: clientId, refresh_token: refreshToken });
  return { accessToken: t.accessToken, refreshToken: t.refreshToken };
}

/** Revoga o refresh token (RFC 7009). Melhor esforço: `false` sem endpoint ou com falha. */
export async function revokeGateKey(d: Discovery, clientId: string, refreshToken: string, fetchImpl: FetchLike = fetch): Promise<boolean> {
  if (!d.revocation_endpoint) return false;
  try {
    const response = await fetchImpl(d.revocation_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: refreshToken, token_type_hint: "refresh_token", client_id: clientId }).toString(),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/** Abre a URL no navegador padrão. Sem navegador (servidor, SSH), falha calada: a URL já foi impressa. */
export async function openBrowser(url: string, platform: NodeJS.Platform = process.platform): Promise<void> {
  const [cmd, args] =
    platform === "darwin" ? ["open", [url]] : platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]] : ["xdg-open", [url]];
  await new Promise<void>((resolve, reject) => {
    const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

export interface BrowserLoginOptions {
  issuer: string;
  clientId: string;
  openBrowser?: (url: string) => Promise<void>;
  print: (line: string) => void;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
}

/** O fluxo inteiro: discovery, servidor local, navegador, callback e troca do code. */
export async function browserLogin(o: BrowserLoginOptions): Promise<GateKeyTokens> {
  const fetchImpl = o.fetchImpl ?? fetch;
  const d = await discover(o.issuer, fetchImpl);
  const state = randomToken();
  const nonce = randomToken();
  const pkce = createPkce();
  const callback = await startCallbackServer({ state, timeoutMs: o.timeoutMs ?? LOGIN_TIMEOUT_MS });
  try {
    const url = authorizeUrl(d, { clientId: o.clientId, redirectUri: callback.redirectUri, challenge: pkce.challenge, state, nonce });
    o.print("Abrindo o navegador para entrar pelo GateKey. Se ele não abrir, copie este endereço no navegador DESTE computador:");
    o.print(`  ${url}`);
    o.print(`Esperando o login (até ${Math.round((o.timeoutMs ?? LOGIN_TIMEOUT_MS) / 60_000) || 1} min)...`);
    void (o.openBrowser ?? openBrowser)(url).catch(() => {});
    const code = await callback.code;
    return await exchangeCode(d, { clientId: o.clientId, code, redirectUri: callback.redirectUri, verifier: pkce.verifier, nonce }, fetchImpl);
  } finally {
    await callback.close();
  }
}
