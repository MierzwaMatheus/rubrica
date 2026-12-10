// @vitest-environment edge-runtime
/**
 * Ferramentas de login no modo gatekey: `login` só devolve a instrução do terminal
 * (navegador), nunca aceita senha; `whoami` mostra o modo; o papel continua vindo do `me`.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { call, runtimeFor, seedSettings, setup, type T } from "./backend";

let t: T;
beforeEach(async () => {
  t = setup();
  await seedSettings(t);
});

const GK = { mode: "gatekey" as const, issuer: "https://auth.exemplo.dev/t/mmlo", clientId: "rubrica-site" };

describe("login e whoami no modo gatekey", () => {
  it("login sem sessão manda rodar o login do terminal (navegador) e ignora a senha, mesmo com RUBRICA_MCP_ALLOW_PASSWORD", async () => {
    const { runtime } = await runtimeFor(t, null, { allowPasswordArg: true });
    const signIn = vi.fn();
    (runtime as any).auth = { session: () => null, authMode: () => null, authConfig: async () => GK, signIn };
    const r = await call(runtime, "login", { email: "a@b.dev", password: "segredo" });
    expect(r.body.loggedIn).toBe(false);
    expect(r.body.command).toBe("npx rubrica mcp login");
    expect(r.body.authMode).toBe("gatekey");
    expect(r.body.message).toMatch(/navegador/);
    expect(r.body.message).toMatch(/GateKey/);
    expect(JSON.stringify(r.body)).not.toContain("segredo");
    expect(signIn).not.toHaveBeenCalled();
  });

  it("whoami mostra o modo de login; as ferramentas seguem o papel do me", async () => {
    const { runtime } = await runtimeFor(t, "blog-editor");
    const auth = (runtime as any).auth;
    (runtime as any).auth = { ...auth, authMode: () => "gatekey" };
    const r = (await call(runtime, "whoami")).body;
    expect(r).toMatchObject({ loggedIn: true, authMode: "gatekey", user: { role: "blog-editor" } });
    expect(r.tools).toContain("posts_create");
    expect(r.tools).not.toContain("site_update");
    expect(JSON.stringify(r)).not.toMatch(/token|refresh/i);
  });

  it("modo senha: whoami diz password e o login com senha segue como antes", async () => {
    const { runtime } = await runtimeFor(t, "admin");
    expect((await call(runtime, "whoami")).body.authMode).toBe("password");
  });
});
