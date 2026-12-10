/**
 * GateKey de mentira por HTTP (127.0.0.1, porta livre): discovery, /authorize (redireciona
 * direto para o redirect_uri, como se a pessoa já estivesse logada), /token com
 * authorization_code + PKCE S256 e refresh_token rotativo com detecção de reuso, e /revoke.
 * Os tokens são JWT sem assinatura de verdade: o MCP só lê as claims.
 */
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export const STUB_CLIENT_ID = "rubrica-site";

export interface StubUser {
  sub: string;
  email: string;
  name?: string;
  profiles: string[];
}

export interface GateKeyStub {
  issuer: string;
  clientId: string;
  user: StubUser;
  /** Segundos de vida do access token emitido. */
  accessTtl: number;
  /** Requisições ao /authorize (query já lida). */
  authorizeRequests: URLSearchParams[];
  /** Corpos das chamadas ao /token. */
  tokenRequests: URLSearchParams[];
  revoked: URLSearchParams[];
  /** Refresh tokens que ainda valem. */
  active: Set<string>;
  /** A próxima autorização volta com `error=access_denied`. */
  deny: boolean;
  /** O id_token volta com um nonce trocado. */
  badNonce: boolean;
  /** Atraso do /token (ms), para corridas. */
  tokenDelayMs: number;
  /** Sem `revocation_endpoint` no discovery. */
  noRevocation: boolean;
  close(): Promise<void>;
}

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
export const fakeJwt = (claims: Record<string, unknown>) => `${b64({ alg: "RS256", typ: "at+jwt" })}.${b64(claims)}.assinatura`;

function body(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => resolve(raw));
  });
}

export async function startGateKeyStub(user: StubUser = { sub: "gk-ana", email: "ana@exemplo.dev", name: "Ana", profiles: ["admin"] }): Promise<GateKeyStub> {
  const codes = new Map<string, { challenge: string; redirectUri: string; nonce: string; scope: string }>();
  const used = new Set<string>();
  let seq = 0;
  let server: Server;

  const stub: GateKeyStub = {
    issuer: "",
    clientId: STUB_CLIENT_ID,
    user,
    accessTtl: 300,
    authorizeRequests: [],
    tokenRequests: [],
    revoked: [],
    active: new Set(),
    deny: false,
    badNonce: false,
    tokenDelayMs: 0,
    noRevocation: false,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };

  const issue = (scope: string, nonce?: string) => {
    const now = Math.floor(Date.now() / 1000);
    const refresh = `rt-${++seq}`;
    stub.active.add(refresh);
    const claims = { iss: stub.issuer, aud: stub.clientId, sub: stub.user.sub, exp: now + stub.accessTtl, iat: now, gv: 1, access: { profiles: stub.user.profiles, scopes: [], modifiers: [] }, profile: { email: stub.user.email, email_verified: true, name: stub.user.name } };
    return {
      access_token: fakeJwt({ ...claims, jti: `at-${seq}` }),
      token_type: "Bearer",
      expires_in: stub.accessTtl,
      refresh_token: refresh,
      scope,
      ...(scope.split(" ").includes("openid") ? { id_token: fakeJwt({ iss: stub.issuer, aud: stub.clientId, sub: stub.user.sub, exp: now + 300, iat: now, nonce: stub.badNonce ? "outro" : nonce }) } : {}),
    };
  };

  const json = (res: import("node:http").ServerResponse, status: number, value: unknown) => {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(value));
  };
  const oauthError = (res: import("node:http").ServerResponse, error: string, status = 400) => json(res, status, { error, error_description: error });

  server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", stub.issuer);
    const path = url.pathname.replace(/^\/t\/teste/, "");
    if (req.method === "GET" && path === "/.well-known/openid-configuration") {
      return json(res, 200, {
        issuer: stub.issuer,
        authorization_endpoint: `${stub.issuer}/authorize`,
        token_endpoint: `${stub.issuer}/token`,
        jwks_uri: `${stub.issuer}/jwks`,
        ...(stub.noRevocation ? {} : { revocation_endpoint: `${stub.issuer}/revoke` }),
        code_challenge_methods_supported: ["S256"],
        scopes_supported: ["openid", "profile", "email", "offline_access"],
      });
    }
    if (req.method === "GET" && path === "/authorize") {
      const q = url.searchParams;
      stub.authorizeRequests.push(q);
      const redirect = q.get("redirect_uri") ?? "";
      const target = new URL(redirect);
      if (q.get("client_id") !== stub.clientId || target.hostname !== "127.0.0.1" || target.pathname !== "/callback" || q.get("code_challenge_method") !== "S256" || q.get("response_type") !== "code") {
        res.writeHead(400);
        return res.end("pedido inválido");
      }
      if (stub.deny) {
        target.searchParams.set("error", "access_denied");
      } else {
        const code = `code-${++seq}`;
        codes.set(code, { challenge: q.get("code_challenge") ?? "", redirectUri: redirect, nonce: q.get("nonce") ?? "", scope: q.get("scope") ?? "" });
        target.searchParams.set("code", code);
      }
      target.searchParams.set("state", q.get("state") ?? "");
      res.writeHead(302, { Location: target.toString() });
      return res.end();
    }
    if (req.method === "POST" && path === "/token") {
      const form = new URLSearchParams(await body(req));
      stub.tokenRequests.push(form);
      if (stub.tokenDelayMs) await new Promise((r) => setTimeout(r, stub.tokenDelayMs));
      if (form.get("client_id") !== stub.clientId || form.has("client_secret")) return oauthError(res, "invalid_client", 401);
      if (form.get("grant_type") === "authorization_code") {
        const entry = codes.get(form.get("code") ?? "");
        codes.delete(form.get("code") ?? "");
        if (!entry || entry.redirectUri !== form.get("redirect_uri")) return oauthError(res, "invalid_grant");
        const challenge = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
        if (challenge !== entry.challenge) return oauthError(res, "invalid_grant");
        return json(res, 200, issue(entry.scope, entry.nonce));
      }
      if (form.get("grant_type") === "refresh_token") {
        const token = form.get("refresh_token") ?? "";
        if (used.has(token)) {
          // Reuso de um refresh já rotacionado: revoga a família inteira.
          stub.active.clear();
          return oauthError(res, "invalid_grant");
        }
        if (!stub.active.has(token)) return oauthError(res, "invalid_grant");
        stub.active.delete(token);
        used.add(token);
        return json(res, 200, issue("openid email profile offline_access"));
      }
      return oauthError(res, "unsupported_grant_type");
    }
    if (req.method === "POST" && path === "/revoke") {
      const form = new URLSearchParams(await body(req));
      stub.revoked.push(form);
      stub.active.delete(form.get("token") ?? "");
      res.writeHead(200);
      return res.end();
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  stub.issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}/t/teste`;
  return stub;
}

/** "Navegador" dos testes: segue o redirecionamento do /authorize até o servidor local. */
export async function fakeBrowser(url: string): Promise<Response> {
  return fetch(url, { redirect: "follow" });
}
