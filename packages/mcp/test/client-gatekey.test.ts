import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthManager, ConvexClient } from "../src/client";
import { SessionStore, type Session } from "../src/session";
import { fakeJwt, startGateKeyStub, type GateKeyStub } from "./gatekeyStub";

const URL_ = "https://teste-1.convex.cloud";
const now = () => Math.floor(Date.now() / 1000);

function store() {
  return new SessionStore(join(mkdtempSync(join(tmpdir(), "rubrica-mcp-gk-")), "s.json"));
}

function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

/** Passa para o GateKey falso o que não é do Convex. */
function routed(convex: (path: string, body: { path: string; args: unknown }, auth: string | null) => Response | Promise<Response>) {
  return vi.fn(async (input: string, init?: RequestInit) => {
    if (input.startsWith(URL_)) {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      return convex(input, JSON.parse(String(init?.body ?? "{}")), headers.Authorization ?? null);
    }
    return fetch(input, init);
  });
}

describe("sessão do GateKey", () => {
  let stub: GateKeyStub;
  beforeEach(async () => {
    stub = await startGateKeyStub();
  });
  afterEach(() => stub.close());

  function gkSession(st: SessionStore, refreshToken: string, expIn: number): Session {
    const s: Session = { authMode: "gatekey", convexUrl: URL_, email: "ana@exemplo.dev", issuer: stub.issuer, clientId: stub.clientId, token: fakeJwt({ exp: now() + expIn, jti: Math.random() }), refreshToken, savedAt: 0 };
    st.write(s);
    return s;
  }
  /** Um refresh token que o GateKey falso considera válido. */
  function liveRefresh(): string {
    const r = `rt-vivo-${Math.random()}`;
    stub.active.add(r);
    return r;
  }

  it("authConfig lê a query pública sem token; backend antigo (sem a função) é modo senha", async () => {
    const config = { mode: "gatekey", issuer: stub.issuer, clientId: stub.clientId, accountUrl: "https://x/conta" };
    const f = routed((_u, b, auth) => (b.path === "rubrica/users:authConfig" && !auth ? reply({ status: "success", value: config }) : reply({ status: "error", errorMessage: "?" })));
    expect(await new AuthManager(URL_, store(), f as never).authConfig()).toEqual(config);
    const old = async () => reply({ status: "error", errorMessage: "Could not find public function for 'rubrica/users:authConfig'" });
    expect(await new AuthManager(URL_, store(), old as never).authConfig()).toEqual({ mode: "password" });
  });

  it("guarda só o necessário, com permissão 600", () => {
    const st = store();
    const auth = new AuthManager(URL_, st);
    const token = fakeJwt({ exp: now() + 300, sub: "gk-ana", profile: { email: "Ana@Exemplo.dev" } });
    const s = auth.saveGateKey({ accessToken: token, refreshToken: "rt-1" }, { issuer: stub.issuer, clientId: stub.clientId });
    expect(s).toMatchObject({ authMode: "gatekey", email: "ana@exemplo.dev" });
    expect(Object.keys(JSON.parse(readFileSync(st.path, "utf8"))).sort()).toEqual(["authMode", "clientId", "convexUrl", "email", "issuer", "refreshToken", "savedAt", "token"]);
    expect(statSync(st.path).mode & 0o777).toBe(0o600);
    expect(auth.authMode()).toBe("gatekey");
  });

  it("renova pelo /token do GateKey (não pelo Convex Auth) e grava o refresh rotacionado", async () => {
    const st = store();
    const r1 = liveRefresh();
    const old = gkSession(st, r1, 10);
    const f = routed(() => reply({ status: "error", errorMessage: "não devia chamar o Convex" }));
    const auth = new AuthManager(URL_, st, f as never);
    const token = await auth.token();
    expect(token).not.toBe(old.token);
    const saved = st.read()!;
    expect(saved).toMatchObject({ authMode: "gatekey", issuer: stub.issuer, clientId: stub.clientId, token });
    expect(saved.refreshToken).not.toBe(r1);
    expect(f.mock.calls.some(([u]) => String(u).startsWith(URL_))).toBe(false);
    const form = stub.tokenRequests.at(-1)!;
    expect(form.get("grant_type")).toBe("refresh_token");
    expect(form.get("refresh_token")).toBe(r1);
  });

  it("chamadas simultâneas no mesmo processo renovam uma vez só", async () => {
    const st = store();
    gkSession(st, liveRefresh(), 5);
    stub.tokenDelayMs = 50;
    const auth = new AuthManager(URL_, st);
    const [a, b, c] = await Promise.all([auth.token(), auth.token(), auth.token()]);
    expect(new Set([a, b, c]).size).toBe(1);
    expect(stub.tokenRequests).toHaveLength(1);
  });

  it("dois processos (dois AuthManager no mesmo arquivo) não reusam o refresh: um renova, o outro relê", async () => {
    const st = store();
    gkSession(st, liveRefresh(), 5);
    stub.tokenDelayMs = 80;
    const one = new AuthManager(URL_, new SessionStore(st.path));
    const two = new AuthManager(URL_, new SessionStore(st.path));
    const [a, b] = await Promise.all([one.token(), two.token()]);
    expect(a).toBe(b);
    expect(stub.tokenRequests).toHaveLength(1);
    expect(stub.active.has(st.read()!.refreshToken)).toBe(true);
  });

  it("outro processo já renovou: relê o arquivo e não chama o GateKey", async () => {
    const st = store();
    const old = gkSession(st, liveRefresh(), 3600);
    const auth = new AuthManager(URL_, st);
    expect(await auth.token()).toBe(old.token); // o Convex recusa este depois
    const fresh = gkSession(new SessionStore(st.path), liveRefresh(), 3600);
    expect(await auth.token(true)).toBe(fresh.token);
    expect(stub.tokenRequests).toHaveLength(0);
  });

  it("invalid_grant apaga a sessão e pede o login de novo", async () => {
    const st = store();
    gkSession(st, "rt-revogado", 5);
    const auth = new AuthManager(URL_, st);
    await expect(auth.token()).rejects.toThrow(/rubrica mcp login/);
    expect(st.read()).toBeNull();
  });

  it("falha de rede no GateKey mantém a sessão", async () => {
    const st = store();
    const s = gkSession(st, liveRefresh(), 5);
    const f = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    });
    await expect(new AuthManager(URL_, st, f as never).token()).rejects.toThrow(/rede/);
    expect(st.read()?.refreshToken).toBe(s.refreshToken);
  });

  it("ConvexClient usa o access token do GateKey como Bearer e renova depois de um 401", async () => {
    const st = store();
    const s = gkSession(st, liveRefresh(), 3600);
    const seen: (string | null)[] = [];
    const f = routed((_u, _b, auth) => {
      seen.push(auth);
      return seen.length === 1 ? reply({ status: "error", errorMessage: "Não autenticado" }, 401) : reply({ status: "success", value: 1 });
    });
    const auth = new AuthManager(URL_, st, f as never);
    expect(await new ConvexClient(auth, f as never).query("rubrica/users:me")).toBe(1);
    expect(seen[0]).toBe(`Bearer ${s.token}`);
    expect(seen[1]).not.toBe(seen[0]);
    expect(stub.tokenRequests).toHaveLength(1);
  });

  it("logout revoga o refresh no GateKey (melhor esforço), apaga o arquivo e não chama o Convex Auth", async () => {
    const st = store();
    const s = gkSession(st, liveRefresh(), 3600);
    const f = routed(() => reply({ status: "error", errorMessage: "não devia chamar o Convex" }));
    expect(await new AuthManager(URL_, st, f as never).signOut()).toBe(true);
    expect(stub.revoked.map((r) => r.get("token"))).toEqual([s.refreshToken]);
    expect(st.read()).toBeNull();
    expect(f.mock.calls.some(([u]) => String(u).startsWith(URL_))).toBe(false);
    // GateKey fora do ar: a sessão local sai do mesmo jeito
    gkSession(st, "x", 3600);
    await stub.close();
    expect(await new AuthManager(URL_, st).signOut()).toBe(true);
    expect(st.read()).toBeNull();
    stub = await startGateKeyStub();
  });

  it("sessão antiga (sem authMode) continua sendo de senha", () => {
    const st = store();
    st.write({ convexUrl: URL_, email: "a@b.dev", token: fakeJwt({ exp: now() + 3600 }), refreshToken: "r", savedAt: 0 });
    expect(new AuthManager(URL_, st).authMode()).toBe("password");
  });
});
