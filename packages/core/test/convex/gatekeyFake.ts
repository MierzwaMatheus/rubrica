/**
 * GateKey de mentira para os testes do modo gatekey: chaves RS256 de verdade (JWKS e
 * logout_token assinados com `jose`), `/token` com client_credentials e a Management API
 * (`/api/v1/grants`, `/users/:id/suspend|reactivate`, `/invites`) num `fetch` trocado.
 */
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { vi } from "vitest";
import type { Role } from "../../src/convex/lib/roles";
import type { T } from "./_setup";

export const ISSUER = "https://auth.exemplo.dev/t/mmlo";
export const CLIENT_ID = "rubrica-site";
export const SERVER_SECRET = "segredo-de-servidor";

export const GK_ENV = {
  RUBRICA_AUTH: "gatekey",
  GATEKEY_ISSUER: ISSUER,
  GATEKEY_CLIENT_ID: CLIENT_ID,
  GATEKEY_SERVER_SECRET: SERVER_SECRET,
  CONVEX_SITE_URL: "https://teste-1.convex.site",
} as const;

const { privateKey, publicKey } = await generateKeyPair("RS256", { extractable: true });
const KID = "chave-teste";
const jwks = { keys: [{ ...(await exportJWK(publicKey)), kid: KID, alg: "RS256", use: "sig" }] };

export interface FakeUser {
  email: string;
  name?: string;
  /** Perfil no app (null = sem grant aqui). */
  profile: string | null;
  suspended?: boolean;
}

export interface FakeInvite {
  id: string;
  email: string;
  profile: string;
  name?: string;
  expiresAt: number;
}

export interface Call {
  method: string;
  path: string;
  query: Record<string, string>;
  body: unknown;
}

export interface FakeGateKey {
  users: Map<string, FakeUser>;
  invites: FakeInvite[];
  calls: Call[];
  tokenRequests: number;
  /** Próxima chamada da API responde com este erro. */
  failNext: { status: number; code: string; message?: string } | null;
  restore: () => void;
}

const json = (body: unknown, status = 200) => Response.json(body, { status });
const apiError = (status: number, code: string, message = code) => json({ error: { code, message } }, status);

/** Liga o modo gatekey (variáveis) e troca o `fetch`. Chame `restore()` no fim do teste. */
export function installFakeGateKey(env: Record<string, string> = GK_ENV): FakeGateKey {
  const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  const realFetch = globalThis.fetch;
  let tokenSeq = 0;
  const issued = new Set<string>();
  let inviteSeq = 0;

  const state: FakeGateKey = {
    users: new Map(),
    invites: [],
    calls: [],
    tokenRequests: 0,
    failNext: null,
    restore: () => {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      vi.unstubAllGlobals();
    },
  };

  const activeRoots = () => [...state.users.values()].filter((u) => u.profile === "root" && !u.suspended).length;
  const isLastRoot = (id: string) => {
    const u = state.users.get(id);
    return !!u && u.profile === "root" && !u.suspended && activeRoots() <= 1;
  };
  const row = (userId: string, u: FakeUser) => ({
    userId,
    email: u.email,
    suspended: !!u.suspended,
    grants: u.profile ? [{ id: `g-${userId}`, profile: u.profile, scopes: [], modifiers: [], dimensions: [] }] : [],
  });

  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== new URL(ISSUER).origin) return realFetch(input as never, init);
    const path = url.pathname.replace(new URL(ISSUER).pathname, "");
    const method = (init?.method ?? "GET").toUpperCase();

    if (path === "/jwks") return json(jwks);

    if (path === "/token" && method === "POST") {
      state.tokenRequests++;
      const auth = new Headers(init?.headers).get("authorization") ?? "";
      const form = new URLSearchParams(String(init?.body ?? ""));
      if (auth !== `Basic ${btoa(`${CLIENT_ID}:${SERVER_SECRET}`)}` || form.get("grant_type") !== "client_credentials") {
        return json({ error: "invalid_client" }, 401);
      }
      const token = `tk-${++tokenSeq}`;
      issued.add(token);
      return json({ access_token: token, token_type: "Bearer", expires_in: 300, scope: form.get("scope") });
    }

    if (!path.startsWith("/api/v1/")) return new Response("not found", { status: 404 });
    const bearer = (new Headers(init?.headers).get("authorization") ?? "").replace(/^Bearer /, "");
    if (!issued.has(bearer)) return apiError(401, "unauthorized");
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const api = path.slice("/api/v1".length);
    state.calls.push({ method, path: api, query: Object.fromEntries(url.searchParams), body });
    if (state.failNext) {
      const { status, code, message } = state.failNext;
      state.failNext = null;
      return apiError(status, code, message);
    }

    if (api === "/grants" && method === "GET") {
      const only = url.searchParams.get("userId");
      const limit = Number(url.searchParams.get("limit") ?? 50);
      const start = Number(url.searchParams.get("cursor") ?? 0);
      const all = [...state.users.entries()].filter(([id, u]) => u.profile && (!only || id === only));
      const page = all.slice(start, start + limit).map(([id, u]) => row(id, u));
      return json({ data: page, nextCursor: start + limit < all.length ? String(start + limit) : null });
    }

    let m = /^\/grants\/users\/([^/]+)$/.exec(api);
    if (m && method === "PUT") {
      const id = decodeURIComponent(m[1]!);
      const u = state.users.get(id);
      if (!u) return apiError(404, "not_found");
      const grants = (body as { grants: { profile: string }[] }).grants;
      if (grants.length > 1) return apiError(409, "exclusive_conflict");
      const next = grants[0]?.profile ?? null;
      if (next !== "root" && isLastRoot(id)) return apiError(409, "last_holder", "último root");
      u.profile = next;
      return json({ data: row(id, u) });
    }

    m = /^\/users\/([^/]+)\/(suspend|reactivate)$/.exec(api);
    if (m && method === "POST") {
      const id = decodeURIComponent(m[1]!);
      const u = state.users.get(id);
      if (!u) return apiError(404, "not_found");
      if (m[2] === "suspend") {
        if (isLastRoot(id)) return apiError(409, "last_holder");
        u.suspended = true;
      } else u.suspended = false;
      return json({ data: { userId: id, suspended: !!u.suspended } });
    }

    if (api === "/invites" && method === "POST") {
      const { email, profile, name } = body as { email: string; profile: string; name?: string };
      const existing = [...state.users.entries()].find(([, u]) => u.email.toLowerCase() === email.toLowerCase());
      if (existing) {
        existing[1].profile = profile;
        return json({ data: { status: "granted", userId: existing[0] } }, 201);
      }
      const invite = { id: `inv-${++inviteSeq}`, email, profile, ...(name ? { name } : {}), expiresAt: Date.now() + 7 * 86400_000 };
      state.invites.push(invite);
      return json({ data: { status: "pending", ...invite, emailSent: true } }, 201);
    }

    if (api === "/invites" && method === "GET") {
      return json({ data: state.invites.map(({ id, email, profile, expiresAt }) => ({ id, email, profile, expiresAt })), nextCursor: null });
    }

    m = /^\/invites\/([^/]+)$/.exec(api);
    if (m && method === "DELETE") {
      const id = decodeURIComponent(m[1]!);
      const i = state.invites.findIndex((x) => x.id === id);
      if (i < 0) return apiError(404, "not_found");
      state.invites.splice(i, 1);
      return json({ data: { id, status: "revoked" } });
    }

    return apiError(404, "not_found");
  });

  return state;
}

/** Cliente logado com um access token do GateKey (as claims como o Convex entrega). */
export function gk(
  t: T,
  sub: string,
  opts: { email?: string; profiles?: string[]; gv?: number; name?: string; issuer?: string } = {},
) {
  const { email = `${sub}@exemplo.dev`, profiles = [], gv = 1, name, issuer = ISSUER } = opts;
  return t.withIdentity({
    issuer,
    subject: sub,
    gv,
    access: { profiles, scopes: [], modifiers: [] },
    roles: profiles,
    grants: profiles.map((profile) => ({ profile, scopes: [], modifiers: [], dimensions: {} })),
    profile: { email, email_verified: true, ...(name ? { name } : {}) },
  } as never);
}

/** Pessoa do GateKey já ligada a um usuário do Rubrica (como depois do primeiro login). */
export async function linked(t: T, sub: string, role: Role | null, opts: { email?: string; name?: string } = {}) {
  const email = opts.email ?? `${sub}@exemplo.dev`;
  const userId = await t.run(async (ctx) => {
    const id = await ctx.db.insert("users", { email, name: opts.name ?? sub });
    await ctx.db.insert("gatekeyAccounts", { sub, userId: id, linkedAt: Date.now() });
    return id;
  });
  return Object.assign(gk(t, sub, { email, profiles: role ? [role] : [] }), { userId, sub });
}

/** `logout_token` do back-channel logout, assinado com a chave do JWKS. */
export async function logoutToken(claims: { sub: string; gv: number; aud?: string; iss?: string; typ?: string }) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ gv: claims.gv, events: { "http://schemas.openid.net/event/backchannel-logout": {} } })
    .setProtectedHeader({ alg: "RS256", kid: KID, typ: claims.typ ?? "logout+jwt" })
    .setIssuer(claims.iss ?? ISSUER)
    .setAudience(claims.aud ?? CLIENT_ID)
    .setSubject(claims.sub)
    .setIssuedAt(now)
    .setExpirationTime(now + 120)
    .setJti(`jti-${Math.random().toString(36).slice(2)}`)
    .sign(privateKey);
}
