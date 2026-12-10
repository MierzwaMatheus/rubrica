/**
 * Escolha do login do painel (senha ou GateKey) em `setup`, `config`, `senha` e `publicar`.
 * O segredo de servidor do GateKey só vai para o Convex: nunca para arquivo nem para a tela.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FakeShell } from "./fake-shell";
import { sampleState, tmp } from "./helpers";
import { AUTH_CONFIG_SOURCE, LEGACY_AUTH_CONFIG } from "../src/project/auth";

const h = vi.hoisted(() => ({ answers: [] as unknown[], interactive: false, notes: [] as string[], warns: [] as string[], infos: [] as string[], outros: [] as string[], asked: [] as string[] }));
const next = (kind: string, message: string) => {
  h.asked.push(`${kind}: ${message}`);
  if (!h.answers.length) throw new Error(`pergunta sem resposta no teste: ${kind} ${message}`);
  return h.answers.shift();
};
vi.mock("../src/ui", async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  const quiet = { info: (m: string) => h.infos.push(m), warn: (m: string) => h.warns.push(m), success: () => {}, error: () => {}, message: () => {}, step: () => {} };
  return {
    ...real,
    log: quiet,
    note: (m: string) => h.notes.push(m),
    outro: (m: string) => h.outros.push(m),
    intro: () => {},
    spinner: () => ({ start: () => {}, stop: () => {}, message: () => {} }),
    canAsk: () => h.interactive,
    ask: async (m: string) => next("ask", m),
    askSecret: async (m: string) => next("secret", m),
    choose: async (m: string) => next("choose", m),
    chooseMany: async (m: string) => next("many", m),
    confirm: async (m: string) => next("confirm", m),
  };
});

const { runSetup } = await import("../src/commands/setup");
const { runConfig, applyConfigChange } = await import("../src/commands/config");
const { hostingFiles } = await import("../src/project/hosting");
const { runPassword } = await import("../src/commands/password");
const { runPublish } = await import("../src/commands/publish");

const keys = async () => ({ JWT_PRIVATE_KEY: "chave-privada", JWKS: '{"keys":[]}' });
const bytes = (n: number) => Buffer.alloc(n, 7);
const ISSUER = "https://auth.mmlo.app/t/mmlo";
const GK_FLAGS = ["--auth", "gatekey", "--gatekey-issuer", ISSUER, "--gatekey-client-id", "rubrica-ana", "--gatekey-secret-stdin"];
const SECRET = "gks_segredo_de_servidor_123";
const stdin = async () => `${SECRET}\n`;

function project(state = sampleState(), authConfig: string | undefined = undefined) {
  const dir = tmp();
  writeFileSync(join(dir, "rubrica.json"), JSON.stringify(state));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "site-da-ana" }));
  writeFileSync(join(dir, ".env.local"), "CONVEX_DEPLOYMENT=dev:ana-123 # team: ana\nCONVEX_URL=https://ana-123.convex.cloud\nCONVEX_SITE_URL=https://ana-123.convex.site\n");
  if (authConfig !== undefined) {
    mkdirSync(join(dir, "convex"), { recursive: true });
    writeFileSync(join(dir, "convex/auth.config.ts"), authConfig);
  }
  return dir;
}

function backend(status = { configured: true, pages: 7, hasRoot: false }) {
  return new FakeShell({
    "rubrica/seed:status": () => status,
    "rubrica/users:setupRoot": () => ({ userId: "u1" }),
    "rubrica/seed:apply": () => ({ pagesCreated: 7, pagesSkipped: 0 }),
    "rubrica/seed:patchSettings": () => null,
    "rubrica/users:resetPasswordInternal": () => ({}),
  });
}
const savedState = (dir: string) => JSON.parse(readFileSync(join(dir, "rubrica.json"), "utf-8"));
/** Integrações oferecidas no setup: responde "não" a todas. */
const declineIntegrations = (plugins = sampleState().plugins) => {
  for (let i = 0; i < 2 + (plugins["contact-wizard"] === false ? 0 : 1); i++) h.answers.push(false);
};

beforeEach(() => {
  h.answers.length = 0;
  h.notes.length = 0;
  h.warns.length = 0;
  h.infos.length = 0;
  h.outros.length = 0;
  h.asked.length = 0;
  h.interactive = false;
});

describe("setup com GateKey", () => {
  it("pelas opções: grava as variáveis no Convex, o estado sem segredo, não cria root e mostra o roteiro", async () => {
    const dir = project(sampleState(), LEGACY_AUTH_CONFIG);
    const shell = backend();
    declineIntegrations();
    await runSetup({ cwd: dir, argv: GK_FLAGS, readStdin: stdin, runner: shell.runner, generateKeys: keys, randomBytes: bytes, loadRecipe: async () => null });

    expect(shell.env.dev).toMatchObject({ RUBRICA_AUTH: "gatekey", GATEKEY_ISSUER: ISSUER, GATEKEY_CLIENT_ID: "rubrica-ana", GATEKEY_SERVER_SECRET: SECRET });
    expect(shell.env.dev).not.toHaveProperty("GATEKEY_JWKS_URL");
    expect(shell.env.dev).not.toHaveProperty("GATEKEY_SERVER_BASE");
    expect(shell.env.prod).toEqual({});
    expect(savedState(dir).auth).toEqual({ mode: "gatekey", issuer: ISSUER, clientId: "rubrica-ana" });
    expect(readFileSync(join(dir, "rubrica.json"), "utf-8")).not.toContain(SECRET);
    expect(shell.fnCalls("rubrica/users:setupRoot")).toEqual([]);
    expect(h.asked.filter((a) => a.startsWith("secret"))).toEqual([]);
    // O auth.config.ts do modelo antigo vira o novo e o backend é publicado de novo com as variáveis.
    expect(readFileSync(join(dir, "convex/auth.config.ts"), "utf-8")).toBe(AUTH_CONFIG_SOURCE);
    const lastEnvSet = shell.calls.map((c, i) => [c, i] as const).filter(([c]) => c[1] === "convex" && c[2] === "env" && c[3] === "set").pop()![1];
    expect(shell.calls.slice(lastEnvSet).some((c) => c[1] === "convex" && c[2] === "dev" && c.includes("--once"))).toBe(true);

    const screen = [...h.notes, ...h.infos, ...h.warns, ...h.outros].join("\n");
    expect(screen).not.toContain(SECRET);
    expect(screen).toContain("https://ana.dev/admin/callback");
    expect(screen).toContain("https://ana-123.convex.site/gatekey/logout");
    expect(screen).toContain("grants:read grants:write invites:read invites:write");
    expect(screen).toContain('"atLeastOne": true');
    expect(h.outros.join("\n")).not.toMatch(/Painel: \/admin \(/);
  });

  it("opções opcionais: jwks e base de servidor só quando passadas", async () => {
    const dir = project();
    const shell = backend();
    declineIntegrations();
    await runSetup({ cwd: dir, argv: [...GK_FLAGS, "--gatekey-jwks-url", "https://auth.mmlo.app/jwks", "--gatekey-server-base", "https://srv.mmlo.app"], readStdin: stdin, runner: shell.runner, generateKeys: keys, randomBytes: bytes, loadRecipe: async () => null });
    expect(shell.env.dev.GATEKEY_JWKS_URL).toBe("https://auth.mmlo.app/jwks");
    expect(shell.env.dev.GATEKEY_SERVER_BASE).toBe("https://srv.mmlo.app");
  });

  it("interativo: pergunta o login, o endereço, o id e o segredo (oculto)", async () => {
    h.interactive = true;
    const dir = project();
    const shell = backend();
    h.answers.push("gatekey", ISSUER, "rubrica-ana", SECRET);
    declineIntegrations();
    await runSetup({ cwd: dir, runner: shell.runner, generateKeys: keys, randomBytes: bytes, loadRecipe: async () => null });
    expect(h.asked[0]).toMatch(/^choose: Login do painel/);
    expect(h.asked.find((a) => a.startsWith("secret"))).toBeDefined();
    expect(shell.env.dev.GATEKEY_SERVER_SECRET).toBe(SECRET);
    expect(savedState(dir).auth).toEqual({ mode: "gatekey", issuer: ISSUER, clientId: "rubrica-ana" });
    expect(shell.fnCalls("rubrica/users:setupRoot")).toEqual([]);
  });

  it("interativo escolhendo senha: segue como sempre (cria o root) e não grava auth", async () => {
    h.interactive = true;
    const dir = project();
    const shell = backend();
    h.answers.push("senha", "ana@exemplo.dev", "SenhaForte1234", "SenhaForte1234");
    declineIntegrations();
    await runSetup({ cwd: dir, runner: shell.runner, generateKeys: keys, randomBytes: bytes, loadRecipe: async () => null });
    expect(shell.fnCalls("rubrica/users:setupRoot")).toHaveLength(1);
    expect(savedState(dir).auth).toBeUndefined();
    expect(shell.env.dev.RUBRICA_AUTH).toBeUndefined();
  });

  it("não pergunta o login quando o painel já tem root", async () => {
    h.interactive = true;
    const dir = project();
    const shell = backend({ configured: true, pages: 7, hasRoot: true });
    declineIntegrations();
    await runSetup({ cwd: dir, runner: shell.runner, generateKeys: keys, randomBytes: bytes });
    expect(h.asked.some((a) => a.includes("Login do painel"))).toBe(false);
  });

  it("auth.config.ts personalizado não é reescrito: avisa o que fazer", async () => {
    const custom = `${LEGACY_AUTH_CONFIG}// meu\n`.replace("providers: [", "providers: [\n    { domain: 'https://x', applicationID: 'x' },");
    const dir = project(sampleState(), custom);
    const shell = backend();
    declineIntegrations();
    await runSetup({ cwd: dir, argv: GK_FLAGS, readStdin: stdin, runner: shell.runner, generateKeys: keys, randomBytes: bytes, loadRecipe: async () => null });
    expect(readFileSync(join(dir, "convex/auth.config.ts"), "utf-8")).toBe(custom);
    expect(h.warns.join("\n")).toContain("rubricaAuthProviders");
  });

  it("sem segredo (sem terminal e sem --gatekey-secret-stdin): segue e avisa que a gestão de pessoas fica sem", async () => {
    const dir = project();
    const shell = backend();
    declineIntegrations();
    await runSetup({ cwd: dir, argv: ["--auth", "gatekey", "--gatekey-issuer", ISSUER, "--gatekey-client-id", "rubrica-ana"], runner: shell.runner, generateKeys: keys, randomBytes: bytes, loadRecipe: async () => null });
    expect(shell.env.dev).not.toHaveProperty("GATEKEY_SERVER_SECRET");
    expect(h.warns.join("\n")).toMatch(/segredo/i);
  });

  it("recusa endereço inválido e opção sem os dados", async () => {
    const dir = project();
    const shell = backend();
    await expect(runSetup({ cwd: dir, argv: ["--auth", "gatekey", "--gatekey-issuer", "http://auth.exemplo.com", "--gatekey-client-id", "x"], runner: shell.runner })).rejects.toThrow(/https/);
    await expect(runSetup({ cwd: dir, argv: ["--auth", "gatekey"], runner: shell.runner })).rejects.toThrow(/--gatekey-issuer/);
    await expect(runSetup({ cwd: dir, argv: ["--auth", "oauth"], runner: shell.runner })).rejects.toThrow(/senha|gatekey/);
    expect(shell.calls).toEqual([]);
  });

  it("rodar de novo num projeto já em GateKey completa o que falta sem perguntar de novo", async () => {
    const dir = project(sampleState({ auth: { mode: "gatekey", issuer: ISSUER, clientId: "rubrica-ana" } }));
    const shell = backend();
    shell.env.dev = { JWKS: "a", JWT_PRIVATE_KEY: "a", RUBRICA_IP_SALT: "s", RUBRICA_DEPLOY_CALLBACK_SECRET: "s", RUBRICA_AUTH: "gatekey", GATEKEY_ISSUER: ISSUER, GATEKEY_CLIENT_ID: "rubrica-ana", GATEKEY_SERVER_SECRET: "antigo" };
    declineIntegrations();
    await runSetup({ cwd: dir, runner: shell.runner, generateKeys: keys, randomBytes: bytes });
    expect(shell.env.dev.GATEKEY_SERVER_SECRET).toBe("antigo");
    expect(shell.fnCalls("rubrica/users:setupRoot")).toEqual([]);
  });
});

describe("config --auth", () => {
  it("senha → GateKey: grava no estado e no Convex do computador, avisa da migração e não apaga nada", async () => {
    const dir = project(sampleState(), AUTH_CONFIG_SOURCE);
    const shell = backend();
    await runConfig(GK_FLAGS, { cwd: dir, runner: shell.runner, readStdin: stdin });
    expect(savedState(dir).auth).toEqual({ mode: "gatekey", issuer: ISSUER, clientId: "rubrica-ana" });
    expect(readFileSync(join(dir, "rubrica.json"), "utf-8")).not.toContain(SECRET);
    expect(shell.env.dev).toMatchObject({ RUBRICA_AUTH: "gatekey", GATEKEY_ISSUER: ISSUER, GATEKEY_CLIENT_ID: "rubrica-ana", GATEKEY_SERVER_SECRET: SECRET });
    expect(shell.env.prod).toEqual({});
    const warns = h.warns.join("\n");
    expect(warns).toMatch(/migrad/);
    expect(warns).toContain("userubrica.vercel.app/docs/guia/login-gatekey");
    expect(warns).not.toContain(SECRET);
    // Nada apagado nem importado: só variáveis.
    expect(shell.calls.filter((c) => c[2] === "run" || c[2] === "import")).toEqual([]);
    expect(shell.calls.some((c) => c.includes("--replace-all"))).toBe(false);
    // O roteiro do GateKey aparece, sem segredo.
    expect(h.notes.join("\n")).toContain("https://ana.dev/admin/callback");
    expect(h.notes.join("\n")).not.toContain(SECRET);
  });

  it("libera a origem do GateKey no connect-src da CSP (vercel.json e _headers) e tira ao voltar para a senha", async () => {
    const dir = project(sampleState(), AUTH_CONFIG_SOURCE);
    const hosting = hostingFiles();
    mkdirSync(join(dir, "public"), { recursive: true });
    writeFileSync(join(dir, "vercel.json"), hosting["vercel.json"]!);
    writeFileSync(join(dir, "public/_headers"), hosting["public/_headers"]!);
    await runConfig(GK_FLAGS, { cwd: dir, runner: backend().runner, readStdin: stdin });
    for (const f of ["vercel.json", "public/_headers"]) expect(readFileSync(join(dir, f), "utf-8"), f).toContain("connect-src 'self' https://auth.mmlo.app ");
    await runConfig(["--auth", "senha"], { cwd: dir, runner: backend().runner });
    for (const f of ["vercel.json", "public/_headers"]) expect(readFileSync(join(dir, f), "utf-8"), f).not.toContain("auth.mmlo.app");
  });

  it("GateKey → senha: volta RUBRICA_AUTH e avisa que quem só entrava pelo GateKey não tem senha", async () => {
    const dir = project(sampleState({ auth: { mode: "gatekey", issuer: ISSUER, clientId: "rubrica-ana" } }), AUTH_CONFIG_SOURCE);
    const shell = backend();
    shell.env.dev = { RUBRICA_AUTH: "gatekey", GATEKEY_SERVER_SECRET: "x" };
    await runConfig(["--auth", "senha"], { cwd: dir, runner: shell.runner });
    expect(savedState(dir).auth).toEqual({ mode: "senha" });
    expect(shell.env.dev.RUBRICA_AUTH).toBe("password");
    expect(shell.env.dev.GATEKEY_SERVER_SECRET).toBe("x");
    expect(h.warns.join("\n")).toMatch(/senha/);
  });

  it("só vai para a produção com --producao e confirmação", async () => {
    const dir = project(sampleState({ producao: { convexUrl: "https://p.convex.cloud" } }), AUTH_CONFIG_SOURCE);
    const shell = backend();
    h.answers.push(true);
    await runConfig([...GK_FLAGS, "--producao"], { cwd: dir, runner: shell.runner, readStdin: stdin });
    expect(shell.env.prod).toMatchObject({ RUBRICA_AUTH: "gatekey", GATEKEY_ISSUER: ISSUER, GATEKEY_CLIENT_ID: "rubrica-ana", GATEKEY_SERVER_SECRET: SECRET });
  });

  it("interativo: Login do painel entre as opções", async () => {
    h.interactive = true;
    const dir = project(sampleState(), AUTH_CONFIG_SOURCE);
    const shell = backend();
    h.answers.push("auth", "gatekey", ISSUER, "rubrica-ana", SECRET);
    await runConfig([], { cwd: dir, runner: shell.runner });
    expect(savedState(dir).auth).toMatchObject({ mode: "gatekey", clientId: "rubrica-ana" });
    expect(shell.env.dev.GATEKEY_SERVER_SECRET).toBe(SECRET);
  });

  it("auth.config.ts do modelo antigo é trocado; o personalizado recebe aviso", async () => {
    const dir = project(sampleState(), LEGACY_AUTH_CONFIG);
    await runConfig(GK_FLAGS, { cwd: dir, runner: backend().runner, readStdin: stdin });
    expect(readFileSync(join(dir, "convex/auth.config.ts"), "utf-8")).toBe(AUTH_CONFIG_SOURCE);
    h.warns.length = 0;
    const custom = LEGACY_AUTH_CONFIG.replace("providers: [", "providers: [\n    { domain: 'https://x', applicationID: 'x' },");
    const dir2 = project(sampleState(), custom);
    await runConfig(GK_FLAGS, { cwd: dir2, runner: backend().runner, readStdin: stdin });
    expect(readFileSync(join(dir2, "convex/auth.config.ts"), "utf-8")).toBe(custom);
    expect(h.warns.join("\n")).toContain("rubricaAuthProviders");
  });

  it("applyConfigChange: puro, só issuer e clientId no estado, aviso de migração", () => {
    const result = applyConfigChange(sampleState(), { auth: { mode: "gatekey", issuer: `${ISSUER}/`, clientId: "c", secret: SECRET } });
    expect(result.state.auth).toEqual({ mode: "gatekey", issuer: ISSUER, clientId: "c" });
    expect(JSON.stringify(result.state)).not.toContain(SECRET);
    expect(result.warnings.join(" ")).toMatch(/migrad/);
    // Já em GateKey e sem trocar de modo, não repete o aviso de migração.
    const again = applyConfigChange(result.state, { auth: { mode: "gatekey", issuer: ISSUER, clientId: "outro" } });
    expect(again.warnings.join(" ")).not.toMatch(/migrad/);
  });
});

describe("senha em modo GateKey", () => {
  it("explica que a senha é do GateKey e sai sem perguntar nem chamar o Convex", async () => {
    const dir = project(sampleState({ auth: { mode: "gatekey", issuer: ISSUER, clientId: "rubrica-ana" } }));
    const shell = backend();
    await expect(runPassword({ cwd: dir, runner: shell.runner })).resolves.toBeUndefined();
    expect(shell.calls).toEqual([]);
    expect(h.asked).toEqual([]);
    expect(h.outros.join("\n")).toMatch(/GateKey/);
    expect(h.outros.join("\n")).toContain(`${ISSUER.split("/t/")[0]}/conta`);
  });
});

describe("publicar em modo GateKey", () => {
  it("leva as variáveis do GateKey para a produção e não cria root com senha", async () => {
    const dir = project(sampleState({ auth: { mode: "gatekey", issuer: ISSUER, clientId: "rubrica-ana" } }));
    const shell = backend({ configured: true, pages: 1, hasRoot: false });
    shell.env.dev = { RUBRICA_AUTH: "gatekey", GATEKEY_ISSUER: ISSUER, GATEKEY_CLIENT_ID: "rubrica-ana", GATEKEY_SERVER_SECRET: SECRET };
    h.answers.push(true, "");
    const original = shell.runner;
    shell.runner = (file, args, opts) => {
      if (args.includes("link")) {
        mkdirSync(join(dir, ".vercel"), { recursive: true });
        writeFileSync(join(dir, ".vercel/project.json"), JSON.stringify({ projectId: "prj_1" }));
      }
      return original(file, args, opts);
    };
    await runPublish({ cwd: dir, runner: shell.runner, generateKeys: keys, randomBytes: bytes, env: {} });
    expect(shell.env.prod).toMatchObject({ RUBRICA_AUTH: "gatekey", GATEKEY_ISSUER: ISSUER, GATEKEY_CLIENT_ID: "rubrica-ana", GATEKEY_SERVER_SECRET: SECRET });
    expect(shell.fnCalls("rubrica/users:setupRoot")).toEqual([]);
    expect([...h.notes, ...h.infos, ...h.warns, ...h.outros].join("\n")).not.toContain(SECRET);
  });
});
