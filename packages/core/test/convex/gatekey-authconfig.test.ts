// @vitest-environment edge-runtime
/** `users.authConfig`: como o painel descobre o modo de login em tempo de execução. */
import { afterEach, describe, expect, it } from "vitest";
import { api, setup } from "./_setup";
import { installFakeGateKey, type FakeGateKey } from "./gatekeyFake";

let fake: FakeGateKey | null = null;
afterEach(() => {
  fake?.restore();
  fake = null;
});

describe("users.authConfig", () => {
  it("modo senha (padrão): só o modo, sem login", async () => {
    const t = setup();
    expect(await t.query(api.rubrica.users.authConfig, {})).toEqual({ mode: "password" });
  });

  it("modo gatekey: issuer, clientId e o link da conta, sem segredo e sem login", async () => {
    fake = installFakeGateKey({
      RUBRICA_AUTH: "gatekey",
      GATEKEY_ISSUER: "https://auth.exemplo.app/t/loja/",
      GATEKEY_CLIENT_ID: "rubrica-loja",
      GATEKEY_SERVER_SECRET: "segredo-de-servidor",
    });
    const t = setup();
    const config = await t.query(api.rubrica.users.authConfig, {});
    expect(config).toEqual({
      mode: "gatekey",
      issuer: "https://auth.exemplo.app/t/loja",
      clientId: "rubrica-loja",
      accountUrl: "https://auth.exemplo.app/conta",
    });
    expect(JSON.stringify(config)).not.toContain("segredo");
  });
});
