// @vitest-environment edge-runtime
/**
 * Conector de IA no modo gatekey: o token da conexão é emitido pelo próprio Convex, então o
 * papel é conferido no GateKey a cada chamada (`users.connectorRole`, com cache de 30 s).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetConnectorAccessCache, resetGateKeyTokenCache } from "../../src/convex/lib/gatekeyApi";
import { internal, seedSettings, setup, type T } from "./_setup";
import { installFakeGateKey, linked, type FakeGateKey } from "./gatekeyFake";

let t: T;
let fake: FakeGateKey | null = null;

beforeEach(async () => {
  t = setup();
  await seedSettings(t);
  resetGateKeyTokenCache();
  resetConnectorAccessCache();
});
afterEach(() => {
  fake?.restore();
  fake = null;
});

const role = (userId: string) => t.action(internal.rubrica.users.connectorRole, { userId });

describe("papel do conector de IA", () => {
  it("modo senha: nada a conferir (null)", async () => {
    const userId = await t.run((ctx) => ctx.db.insert("users", { email: "a@exemplo.dev" }));
    expect(await role(userId)).toBeNull();
  });

  it("conta ligada com acesso: o papel atual no GateKey, guardado por alguns segundos", async () => {
    fake = installFakeGateKey();
    const ana = await linked(t, "gk-con-ana", "admin");
    fake.users.set("gk-con-ana", { email: "ana@exemplo.dev", profile: "content-editor" });
    expect(await role(ana.userId)).toEqual({ role: "content-editor" });
    expect(fake.calls).toMatchObject([{ method: "GET", path: "/grants", query: { userId: "gk-con-ana" } }]);
    expect(await role(ana.userId)).toEqual({ role: "content-editor" });
    expect(fake.calls).toHaveLength(1);
  });

  it("suspensa, sem acesso ou com perfil de fora: recusa com o motivo", async () => {
    fake = installFakeGateKey();
    const a = await linked(t, "gk-con-a", "admin");
    const b = await linked(t, "gk-con-b", "admin");
    const c = await linked(t, "gk-con-c", "admin");
    fake.users.set("gk-con-a", { email: "a@exemplo.dev", profile: "admin", suspended: true });
    fake.users.set("gk-con-c", { email: "c@exemplo.dev", profile: "gerente" });
    expect(await role(a.userId)).toEqual({ denied: expect.stringMatching(/suspenso/) });
    expect(await role(b.userId)).toEqual({ denied: expect.stringMatching(/não tem mais acesso/) });
    expect(await role(c.userId)).toEqual({ denied: expect.stringMatching(/Sem permissão/) });
  });

  it("usuário sem conta do GateKey ligada: entrar pelo GateKey e conectar de novo", async () => {
    fake = installFakeGateKey();
    const userId = await t.run((ctx) => ctx.db.insert("users", { email: "velho@exemplo.dev" }));
    expect(await role(userId)).toEqual({ denied: expect.stringMatching(/GateKey/) });
    expect(await role("nao-e-um-id")).toEqual({ denied: expect.stringMatching(/GateKey/) });
    expect(fake.calls).toEqual([]);
  });
});
