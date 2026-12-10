/**
 * `rubrica mcp login|whoami|logout` com o site no modo gatekey, em processo (o navegador
 * é trocado por um fetch que segue o redirecionamento do GateKey falso).
 */
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { runCli } from "../src/cli";
import { jwtClaims, sessionPath } from "../src/session";
import { fakeBrowser, startGateKeyStub, type GateKeyStub } from "./gatekeyStub";

let stub: GateKeyStub;
let convex: Server;
let url: string;
let linked = false;
const calls: { path: string; auth: string | null }[] = [];

beforeAll(async () => {
  stub = await startGateKeyStub();
  convex = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const { path } = JSON.parse(raw) as { path: string };
      const auth = req.headers.authorization ?? null;
      calls.push({ path, auth });
      const ok = (value: unknown) => res.end(JSON.stringify({ status: "success", value }));
      const claims = auth ? (jwtClaims(auth.replace(/^Bearer /, "")) as { iss?: string; sub?: string; access?: { profiles?: string[] }; profile?: { email?: string } }) : null;
      const gatekeyUser = claims?.iss === stub.issuer;
      if (path === "rubrica/users:authConfig") return ok({ mode: "gatekey", issuer: stub.issuer, clientId: stub.clientId, accountUrl: "https://auth.exemplo.dev/conta" });
      if (path === "auth:signIn" || path === "auth:signOut") return res.end(JSON.stringify({ status: "error", errorMessage: "não devia ser chamado" }));
      if (!gatekeyUser) return res.end(JSON.stringify({ status: "error", errorMessage: "Não autenticado" }));
      if (path === "rubrica/users:ensureGateKeyAccount") {
        linked = true;
        return ok("u1");
      }
      if (path === "rubrica/users:me") {
        if (!linked) return ok(null);
        const roles = (claims?.access?.profiles ?? []).filter((p) => p !== "outro");
        return ok({ userId: "u1", email: claims?.profile?.email ?? null, name: "Ana", role: roles.length === 1 ? roles[0] : null, mustChangePassword: false, authMode: "gatekey" });
      }
      if (path === "rubrica/settings:get") return ok(null);
      if (path === "rubrica/settings:plugins") return ok([]);
      res.end(JSON.stringify({ status: "error", errorMessage: "Could not find public function" }));
    });
  });
  await new Promise<void>((r) => convex.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(convex.address() as AddressInfo).port}`;
});
afterAll(async () => {
  convex.close();
  await stub.close();
});

let output: string[];
beforeEach(() => {
  output = [];
  linked = false;
  calls.length = 0;
  stub.deny = false;
  stub.user.profiles = ["admin"];
  vi.spyOn(process.stderr, "write").mockImplementation(((chunk: string) => {
    output.push(String(chunk));
    return true;
  }) as never);
});
afterEach(() => vi.restoreAllMocks());

function project() {
  const root = mkdtempSync(join(tmpdir(), "rubrica-mcp-gkcli-"));
  writeFileSync(join(root, "rubrica.json"), JSON.stringify({ name: "gk" }));
  const config = join(root, "cfg");
  const env = { HOME: root, RUBRICA_PROJECT: root, RUBRICA_CONVEX_URL: url, RUBRICA_CONFIG_DIR: config };
  return { root, env, file: sessionPath("gk", url, env) };
}

const opened: string[] = [];
const deps = {
  openBrowser: async (u: string) => {
    opened.push(u);
    await fakeBrowser(u);
  },
  timeoutMs: 5000,
};

describe("login pelo GateKey no terminal", () => {
  it("abre o navegador, imprime a URL, liga a conta antes do me e grava a sessão 600 só com o necessário", async () => {
    const { env, file } = project();
    expect(await runCli(["login"], env, deps)).toBe(0);
    const text = output.join("");
    expect(text).toContain(opened.at(-1)!);
    expect(text).toContain("GateKey");
    expect(text).toContain("ana@exemplo.dev");
    expect(text).toContain("Administrador");
    const paths = calls.map((c) => c.path);
    expect(paths.indexOf("rubrica/users:ensureGateKeyAccount")).toBeGreaterThan(-1);
    expect(paths.indexOf("rubrica/users:ensureGateKeyAccount")).toBeLessThan(paths.indexOf("rubrica/users:me"));
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const saved = JSON.parse(readFileSync(file, "utf8"));
    expect(Object.keys(saved).sort()).toEqual(["authMode", "clientId", "convexUrl", "email", "issuer", "refreshToken", "savedAt", "token"]);
    expect(saved).toMatchObject({ authMode: "gatekey", issuer: stub.issuer, clientId: stub.clientId, email: "ana@exemplo.dev" });
    expect(text).not.toContain(saved.refreshToken);
    expect(text).not.toContain(saved.token);

    output.length = 0;
    expect(await runCli(["whoami"], env, deps)).toBe(0);
    expect(output.join("")).toMatch(/GateKey/);
    expect(output.join("")).toContain("ana@exemplo.dev");

    output.length = 0;
    expect(await runCli(["logout"], env, deps)).toBe(0);
    expect(existsSync(file)).toBe(false);
    expect(stub.revoked.at(-1)?.get("token")).toBe(saved.refreshToken);
    expect(calls.some((c) => c.path === "auth:signOut")).toBe(false);
  });

  it("conta sem papel do Rubrica no GateKey: login falha com o motivo", async () => {
    stub.user.profiles = ["outro"];
    const { env } = project();
    expect(await runCli(["login"], env, deps)).toBe(1);
    expect(output.join("")).toMatch(/papel/);
  });

  it("acesso negado no GateKey: sai com erro de autenticação e sem sessão", async () => {
    stub.deny = true;
    const { env, file } = project();
    expect(await runCli(["login"], env, deps)).toBe(4);
    expect(output.join("")).toMatch(/negado/i);
    expect(existsSync(file)).toBe(false);
  });

  it("recusa senha no modo gatekey", async () => {
    const { env } = project();
    expect(await runCli(["login", "--senha-stdin"], env, deps)).toBe(3);
    expect(output.join("")).toMatch(/GateKey/);
    expect(calls.some((c) => c.path === "auth:signIn")).toBe(false);
  });
});
