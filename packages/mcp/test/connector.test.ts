/**
 * Conector online (`@rubrica/mcp/convex/node`): o token do usuário e as regras de acesso
 * (plugin, escopo, papel, prévia) com as funções reais do núcleo no convex-test.
 */
import { describe, expect, it } from "vitest";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { connectorRpc, mintUserToken, remoteRpc, type RemoteCall } from "../src/convex/node";
import { READ_SCOPE, WRITE_SCOPE } from "../src/convex/shared";
import type { Role } from "@rubrica/core/convex/roles";
import { seedSettings, setup, TestClient, userAs, type T } from "./backend";

describe("token do usuário da conexão", () => {
  it("é um JWT RS256 válido, de 5 minutos, com a conexão no sub e via mcp", () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const now = Date.UTC(2026, 11, 7, 12);
    const token = mintUserToken({ userId: "u1", connectionId: "c9", privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(), issuer: "https://x.convex.site", now });
    const [header, payload, signature] = token.split(".");
    const ok = createVerify("RSA-SHA256").update(`${header}.${payload}`).verify(publicKey, Buffer.from(signature!, "base64url"));
    expect(ok).toBe(true);
    expect(JSON.parse(Buffer.from(header!, "base64url").toString())).toEqual({ alg: "RS256", typ: "JWT" });
    const claims = JSON.parse(Buffer.from(payload!, "base64url").toString());
    expect(claims).toMatchObject({ sub: "u1|mcp-c9", iss: "https://x.convex.site", aud: "convex", via: "mcp" });
    expect(claims.exp - claims.iat).toBe(300);
    expect(claims.iat).toBe(now / 1000);
  });

  it("aceita a chave gravada com espaços no lugar das quebras (formato do Convex Auth)", () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const spaced = privateKey.export({ type: "pkcs8", format: "pem" }).toString().trimEnd().replace(/\n/g, " ");
    const token = mintUserToken({ userId: "u1", connectionId: "c9", privateKey: spaced, issuer: "https://x.convex.site" });
    const [header, payload, signature] = token.split(".");
    expect(createVerify("RSA-SHA256").update(`${header}.${payload}`).verify(publicKey, Buffer.from(signature!, "base64url"))).toBe(true);
  });
});

async function connector(t: T, role: Role | null, scopes: string[] = [READ_SCOPE, WRITE_SCOPE]) {
  const user = await userAs(t, role);
  const client = new TestClient(user, t);
  const rpc = async (method: string, params: Record<string, unknown> = {}) => {
    const call: RemoteCall = { userId: "u", connectionId: "c", scopes, method, params };
    return JSON.parse(await remoteRpc(call, { client, convexUrl: "https://teste-1.convex.cloud" })) as { result?: any; error?: { code: number; message: string } };
  };
  const tool = async (name: string, args: Record<string, unknown> = {}) => {
    const { result } = await rpc("tools/call", { name, arguments: args });
    return { isError: !!result.isError, text: result.content[0].text as string };
  };
  const names = async () => ((await rpc("tools/list")).result.tools as { name: string }[]).map((x) => x.name);
  return { client, rpc, tool, names };
}

const ON = { plugins: { "ai-connector": true } };

describe("conector online", () => {
  it("plugin desligado: nenhuma ferramenta e chamada recusada com o motivo", async () => {
    const t = setup();
    await seedSettings(t);
    const c = await connector(t, "root");
    expect(await c.names()).toEqual([]);
    const res = await c.tool("site_get");
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/Conector de IA/);
  });

  it("sem login e logout; whoami mostra a conexão", async () => {
    const t = setup();
    await seedSettings(t, ON);
    const c = await connector(t, "admin");
    const names = await c.names();
    expect(names).toContain("pages_list");
    expect(names).not.toContain("login");
    expect(names).not.toContain("logout");
    const me = JSON.parse((await c.tool("whoami")).text);
    expect(me.connection).toMatchObject({ canWrite: true });
    expect(me.project).toBeUndefined();
  });

  it("só leitura: ferramentas de gravação somem e são recusadas", async () => {
    const t = setup();
    await seedSettings(t, ON);
    const c = await connector(t, "root", [READ_SCOPE]);
    const names = await c.names();
    expect(names).toContain("pages_list");
    expect(names).not.toContain("pages_create");
    const res = await c.tool("pages_create", { path: "/nova", title: { "pt-BR": "Nova" }, dryRun: false });
    expect(res.isError).toBe(true);
    expect(c.client.writes()).toEqual([]);
  });

  it("o papel continua valendo: blog-editor não mexe em páginas", async () => {
    const t = setup();
    await seedSettings(t, ON);
    const c = await connector(t, "blog-editor");
    const names = await c.names();
    expect(names).toContain("posts_create");
    expect(names).not.toContain("pages_create");
  });

  it("gravação começa em prévia e só grava com dryRun false", async () => {
    const t = setup();
    await seedSettings(t, ON);
    const c = await connector(t, "root");
    const preview = await c.tool("pages_create", { path: "/nova", title: { "pt-BR": "Nova", en: "New" } });
    expect(preview.isError).toBe(false);
    expect(c.client.writes()).toEqual([]);
    const saved = await c.tool("pages_create", { path: "/nova", title: { "pt-BR": "Nova", en: "New" }, dryRun: false });
    expect(saved.isError).toBe(false);
    expect(c.client.writes().map((w) => w.path)).toContain("rubrica/pages:create");
  });

  it("método desconhecido e initialize ficam com o endpoint, não com a action", async () => {
    const t = setup();
    await seedSettings(t, ON);
    const c = await connector(t, "root");
    expect((await c.rpc("nada/existe")).error?.code).toBe(-32601);
  });
});

describe("modo gatekey: papel conferido no GateKey a cada chamada", () => {
  const GK = { RUBRICA_AUTH: "gatekey" };

  it("o token da conexão leva o papel conferido", () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const token = mintUserToken({ userId: "u1", connectionId: "c9", role: "admin", privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(), issuer: "https://x.convex.site" });
    expect(JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString())).toMatchObject({ sub: "u1|mcp-c9", via: "mcp", role: "admin" });
  });

  async function gated(env: Record<string, string>, access: unknown, role: Role | null = "root") {
    const t = setup();
    await seedSettings(t, ON);
    const client = new TestClient(await userAs(t, role), t);
    const asked: unknown[] = [];
    const ctx = { runAction: async (ref: unknown, args: unknown) => (asked.push({ ref, args }), access) };
    const rpc = async (method: string, params: Record<string, unknown> = {}) =>
      JSON.parse(await connectorRpc(ctx as never, { userId: "u1", connectionId: "c", scopes: [READ_SCOPE, WRITE_SCOPE], method, params }, { client, convexUrl: "https://teste-1.convex.cloud" }, env)) as { result?: any; error?: { code: number; message: string } };
    return { rpc, asked };
  }

  it("recusa com o motivo do GateKey, sem ferramentas", async () => {
    const { rpc, asked } = await gated(GK, { denied: "Seu acesso a este site está suspenso no GateKey" });
    expect((await rpc("tools/list")).result).toEqual({ tools: [] });
    const call = (await rpc("tools/call", { name: "site_get", arguments: {} })).result;
    expect(call.isError).toBe(true);
    expect(call.content[0].text).toMatch(/suspenso/);
    expect(asked[0]).toMatchObject({ args: { userId: "u1" } });
  });

  it("com acesso, segue para as ferramentas", async () => {
    const { rpc } = await gated(GK, { role: "root" });
    expect(((await rpc("tools/list")).result.tools as { name: string }[]).map((x) => x.name)).toContain("pages_list");
  });

  it("modo senha: não consulta o GateKey", async () => {
    const { rpc, asked } = await gated({}, null);
    expect(((await rpc("tools/list")).result.tools as { name: string }[]).length).toBeGreaterThan(0);
    expect(asked).toEqual([]);
  });
});
