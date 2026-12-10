// @vitest-environment edge-runtime
/**
 * Usuários no modo gatekey: o painel gere papéis, suspensão e convites pela Management
 * API do GateKey (credencial de servidor com client_credentials), sem guardar papel.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetGateKeyTokenCache } from "../../src/convex/lib/gatekeyApi";
import { api, as, seedSettings, setup, type T } from "./_setup";
import { CLIENT_ID, installFakeGateKey, linked, SERVER_SECRET, type FakeGateKey } from "./gatekeyFake";

let t: T;
let fake: FakeGateKey;
let root: Awaited<ReturnType<typeof linked>>;

beforeEach(async () => {
  t = setup();
  await seedSettings(t);
  resetGateKeyTokenCache();
  fake = installFakeGateKey();
  root = await linked(t, "gk-root", "root", { email: "root@exemplo.dev", name: "Dona" });
  fake.users.set("gk-root", { email: "root@exemplo.dev", profile: "root" });
  fake.users.set("gk-bia", { email: "bia@exemplo.dev", profile: "blog-editor" });
});
afterEach(() => fake.restore());

const auditOf = (eventType: string) =>
  t.run(async (ctx) => (await ctx.db.query("auditLog").collect()).filter((l) => l.eventType === eventType));

describe("lista", () => {
  it("mostra quem tem acesso no GateKey, ligado ou não ao Rubrica", async () => {
    fake.users.set("gk-x", { email: "x@exemplo.dev", profile: "gerente", suspended: true });
    const list = await root.action(api.rubrica.users.gatekeyList, {});
    expect(list).toEqual([
      { gatekeyUserId: "gk-root", userId: root.userId, email: "root@exemplo.dev", name: "Dona", role: "root", suspended: false },
      { gatekeyUserId: "gk-bia", userId: null, email: "bia@exemplo.dev", name: null, role: "blog-editor", suspended: false },
      { gatekeyUserId: "gk-x", userId: null, email: "x@exemplo.dev", name: null, role: null, suspended: true },
    ]);
    expect(fake.calls[0]).toMatchObject({ method: "GET", path: "/grants", query: { limit: "100" } });
  });

  it("segue as páginas da API", async () => {
    for (let i = 0; i < 150; i++) fake.users.set(`gk-${i}`, { email: `p${i}@exemplo.dev`, profile: "content-editor" });
    const list = await root.action(api.rubrica.users.gatekeyList, {});
    expect(list).toHaveLength(152);
    expect(fake.calls.map((c) => c.query.cursor ?? null)).toEqual([null, "100"]);
  });

  it("pede o token de servidor uma vez (Basic auth, escopos de gestão) e reaproveita", async () => {
    await root.action(api.rubrica.users.gatekeyList, {});
    await root.action(api.rubrica.users.listInvites, {});
    expect(fake.tokenRequests).toBe(1);
  });
});

describe("convites", () => {
  it("convida e-mail novo (pendente) e dá acesso direto a quem já tem conta", async () => {
    const pending = await root.action(api.rubrica.users.gatekeyInvite, { email: " Caio@Exemplo.dev ", role: "comercial", name: "Caio" });
    expect(pending).toMatchObject({ status: "pending", email: "caio@exemplo.dev", role: "comercial", emailSent: true });
    expect(fake.calls.at(-1)).toMatchObject({ method: "POST", path: "/invites", body: { email: "caio@exemplo.dev", profile: "comercial", name: "Caio" } });
    fake.users.set("gk-dani", { email: "dani@exemplo.dev", profile: null });
    expect(await root.action(api.rubrica.users.gatekeyInvite, { email: "dani@exemplo.dev", role: "admin" })).toEqual({ status: "granted", gatekeyUserId: "gk-dani" });
    expect(fake.users.get("gk-dani")?.profile).toBe("admin");
    const audit = await auditOf("user.invited");
    expect(audit).toHaveLength(2);
    expect(audit[0]).toMatchObject({ actorId: root.userId, metadata: expect.objectContaining({ email: "caio@exemplo.dev", role: "comercial" }) });
  });

  it("e-mail inválido não chega ao GateKey", async () => {
    await expect(root.action(api.rubrica.users.gatekeyInvite, { email: "sem-arroba", role: "admin" })).rejects.toThrow(/E-mail inválido/);
    expect(fake.calls).toEqual([]);
  });

  it("lista e revoga convites pendentes", async () => {
    const { inviteId } = (await root.action(api.rubrica.users.gatekeyInvite, { email: "caio@exemplo.dev", role: "comercial" })) as { inviteId: string };
    expect(await root.action(api.rubrica.users.listInvites, {})).toEqual([{ id: inviteId, email: "caio@exemplo.dev", role: "comercial", expiresAt: expect.any(Number) }]);
    await root.action(api.rubrica.users.revokeInvite, { inviteId });
    expect(fake.calls.at(-1)).toMatchObject({ method: "DELETE", path: `/invites/${inviteId}` });
    expect(await root.action(api.rubrica.users.listInvites, {})).toEqual([]);
    expect(await auditOf("user.invite_revoked")).toHaveLength(1);
  });
});

describe("papel, suspensão e remoção", () => {
  it("troca o papel pelo PUT dos grants", async () => {
    await root.action(api.rubrica.users.gatekeySetRole, { gatekeyUserId: "gk-bia", role: "admin" });
    expect(fake.calls.at(-1)).toEqual({ method: "PUT", path: "/grants/users/gk-bia", query: {}, body: { grants: [{ profile: "admin" }] } });
    expect(await auditOf("user.role_assigned")).toMatchObject([{ actorId: root.userId, targetId: "gatekey:gk-bia", metadata: { role: "admin" } }]);
  });

  it("alvo ligado aparece na auditoria pelo id do Rubrica", async () => {
    const bia = await linked(t, "gk-bia", "blog-editor");
    await root.action(api.rubrica.users.gatekeySetRole, { gatekeyUserId: "gk-bia", role: "admin" });
    expect(await auditOf("user.role_assigned")).toMatchObject([{ targetId: bia.userId }]);
  });

  it("ninguém muda o próprio papel, se suspende ou se remove (sem chamar o GateKey)", async () => {
    await expect(root.action(api.rubrica.users.gatekeySetRole, { gatekeyUserId: "gk-root", role: "admin" })).rejects.toThrow(/próprio papel/);
    await expect(root.action(api.rubrica.users.gatekeySuspend, { gatekeyUserId: "gk-root" })).rejects.toThrow(/a si mesmo/);
    await expect(root.action(api.rubrica.users.gatekeyRemove, { gatekeyUserId: "gk-root" })).rejects.toThrow(/a si mesmo/);
    expect(fake.calls).toEqual([]);
  });

  it("último root no GateKey vira a mensagem de sempre do painel", async () => {
    fake.failNext = { status: 409, code: "last_holder" };
    await expect(root.action(api.rubrica.users.gatekeySetRole, { gatekeyUserId: "gk-bia", role: "admin" })).rejects.toThrow("O site precisa de pelo menos um root");
    fake.failNext = { status: 409, code: "last_holder" };
    await expect(root.action(api.rubrica.users.gatekeySuspend, { gatekeyUserId: "gk-bia" })).rejects.toThrow("O site precisa de pelo menos um root");
    fake.failNext = { status: 409, code: "exclusive_conflict" };
    await expect(root.action(api.rubrica.users.gatekeySetRole, { gatekeyUserId: "gk-bia", role: "admin" })).rejects.toThrow(/outro papel/);
  });

  it("suspende, reativa e remove o acesso", async () => {
    await root.action(api.rubrica.users.gatekeySuspend, { gatekeyUserId: "gk-bia", reason: "férias" });
    expect(fake.calls.at(-1)).toMatchObject({ method: "POST", path: "/users/gk-bia/suspend", body: { reason: "férias" } });
    expect(fake.users.get("gk-bia")?.suspended).toBe(true);
    await root.action(api.rubrica.users.gatekeyReactivate, { gatekeyUserId: "gk-bia" });
    expect(fake.calls.at(-1)).toMatchObject({ method: "POST", path: "/users/gk-bia/reactivate" });
    await root.action(api.rubrica.users.gatekeyRemove, { gatekeyUserId: "gk-bia" });
    expect(fake.calls.at(-1)).toMatchObject({ method: "PUT", path: "/grants/users/gk-bia", body: { grants: [] } });
    for (const e of ["user.suspended", "user.reactivated", "user.removed"]) expect(await auditOf(e)).toHaveLength(1);
  });
});

describe("quem pode", () => {
  it("só o root; os outros papéis nem chegam ao GateKey", async () => {
    const admin = await linked(t, "gk-admin", "admin");
    await expect(admin.action(api.rubrica.users.gatekeyList, {})).rejects.toThrow(/Sem permissão/);
    await expect(admin.action(api.rubrica.users.gatekeyInvite, { email: "x@exemplo.dev", role: "admin" })).rejects.toThrow(/Sem permissão/);
    await expect(admin.action(api.rubrica.users.gatekeySetRole, { gatekeyUserId: "gk-bia", role: "root" })).rejects.toThrow(/Sem permissão/);
    await expect(admin.action(api.rubrica.users.revokeInvite, { inviteId: "inv-1" })).rejects.toThrow(/Sem permissão/);
    expect(fake.tokenRequests).toBe(0);
  });

  it("as funções de senha da gestão recusam no modo gatekey", async () => {
    await expect(root.query(api.rubrica.users.list, {})).rejects.toThrow(/GateKey/);
    await expect(root.action(api.rubrica.users.create, { name: "X", email: "x@exemplo.dev", role: "admin" })).rejects.toThrow(/GateKey/);
    await expect(root.mutation(api.rubrica.users.setRole, { userId: root.userId, role: "admin" })).rejects.toThrow(/GateKey/);
    await expect(root.mutation(api.rubrica.users.suspend, { userId: root.userId })).rejects.toThrow(/GateKey/);
    await expect(root.mutation(api.rubrica.users.reactivate, { userId: root.userId })).rejects.toThrow(/GateKey/);
    await expect(root.mutation(api.rubrica.users.remove, { userId: root.userId })).rejects.toThrow(/GateKey/);
  });

  it("a gestão pelo GateKey não existe no modo senha", async () => {
    fake.restore();
    const passwordRoot = await as(t, "root");
    await expect(passwordRoot.action(api.rubrica.users.gatekeyList, {})).rejects.toThrow(/GateKey não está ligado/);
  });

  it("credencial de servidor recusada vira mensagem clara", async () => {
    process.env.GATEKEY_SERVER_SECRET = "errado";
    await expect(root.action(api.rubrica.users.gatekeyList, {})).rejects.toThrow(/credencial de servidor/);
    process.env.GATEKEY_SERVER_SECRET = SERVER_SECRET;
    expect(CLIENT_ID).toBe("rubrica-site");
  });
});
