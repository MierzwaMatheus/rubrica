// @vitest-environment edge-runtime
/**
 * `users.authConfig`: query pública que diz como entrar (painel e `rubrica mcp login`).
 * Nunca expõe segredo.
 */
import { afterEach, describe, expect, it } from "vitest";
import { api, setup } from "./_setup";
import { GK_ENV, installFakeGateKey, type FakeGateKey } from "./gatekeyFake";

let fake: FakeGateKey | null = null;
afterEach(() => {
  fake?.restore();
  fake = null;
});

describe("authConfig", () => {
  it("modo senha (padrão): só o modo", async () => {
    expect(await setup().query(api.rubrica.users.authConfig, {})).toEqual({ mode: "password" });
  });

  it("modo gatekey: issuer, clientId e a página da conta, sem segredo", async () => {
    fake = installFakeGateKey();
    const config = await setup().query(api.rubrica.users.authConfig, {});
    expect(config).toEqual({
      mode: "gatekey",
      issuer: GK_ENV.GATEKEY_ISSUER,
      clientId: GK_ENV.GATEKEY_CLIENT_ID,
      accountUrl: `${new URL(GK_ENV.GATEKEY_ISSUER).origin}/conta`,
    });
    expect(JSON.stringify(config)).not.toContain(GK_ENV.GATEKEY_SERVER_SECRET);
  });
});
