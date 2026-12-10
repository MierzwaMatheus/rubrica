// @vitest-environment edge-runtime
/** `POST /gatekey/logout`: back-channel logout do GateKey (logout_token assinado pelo JWKS). */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setup, type T } from "./_setup";
import { installFakeGateKey, logoutToken, type FakeGateKey } from "./gatekeyFake";

let t: T;
let fake: FakeGateKey | null = null;

beforeEach(() => {
  t = setup();
});
afterEach(() => {
  fake?.restore();
  fake = null;
});

const post = (token?: string) =>
  t.fetch("/gatekey/logout", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: token === undefined ? "" : new URLSearchParams({ logout_token: token }).toString(),
  });

const revocations = () => t.run((ctx) => ctx.db.query("gatekeyRevocations").collect());

describe("back-channel logout", () => {
  it("modo senha: a rota não existe para o site", async () => {
    expect((await post(await logoutToken({ sub: "gk-a", gv: 2 }))).status).toBe(404);
    expect(await revocations()).toEqual([]);
  });

  it("logout_token válido grava o corte e responde 204", async () => {
    fake = installFakeGateKey();
    const res = await post(await logoutToken({ sub: "gk-a", gv: 4 }));
    expect(res.status).toBe(204);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await revocations()).toMatchObject([{ sub: "gk-a", gv: 4 }]);
  });

  it("sem token, com outro público ou sem o typ de logout: 400 e nada gravado", async () => {
    fake = installFakeGateKey();
    expect((await post()).status).toBe(400);
    expect((await post("nao-e-um-jwt")).status).toBe(400);
    expect((await post(await logoutToken({ sub: "gk-a", gv: 4, aud: "outro-app" }))).status).toBe(400);
    expect((await post(await logoutToken({ sub: "gk-a", gv: 4, typ: "JWT" }))).status).toBe(400);
    expect(await revocations()).toEqual([]);
  });
});
