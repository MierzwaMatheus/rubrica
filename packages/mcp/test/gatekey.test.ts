import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RubricaError } from "../src/client";
import {
  authorizeUrl,
  browserLogin,
  createPkce,
  discover,
  exchangeCode,
  GATEKEY_SCOPE,
  GateKeyGrantError,
  randomToken,
  refreshGateKey,
  revokeGateKey,
  startCallbackServer,
} from "../src/gatekey";
import { fakeBrowser, startGateKeyStub, type GateKeyStub } from "./gatekeyStub";

describe("PKCE e state", () => {
  it("verifier com 43 a 128 caracteres sem reserva e challenge S256", () => {
    const { verifier, challenge, method } = createPkce();
    expect(verifier).toMatch(/^[A-Za-z0-9._~-]{43,128}$/);
    expect(challenge).toBe(createHash("sha256").update(verifier).digest("base64url"));
    expect(method).toBe("S256");
    expect(createPkce().verifier).not.toBe(verifier);
  });

  it("state e nonce aleatórios, em base64url", () => {
    const a = randomToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{32,}$/);
    expect(randomToken()).not.toBe(a);
  });

  it("escopo pede o refresh token (offline_access)", () => {
    expect(GATEKEY_SCOPE.split(" ").sort()).toEqual(["email", "offline_access", "openid", "profile"]);
  });

  it("monta o pedido de autorização com PKCE, state e nonce", () => {
    const url = new URL(
      authorizeUrl(
        { issuer: "https://auth.exemplo.dev/t/x", authorization_endpoint: "https://auth.exemplo.dev/t/x/authorize", token_endpoint: "https://auth.exemplo.dev/t/x/token" },
        { clientId: "app", redirectUri: "http://127.0.0.1:5000/callback", challenge: "ch", state: "st", nonce: "no" },
      ),
    );
    expect(url.origin + url.pathname).toBe("https://auth.exemplo.dev/t/x/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: "code",
      client_id: "app",
      redirect_uri: "http://127.0.0.1:5000/callback",
      scope: GATEKEY_SCOPE,
      code_challenge: "ch",
      code_challenge_method: "S256",
      state: "st",
      nonce: "no",
    });
  });
});

describe("servidor local do callback", () => {
  it("escuta em 127.0.0.1 numa porta livre, ignora state errado e entrega o code com o state certo", async () => {
    const cb = await startCallbackServer({ state: "certo", timeoutMs: 5000 });
    expect(cb.redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    expect((await fetch(cb.redirectUri.replace("/callback", "/outro"))).status).toBe(404);
    const wrong = await fetch(`${cb.redirectUri}?code=abc&state=errado`);
    expect(wrong.status).toBe(400);
    const ok = await fetch(`${cb.redirectUri}?code=abc&state=certo`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toContain("text/html");
    expect(await ok.text()).toMatch(/pode fechar/i);
    expect(await cb.code).toBe("abc");
    await cb.close();
    await expect(fetch(`${cb.redirectUri}?code=abc&state=certo`)).rejects.toThrow();
  });

  it("acesso negado no GateKey vira erro claro", async () => {
    const cb = await startCallbackServer({ state: "s", timeoutMs: 5000 });
    const caught = cb.code.catch((e: Error) => e);
    const page = await fetch(`${cb.redirectUri}?error=access_denied&state=s`);
    expect(page.status).toBe(400);
    expect(((await caught) as Error).message).toMatch(/negado/i);
    await cb.close();
  });

  it("desiste depois do tempo limite com mensagem clara", async () => {
    const cb = await startCallbackServer({ state: "s", timeoutMs: 50 });
    await expect(cb.code).rejects.toThrow(/não terminou a tempo/);
    await cb.close();
  });
});

describe("contra um GateKey falso", () => {
  let stub: GateKeyStub;
  beforeEach(async () => {
    stub = await startGateKeyStub();
  });
  afterEach(() => stub.close());

  it("discovery lê os endpoints e recusa issuer diferente ou http fora do loopback", async () => {
    const d = await discover(stub.issuer);
    expect(d.token_endpoint).toBe(`${stub.issuer}/token`);
    expect(d.revocation_endpoint).toBe(`${stub.issuer}/revoke`);
    await expect(discover(`${stub.issuer}/`)).resolves.toMatchObject({ issuer: stub.issuer });
    const other = async () => new Response(JSON.stringify({ issuer: "https://outro.dev", authorization_endpoint: "a", token_endpoint: "b" }));
    await expect(discover("https://auth.exemplo.dev/t/x", other as never)).rejects.toThrow(/issuer/);
    await expect(discover("http://auth.exemplo.dev/t/x")).rejects.toThrow(/https/);
  });

  it("login no navegador: PKCE, troca do code sem segredo e nonce conferido", async () => {
    const opened: string[] = [];
    const printed: string[] = [];
    const tokens = await browserLogin({
      issuer: stub.issuer,
      clientId: stub.clientId,
      openBrowser: async (url) => {
        opened.push(url);
        await fakeBrowser(url);
      },
      print: (line) => printed.push(line),
      timeoutMs: 5000,
    });
    expect(tokens.refreshToken).toMatch(/^rt-/);
    expect(tokens.accessToken.split(".")).toHaveLength(3);
    expect(printed.join("\n")).toContain(opened[0]);
    const auth = stub.authorizeRequests[0]!;
    expect(auth.get("scope")).toBe(GATEKEY_SCOPE);
    const exchange = stub.tokenRequests[0]!;
    expect(exchange.get("grant_type")).toBe("authorization_code");
    expect(exchange.get("redirect_uri")).toBe(auth.get("redirect_uri"));
    expect(exchange.has("client_secret")).toBe(false);
    expect(exchange.get("code_verifier")).toBeTruthy();
  });

  it("recusa id_token com nonce diferente", async () => {
    stub.badNonce = true;
    await expect(browserLogin({ issuer: stub.issuer, clientId: stub.clientId, openBrowser: async (u) => void (await fakeBrowser(u)), print: () => {}, timeoutMs: 5000 })).rejects.toThrow(/nonce/);
  });

  it("navegador que não abre não derruba o login: a URL fica impressa", async () => {
    const printed: string[] = [];
    const login = browserLogin({ issuer: stub.issuer, clientId: stub.clientId, openBrowser: async () => { throw new Error("sem navegador"); }, print: (l) => printed.push(l), timeoutMs: 5000 });
    await new Promise((r) => setTimeout(r, 100));
    const url = printed.map((l) => l.match(/https?:\/\/\S+/)?.[0]).find((u) => u?.includes("/authorize"))!;
    await fakeBrowser(url);
    await expect(login).resolves.toMatchObject({ refreshToken: expect.stringMatching(/^rt-/) });
  });

  it("refresh rotativo: o novo vale, o antigo reusado dá invalid_grant", async () => {
    const d = await discover(stub.issuer);
    const first = await exchangeViaBrowser(stub);
    const next = await refreshGateKey(d.token_endpoint, stub.clientId, first.refreshToken);
    expect(next.refreshToken).not.toBe(first.refreshToken);
    const form = stub.tokenRequests.at(-1)!;
    expect(Object.fromEntries(form)).toEqual({ grant_type: "refresh_token", client_id: stub.clientId, refresh_token: first.refreshToken });
    const reuse = await refreshGateKey(d.token_endpoint, stub.clientId, first.refreshToken).catch((e) => e);
    expect(reuse).toBeInstanceOf(GateKeyGrantError);
    expect(reuse).toBeInstanceOf(RubricaError);
    expect((reuse as GateKeyGrantError).code).toBe("invalid_grant");
  });

  it("revogação manda o refresh token com o client_id", async () => {
    const d = await discover(stub.issuer);
    const t = await exchangeViaBrowser(stub);
    expect(await revokeGateKey(d, stub.clientId, t.refreshToken)).toBe(true);
    expect(Object.fromEntries(stub.revoked[0]!)).toEqual({ token: t.refreshToken, token_type_hint: "refresh_token", client_id: stub.clientId });
    stub.noRevocation = true;
    expect(await revokeGateKey(await discover(stub.issuer), stub.clientId, "x")).toBe(false);
  });

  it("troca do code com verifier errado é recusada", async () => {
    const d = await discover(stub.issuer);
    const cb = await startCallbackServer({ state: "s", timeoutMs: 5000 });
    const pkce = createPkce();
    await fakeBrowser(authorizeUrl(d, { clientId: stub.clientId, redirectUri: cb.redirectUri, challenge: pkce.challenge, state: "s", nonce: "n" }));
    const code = await cb.code;
    await cb.close();
    await expect(exchangeCode(d, { clientId: stub.clientId, code, redirectUri: cb.redirectUri, verifier: createPkce().verifier, nonce: "n" })).rejects.toThrow(GateKeyGrantError);
  });
});

async function exchangeViaBrowser(stub: GateKeyStub) {
  return browserLogin({ issuer: stub.issuer, clientId: stub.clientId, openBrowser: async (u) => void (await fakeBrowser(u)), print: () => {}, timeoutMs: 5000 });
}
