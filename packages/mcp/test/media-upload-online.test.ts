/**
 * Upload de imagem no conector online:
 * 1) `media_prepare_upload` + upload direto (`storageId` em `media_upload`);
 * 2) link temporário no navegador (`GET/POST /mcp/upload` + ticket RS256).
 */
import { describe, expect, it, vi } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { handleUploadGet, handleUploadPost } from "../src/convex/index";
import {
  connectorRpc,
  mintUploadTicket,
  mintUserToken,
  remoteRpc,
  verifyUploadTicket,
  type RemoteCall,
} from "../src/convex/node";
import { READ_SCOPE, WRITE_SCOPE } from "../src/convex/shared";
import { seedSettings, setup, TestClient, userAs } from "./backend";

const { privateKey: rsaKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PEM = rsaKey.export({ type: "pkcs8", format: "pem" }).toString();
const SITE_URL = "https://teste-1.convex.site";
const CONVEX_URL = "https://teste-1.convex.cloud";
const ON = { plugins: { "ai-connector": true } };

// PNG 1x1 válido
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

describe("ticket de upload pelo navegador", () => {
  it("assina e valida ticket RS256 com metadados e exp de 15 min", () => {
    const now = Date.UTC(2026, 11, 10, 15, 0, 0);
    const ticket = mintUploadTicket({
      userId: "u1",
      connectionId: "c1",
      privateKey: PEM,
      issuer: SITE_URL,
      name: "capa.png",
      folder: "/blog",
      alt: { "pt-BR": "Capa do post" },
      now,
    });
    const payload = verifyUploadTicket(ticket, { privateKey: PEM, issuer: SITE_URL, now: now + 60_000 });
    expect(payload).toMatchObject({
      sub: "u1",
      connectionId: "c1",
      iss: SITE_URL,
      aud: "rubrica-mcp-upload",
      name: "capa.png",
      folder: "/blog",
      alt: { "pt-BR": "Capa do post" },
    });
    expect(payload.exp - payload.iat).toBe(900);
  });

  it("recusa ticket expirado, adulterado ou com audience errada (ex.: token de sessão)", () => {
    const now = Date.UTC(2026, 11, 10, 15, 0, 0);
    const ticket = mintUploadTicket({ userId: "u1", connectionId: "c1", privateKey: PEM, issuer: SITE_URL, now });
    expect(() => verifyUploadTicket(ticket, { privateKey: PEM, issuer: SITE_URL, now: now + 16 * 60_000 })).toThrow(/expirou/);
    expect(() => verifyUploadTicket(`${ticket.slice(0, -4)}AAAA`, { privateKey: PEM, issuer: SITE_URL, now })).toThrow(/inválido/);
    const sessionToken = mintUserToken({ userId: "u1", connectionId: "c1", privateKey: PEM, issuer: SITE_URL, now });
    expect(() => verifyUploadTicket(sessionToken, { privateKey: PEM, issuer: SITE_URL, now })).toThrow(/inválido/);
  });
});

describe("media_prepare_upload e media_upload com storageId", () => {
  async function makeConnector(scopes: string[] = [READ_SCOPE, WRITE_SCOPE]) {
    const t = setup();
    await seedSettings(t, ON);
    const user = await userAs(t, "admin");
    const client = new TestClient(user, t);
    const rpc = async (method: string, params: Record<string, unknown> = {}) => {
      const call: RemoteCall = { userId: "u1", connectionId: "c1", scopes, method, params };
      return JSON.parse(await remoteRpc(call, { client, convexUrl: CONVEX_URL, siteUrl: SITE_URL, privateKey: PEM })) as {
        result?: any;
        error?: { code: number; message: string };
      };
    };
    const tool = async (name: string, args: Record<string, unknown> = {}) => {
      const { result } = await rpc("tools/call", { name, arguments: args });
      return { isError: !!result.isError, data: JSON.parse(result.content[0].text as string) };
    };
    return { t, client, rpc, tool };
  }

  it("conexão só leitura não vê nem pode chamar media_prepare_upload", async () => {
    const { rpc, tool } = await makeConnector([READ_SCOPE]);
    const names = ((await rpc("tools/list")).result.tools as { name: string }[]).map((x) => x.name);
    expect(names).not.toContain("media_prepare_upload");
    const res = await tool("media_prepare_upload");
    expect(res.isError).toBe(true);
  });

  it("gera uploadUrl, comando curl e browserUrl assinado no conector online", async () => {
    const { tool } = await makeConnector();
    const res = await tool("media_prepare_upload", { name: "capa.png", folder: "/blog", alt: { "pt-BR": "Capa" } });
    expect(res.isError).toBe(false);
    expect(typeof res.data.uploadUrl).toBe("string");
    expect(res.data.curl).toContain(res.data.uploadUrl);
    expect(res.data.browserUrl).toMatch(/^https:\/\/teste-1\.convex\.site\/mcp\/upload\?t=/);
    expect(res.data.expiresInMinutes).toBe(15);

    const ticket = new URL(res.data.browserUrl).searchParams.get("t")!;
    const claims = verifyUploadTicket(ticket, { privateKey: PEM, issuer: SITE_URL });
    expect(claims).toMatchObject({ sub: "u1", connectionId: "c1", name: "capa.png", folder: "/blog", alt: { "pt-BR": "Capa" } });
  });

  it("media_upload aceita storageId com prévia (dryRun) e gravação real", async () => {
    const { t, client, tool } = await makeConnector();
    const storageId = await t.run(async (ctx) => ctx.storage.store(new Blob([TINY_PNG], { type: "image/png" })));

    const preview = await tool("media_upload", {
      storageId,
      name: "capa.png",
      folder: "/blog",
      alt: { "pt-BR": "Capa do post" },
      width: 1200,
      height: 630,
    });
    expect(preview.isError).toBe(false);
    expect(preview.data.applied).toBe(false);
    expect(preview.data.storageId).toBe(storageId);
    expect(client.writes()).toEqual([]);

    const saved = await tool("media_upload", {
      storageId,
      name: "capa.png",
      folder: "/blog",
      alt: { "pt-BR": "Capa do post" },
      width: 1200,
      height: 630,
      dryRun: false,
    });
    expect(saved.isError).toBe(false);
    expect(saved.data.applied).toBe(true);
    expect(saved.data.result.image).toMatchObject({ storageId, width: 1200, height: 630, alt: { "pt-BR": "Capa do post" } });
  });
});

describe("rotas HTTP /mcp/upload (GET e POST)", () => {
  async function setupHttp(opts: { connectorOn?: boolean; gatekeyDenied?: string } = {}) {
    const t = setup();
    await seedSettings(t, opts.connectorOn === false ? {} : ON);
    const user = await userAs(t, "admin");
    const client = new TestClient(user, t);
    const deleted: string[] = [];
    const stored: string[] = [];

    const ctx = {
      runAction: async (_ref: unknown, args: { method: string; params?: string; userId: string; connectionId: string; scopes: string[] }) => {
        const innerCtx = {
          runAction: async () => (opts.gatekeyDenied ? { denied: opts.gatekeyDenied } : { role: "admin" }),
        };
        return connectorRpc(
          innerCtx as never,
          {
            userId: args.userId,
            connectionId: args.connectionId,
            scopes: args.scopes,
            method: args.method,
            params: args.params ? (JSON.parse(args.params) as Record<string, unknown>) : {},
          },
          { client, convexUrl: CONVEX_URL, siteUrl: SITE_URL, privateKey: PEM },
          opts.gatekeyDenied ? { RUBRICA_AUTH: "gatekey" } : {},
        );
      },
      storage: {
        store: vi.fn(async (blob: Blob) => {
          const id = await t.run(async (c) => c.storage.store(blob));
          stored.push(id);
          return id;
        }),
        delete: vi.fn(async (id: string) => {
          deleted.push(id);
          await t.run(async (c) => c.storage.delete(id as never));
        }),
      },
    };

    const ticket = mintUploadTicket({
      userId: "u1",
      connectionId: "c1",
      privateKey: PEM,
      issuer: SITE_URL,
      name: "capa.png",
      folder: "/blog",
      alt: { "pt-BR": "Capa" },
    });
    return { t, ctx, ticket, stored, deleted };
  }

  it("GET /mcp/upload sem ticket devolve 400 e com ticket inválido devolve 401", async () => {
    const { ctx } = await setupHttp();
    const missing = await handleUploadGet(ctx as never, new Request(`${SITE_URL}/mcp/upload`));
    expect(missing.status).toBe(400);
    expect(await missing.text()).toContain("incompleto");

    const bad = await handleUploadGet(ctx as never, new Request(`${SITE_URL}/mcp/upload?t=invalido`));
    expect(bad.status).toBe(401);
    expect(bad.headers.get("Cache-Control")).toBe("no-store");
  });

  it("GET /mcp/upload com ticket válido devolve página HTML com headers de segurança", async () => {
    const { ctx, ticket } = await setupHttp();
    const res = await handleUploadGet(ctx as never, new Request(`${SITE_URL}/mcp/upload?t=${encodeURIComponent(ticket)}`));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
    const html = await res.text();
    expect(html).toContain("capa.png");
    expect(html).toContain("/blog");
    expect(html).toContain("Capa");
  });

  it("POST /mcp/upload recusa tipo não-imagem (415) e ticket inválido (401) sem gravar no storage", async () => {
    const { ctx, ticket, stored } = await setupHttp();
    const wrongType = await handleUploadPost(
      ctx as never,
      new Request(`${SITE_URL}/mcp/upload`, {
        method: "POST",
        headers: { Authorization: `Bearer ${ticket}`, "Content-Type": "text/plain" },
        body: "oi",
      }),
    );
    expect(wrongType.status).toBe(415);

    const badTicket = await handleUploadPost(
      ctx as never,
      new Request(`${SITE_URL}/mcp/upload`, {
        method: "POST",
        headers: { Authorization: "Bearer invalido", "Content-Type": "image/png" },
        body: TINY_PNG,
      }),
    );
    expect(badTicket.status).toBe(401);
    expect(stored).toEqual([]);
  });

  it("POST /mcp/upload com ticket válido grava a imagem na biblioteca e devolve image", async () => {
    const { ctx, ticket, stored } = await setupHttp();
    const res = await handleUploadPost(
      ctx as never,
      new Request(`${SITE_URL}/mcp/upload`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ticket}`,
          "Content-Type": "image/png",
          "X-File-Name": encodeURIComponent("capa-final.png"),
          "X-Folder": encodeURIComponent("/blog"),
          "X-Width": "1",
          "X-Height": "1",
        },
        body: TINY_PNG,
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.ok).toBe(true);
    expect(body.name).toBe("capa-final.png");
    expect(body.folder).toBe("/blog");
    expect(body.image).toMatchObject({ storageId: stored[0], width: 1, height: 1, alt: { "pt-BR": "Capa" } });
  });

  it("POST /mcp/upload recusa quando plugin está desligado ou GateKey negou acesso", async () => {
    const off = await setupHttp({ connectorOn: false });
    const resOff = await handleUploadPost(
      off.ctx as never,
      new Request(`${SITE_URL}/mcp/upload`, {
        method: "POST",
        headers: { Authorization: `Bearer ${off.ticket}`, "Content-Type": "image/png" },
        body: TINY_PNG,
      }),
    );
    expect(resOff.status).toBe(401);
    expect(off.stored).toEqual([]);

    const denied = await setupHttp({ gatekeyDenied: "Acesso suspenso" });
    const resDenied = await handleUploadPost(
      denied.ctx as never,
      new Request(`${SITE_URL}/mcp/upload`, {
        method: "POST",
        headers: { Authorization: `Bearer ${denied.ticket}`, "Content-Type": "image/png" },
        body: TINY_PNG,
      }),
    );
    expect(resDenied.status).toBe(401);
    expect(denied.stored).toEqual([]);
  });

  it("POST /mcp/upload limpa o blob órfão se o save falhar (ex.: pasta inválida)", async () => {
    const { ctx, ticket, stored, deleted } = await setupHttp();
    const res = await handleUploadPost(
      ctx as never,
      new Request(`${SITE_URL}/mcp/upload`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ticket}`,
          "Content-Type": "image/png",
          "X-Folder": encodeURIComponent("/a/b/c/d/e/f/g/h"),
        },
        body: TINY_PNG,
      }),
    );
    expect(res.status).toBe(400);
    expect(stored.length).toBe(1);
    expect(deleted).toEqual(stored);
  });
});
