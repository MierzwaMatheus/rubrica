import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { fixtureSource } from "../../src/data/source";
import { createDemoStore, DEMO_CREDENTIALS } from "../../src/admin/data/demo";
import { api, type GateKeyUserRow, type InviteRow } from "../../src/admin/data/api";

const fixtures = fileURLToPath(new URL("../../../../apps/demo/fixtures/pessoal", import.meta.url));

async function gatekeyStore() {
  const s = createDemoStore({ snapshot: await fixtureSource(fixtures).load(), gatekey: true });
  s.signIn(DEMO_CREDENTIALS.email, DEMO_CREDENTIALS.password);
  return s;
}

describe("demonstração no modo gatekey", () => {
  it("o modo padrão continua sendo senha", async () => {
    const s = createDemoStore({ snapshot: await fixtureSource(fixtures).load() });
    expect(s.query(api.users.authConfig, {})).toEqual({ mode: "password" });
    s.signIn(DEMO_CREDENTIALS.email, DEMO_CREDENTIALS.password);
    expect(s.query(api.users.me, {})).toMatchObject({ authMode: "password" });
  });

  it("informa o modo, o link da conta e o authMode do usuário", async () => {
    const s = await gatekeyStore();
    expect(s.query(api.users.authConfig, {})).toMatchObject({ mode: "gatekey", accountUrl: expect.stringMatching(/^https:\/\//) });
    expect(s.query(api.users.me, {})).toMatchObject({ role: "root", authMode: "gatekey", mustChangePassword: false });
    expect(s.mutate(api.users.ensureGateKeyAccount, {})).toEqual(expect.any(String));
  });

  it("lista quem tem acesso, inclusive quem nunca entrou, e recusa as funções do modo senha", async () => {
    const s = await gatekeyStore();
    const list = s.act(api.users.gatekeyList, {}) as GateKeyUserRow[];
    expect(list.find((u) => u.email === DEMO_CREDENTIALS.email)).toMatchObject({ userId: "u-root", role: "root", suspended: false });
    expect(list.some((u) => u.userId === null)).toBe(true);
    expect(() => s.query(api.users.list, {})).toThrow(/geridos pelo GateKey/);
    expect(() => s.act(api.users.resetPassword, { userId: "u-editor" })).toThrow(/GateKey/);
  });

  it("convida: e-mail novo fica pendente, quem já tem conta recebe o acesso na hora", async () => {
    const s = await gatekeyStore();
    const pending = s.act(api.users.gatekeyInvite, { email: " Novo@Exemplo.dev ", role: "blog-editor" });
    expect(pending).toMatchObject({ status: "pending", email: "novo@exemplo.dev", role: "blog-editor", emailSent: true });
    expect(() => s.act(api.users.gatekeyInvite, { email: "novo@exemplo.dev", role: "blog-editor" })).toThrow(/convite pendente/);
    const invites = s.act(api.users.listInvites, {}) as InviteRow[];
    expect(invites.map((i) => i.email)).toContain("novo@exemplo.dev");
    expect(s.act(api.users.gatekeyInvite, { email: "editora@rubrica.dev", role: "admin" })).toMatchObject({ status: "granted" });
    s.act(api.users.revokeInvite, { inviteId: invites.find((i) => i.email === "novo@exemplo.dev")!.id });
    expect((s.act(api.users.listInvites, {}) as InviteRow[]).map((i) => i.email)).not.toContain("novo@exemplo.dev");
  });

  it("papel, suspensão e remoção pelo id do GateKey, sem agir em si mesmo nem no último root", async () => {
    const s = await gatekeyStore();
    const list = () => s.act(api.users.gatekeyList, {}) as GateKeyUserRow[];
    const self = list().find((u) => u.userId === "u-root")!;
    const editor = list().find((u) => u.userId === "u-editor")!;
    s.act(api.users.gatekeySetRole, { gatekeyUserId: editor.gatekeyUserId, role: "comercial" });
    expect(list().find((u) => u.userId === "u-editor")!.role).toBe("comercial");
    s.act(api.users.gatekeySuspend, { gatekeyUserId: editor.gatekeyUserId });
    expect(list().find((u) => u.userId === "u-editor")!.suspended).toBe(true);
    s.act(api.users.gatekeyReactivate, { gatekeyUserId: editor.gatekeyUserId });
    expect(list().find((u) => u.userId === "u-editor")!.suspended).toBe(false);
    expect(() => s.act(api.users.gatekeySetRole, { gatekeyUserId: self.gatekeyUserId, role: "admin" })).toThrow("Você não pode mudar o próprio papel");
    expect(() => s.act(api.users.gatekeySuspend, { gatekeyUserId: self.gatekeyUserId })).toThrow("Você não pode suspender a si mesmo");
    expect(() => s.act(api.users.gatekeyRemove, { gatekeyUserId: self.gatekeyUserId })).toThrow("Você não pode remover a si mesmo");
    s.act(api.users.gatekeyRemove, { gatekeyUserId: editor.gatekeyUserId });
    expect(list().some((u) => u.userId === "u-editor")).toBe(false);
  });

  it("só root gere usuários", async () => {
    const s = await gatekeyStore();
    s.signOut();
    s.signIn("editora@rubrica.dev", "Editora2026!x");
    expect(() => s.act(api.users.gatekeyList, {})).toThrow(/Sem permissão/);
  });

  it("o último root não sai: rebaixar o outro root deixa só um, e o único não é tocado", async () => {
    const s = await gatekeyStore();
    const list = () => s.act(api.users.gatekeyList, {}) as GateKeyUserRow[];
    const second = s.act(api.users.gatekeyInvite, { email: "editora@rubrica.dev", role: "admin" }) as { gatekeyUserId: string };
    s.act(api.users.gatekeySetRole, { gatekeyUserId: second.gatekeyUserId, role: "root" });
    s.act(api.users.gatekeySetRole, { gatekeyUserId: second.gatekeyUserId, role: "admin" });
    expect(list().filter((u) => u.role === "root")).toHaveLength(1);
  });
});
