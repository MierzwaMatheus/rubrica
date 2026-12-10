// @vitest-environment edge-runtime
/**
 * Login pelo GateKey: ligação da conta, papel vindo do token, corte por `gv` e a
 * convivência com o modo senha (padrão, intocado).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { api, as, internal, seedSettings, setup, type T } from "./_setup";
import { gk, installFakeGateKey, linked, type FakeGateKey } from "./gatekeyFake";

let t: T;
let fake: FakeGateKey | null = null;

beforeEach(async () => {
  t = setup();
  await seedSettings(t);
});
afterEach(() => {
  fake?.restore();
  fake = null;
});

describe("modo senha (padrão)", () => {
  it("me informa o modo de login", async () => {
    const root = await as(t, "root");
    expect(await root.query(api.rubrica.users.me, {})).toMatchObject({ role: "root", authMode: "password" });
  });

  it("ligar conta do GateKey não existe no modo senha", async () => {
    await expect(gk(t, "gk-ana").mutation(api.rubrica.users.ensureGateKeyAccount, {})).rejects.toThrow(/GateKey não está ligado/);
  });
});

describe("ligação da conta do GateKey", () => {
  beforeEach(() => {
    fake = installFakeGateKey();
  });

  it("liga pelo e-mail (sem diferenciar maiúsculas) ao usuário que já existia e é idempotente", async () => {
    const old = await t.run((ctx) => ctx.db.insert("users", { email: "Ana@Exemplo.dev", name: "Ana antiga" }));
    const ana = gk(t, "gk-ana", { email: "ana@EXEMPLO.dev", profiles: ["admin"], name: "Ana Souza" });
    expect(await ana.mutation(api.rubrica.users.ensureGateKeyAccount, {})).toBe(old);
    expect(await ana.mutation(api.rubrica.users.ensureGateKeyAccount, {})).toBe(old);
    const state = await t.run(async (ctx) => ({ user: await ctx.db.get(old), links: await ctx.db.query("gatekeyAccounts").collect() }));
    expect(state.user).toMatchObject({ name: "Ana Souza", email: "ana@exemplo.dev" });
    expect(state.links).toHaveLength(1);
  });

  it("já ligada, vale o sub: e-mail novo no GateKey atualiza o usuário", async () => {
    const ana = await linked(t, "gk-ana", "admin", { email: "ana@exemplo.dev" });
    const renamed = gk(t, "gk-ana", { email: "ana.souza@exemplo.dev", profiles: ["admin"] });
    expect(await renamed.mutation(api.rubrica.users.ensureGateKeyAccount, {})).toBe(ana.userId);
    expect((await t.run((ctx) => ctx.db.get(ana.userId)))?.email).toBe("ana.souza@exemplo.dev");
  });

  it("sem usuário com o e-mail, cria um novo", async () => {
    const bia = gk(t, "gk-bia", { email: "bia@exemplo.dev", profiles: ["blog-editor"], name: "Bia" });
    const userId = await bia.mutation(api.rubrica.users.ensureGateKeyAccount, {});
    expect(await t.run((ctx) => ctx.db.get(userId))).toMatchObject({ email: "bia@exemplo.dev", name: "Bia" });
  });

  it("e-mail já ligado a outra conta do GateKey não é tomado", async () => {
    await linked(t, "gk-ana", "admin", { email: "ana@exemplo.dev" });
    await expect(gk(t, "gk-outra", { email: "ana@exemplo.dev" }).mutation(api.rubrica.users.ensureGateKeyAccount, {})).rejects.toThrow(/outra conta/);
  });

  it("recusa token que não é do GateKey e token sem e-mail verificado", async () => {
    const password = await as(t, "root");
    await expect(password.mutation(api.rubrica.users.ensureGateKeyAccount, {})).rejects.toThrow(/Não autenticado/);
    const noEmail = t.withIdentity({ issuer: "https://auth.exemplo.dev/t/mmlo", subject: "gk-x", profile: {} } as never);
    await expect(noEmail.mutation(api.rubrica.users.ensureGateKeyAccount, {})).rejects.toThrow(/e-mail/);
  });
});

describe("papel vindo do token", () => {
  beforeEach(() => {
    fake = installFakeGateKey();
  });

  it("me devolve o papel do token e o modo gatekey", async () => {
    const ana = await linked(t, "gk-ana", "admin", { email: "ana@exemplo.dev", name: "Ana" });
    expect(await ana.query(api.rubrica.users.me, {})).toEqual({
      userId: ana.userId,
      email: "ana@exemplo.dev",
      name: "Ana",
      role: "admin",
      suspended: false,
      mustChangePassword: false,
      authMode: "gatekey",
    });
  });

  it("requireRole usa o perfil do token: root vê o registro, admin não", async () => {
    const root = await linked(t, "gk-root", "root");
    const admin = await linked(t, "gk-admin", "admin");
    expect(await root.query(api.rubrica.audit.recent, {})).toEqual(expect.any(Array));
    await expect(admin.query(api.rubrica.audit.recent, {})).rejects.toThrow(/Sem permissão/);
  });

  it("o papel guardado no Rubrica não vale: só o do token", async () => {
    const ana = await linked(t, "gk-ana", "blog-editor");
    await t.run((ctx) => ctx.db.insert("userRoles", { userId: ana.userId, role: "root", createdAt: Date.now() }));
    await expect(ana.query(api.rubrica.audit.recent, {})).rejects.toThrow(/Sem permissão/);
  });

  it("perfil que não é papel do Rubrica: sem permissão", async () => {
    const userId = (await linked(t, "gk-x", null)).userId;
    const stranger = gk(t, "gk-x", { profiles: ["gerente"] });
    expect(await stranger.query(api.rubrica.users.me, {})).toMatchObject({ userId, role: null });
    await expect(stranger.query(api.rubrica.settings.plugins, {})).rejects.toThrow(/Sem permissão/);
  });

  it("conta do GateKey ainda não ligada: não autenticado (e me = null)", async () => {
    const fresh = gk(t, "gk-novo", { profiles: ["root"] });
    expect(await fresh.query(api.rubrica.users.me, {})).toBeNull();
    await expect(fresh.query(api.rubrica.audit.recent, {})).rejects.toThrow(/Não autenticado/);
  });

  it("o login de senha não vale no modo gatekey", async () => {
    const root = await as(t, "root");
    await expect(root.query(api.rubrica.audit.recent, {})).rejects.toThrow(/Não autenticado/);
    expect(await root.query(api.rubrica.users.me, {})).toBeNull();
  });

  it("actions também resolvem o usuário pelo GateKey", async () => {
    const admin = await linked(t, "gk-admin", "admin");
    expect(await admin.action(api.rubrica.publish.trigger, {})).toMatchObject({ ok: false, message: expect.stringMatching(/RUBRICA_DEPLOY_HOOK_URL/) });
    await expect(gk(t, "gk-solto", { profiles: ["admin"] }).action(api.rubrica.publish.trigger, {})).rejects.toThrow(/Não autenticado/);
  });

  it("não há primeiro root a criar no modo gatekey", async () => {
    expect(await t.query(api.rubrica.users.isSetupRequired, {})).toBe(false);
  });
});

describe("corte por gv (back-channel logout)", () => {
  beforeEach(() => {
    fake = installFakeGateKey();
  });

  it("token com gv menor que o do aviso é recusado; o novo, não", async () => {
    const root = await linked(t, "gk-root", "root");
    await t.mutation(internal.rubrica.users.recordGateKeyRevocation, { sub: "gk-root", gv: 3 });
    const old = gk(t, "gk-root", { profiles: ["root"], gv: 2 });
    await expect(old.query(api.rubrica.audit.recent, {})).rejects.toThrow(/revogado/);
    await expect(old.mutation(api.rubrica.users.ensureGateKeyAccount, {})).rejects.toThrow(/revogado/);
    expect(await gk(t, "gk-root", { profiles: ["root"], gv: 3 }).query(api.rubrica.audit.recent, {})).toEqual(expect.any(Array));
    expect(root.userId).toBeDefined();
  });

  it("aviso repetido ou fora de ordem não baixa o gv guardado", async () => {
    await t.mutation(internal.rubrica.users.recordGateKeyRevocation, { sub: "gk-a", gv: 5 });
    await t.mutation(internal.rubrica.users.recordGateKeyRevocation, { sub: "gk-a", gv: 2 });
    const rows = await t.run((ctx) => ctx.db.query("gatekeyRevocations").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sub: "gk-a", gv: 5 });
  });
});

describe("conector de IA (token emitido pelo próprio Convex)", () => {
  beforeEach(() => {
    fake = installFakeGateKey();
  });

  const mcp = (userId: string, extra: Record<string, unknown>) =>
    t.withIdentity({ issuer: "https://teste-1.convex.site", subject: `${userId}|mcp-c1`, via: "mcp", ...extra } as never);

  it("vale o papel que o conector conferiu no GateKey, só para conta ligada", async () => {
    const root = await linked(t, "gk-root", "root");
    expect(await mcp(root.userId, { role: "root" }).query(api.rubrica.audit.recent, {})).toEqual(expect.any(Array));
    await expect(mcp(root.userId, { role: "admin" }).query(api.rubrica.audit.recent, {})).rejects.toThrow(/Sem permissão/);
    await expect(mcp(root.userId, {}).query(api.rubrica.audit.recent, {})).rejects.toThrow(/Não autenticado/);
    const loose = await t.run((ctx) => ctx.db.insert("users", { email: "solto@exemplo.dev" }));
    await expect(mcp(loose, { role: "root" }).query(api.rubrica.audit.recent, {})).rejects.toThrow(/Não autenticado/);
  });

  it("só aceita o papel do conector em token emitido por este Convex", async () => {
    const root = await linked(t, "gk-root", "root");
    const foreign = t.withIdentity({ issuer: "https://outro.exemplo", subject: `${root.userId}|mcp-c1`, via: "mcp", role: "root" } as never);
    await expect(foreign.query(api.rubrica.audit.recent, {})).rejects.toThrow(/Não autenticado/);
  });
});

describe("funções de senha no modo gatekey", () => {
  it("recusam com o motivo", async () => {
    const { userId } = await t.action(internal.rubrica.users.setupRoot, { email: "dono@exemplo.dev", password: "SenhaForte123" });
    fake = installFakeGateKey();
    await expect(t.action(internal.rubrica.users.setupRoot, { email: "x@exemplo.dev", password: "SenhaForte123" })).rejects.toThrow(/GateKey/);
    await expect(t.action(internal.rubrica.users.resetPasswordInternal, { email: "dono@exemplo.dev", password: "OutraSenha123" })).rejects.toThrow(/GateKey/);
    const root = await linked(t, "gk-root", "root");
    await expect(root.action(api.rubrica.users.changePassword, { newPassword: "OutraSenha123" })).rejects.toThrow(/GateKey/);
    await expect(root.action(api.rubrica.users.resetPassword, { userId })).rejects.toThrow(/GateKey/);
  });

  it("o login com senha é recusado mesmo com a senha certa", async () => {
    await t.action(internal.rubrica.users.setupRoot, { email: "dono@exemplo.dev", password: "SenhaForte123" });
    fake = installFakeGateKey();
    await expect(
      t.action(api.auth.signIn, { provider: "password", params: { email: "dono@exemplo.dev", password: "SenhaForte123", flow: "signIn" } }),
    ).rejects.toThrow(/GateKey/);
  });
});
