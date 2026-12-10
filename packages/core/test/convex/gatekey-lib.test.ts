/**
 * Modo de login pelo GateKey: leitura das variáveis, provedores do `auth.config.ts` e
 * leitura do token (papel, e-mail, emissor). Funções puras, sem Convex.
 */
import { describe, expect, it } from "vitest";
import {
  authMode,
  emailOf,
  gatekeyConfig,
  isGateKeyIdentity,
  nameOf,
  roleFromIdentity,
  rubricaAuthProviders,
} from "../../src/convex/lib/gatekey";

const GK = {
  RUBRICA_AUTH: "gatekey",
  GATEKEY_ISSUER: "https://auth.exemplo.dev/t/mmlo/",
  GATEKEY_CLIENT_ID: "rubrica-site",
  GATEKEY_SERVER_SECRET: "segredo",
  CONVEX_SITE_URL: "https://teste-1.convex.site",
};

describe("modo de login", () => {
  it("senha é o padrão; gatekey só com RUBRICA_AUTH=gatekey", () => {
    expect(authMode({})).toBe("password");
    expect(authMode({ RUBRICA_AUTH: "password" })).toBe("password");
    expect(authMode({ RUBRICA_AUTH: " GateKey " })).toBe("gatekey");
    expect(authMode({ RUBRICA_AUTH: "outro" })).toBe("password");
  });

  it("config: issuer sem barra no fim, JWKS e base do servidor com padrão no issuer", () => {
    expect(gatekeyConfig(GK)).toEqual({
      issuer: "https://auth.exemplo.dev/t/mmlo",
      clientId: "rubrica-site",
      jwksUrl: "https://auth.exemplo.dev/t/mmlo/jwks",
      serverBase: "https://auth.exemplo.dev/t/mmlo",
      serverSecret: "segredo",
    });
    expect(
      gatekeyConfig({ ...GK, GATEKEY_JWKS_URL: "http://gk.internal/t/mmlo/jwks", GATEKEY_SERVER_BASE: "http://gk.internal/t/mmlo/" }),
    ).toMatchObject({ jwksUrl: "http://gk.internal/t/mmlo/jwks", serverBase: "http://gk.internal/t/mmlo" });
  });

  it("config: falta de issuer ou client id no modo gatekey é erro claro", () => {
    expect(() => gatekeyConfig({ RUBRICA_AUTH: "gatekey", GATEKEY_CLIENT_ID: "x" })).toThrow(/GATEKEY_ISSUER/);
    expect(() => gatekeyConfig({ RUBRICA_AUTH: "gatekey", GATEKEY_ISSUER: "https://x" })).toThrow(/GATEKEY_CLIENT_ID/);
  });
});

describe("provedores do auth.config.ts", () => {
  it("modo senha: só o Convex Auth do próprio deployment", () => {
    expect(rubricaAuthProviders({ CONVEX_SITE_URL: "https://teste-1.convex.site" })).toEqual([
      { domain: "https://teste-1.convex.site", applicationID: "convex" },
    ]);
  });

  it("modo gatekey: o Convex Auth (tokens do conector de IA) e o GateKey", () => {
    expect(rubricaAuthProviders(GK)).toEqual([
      { domain: "https://teste-1.convex.site", applicationID: "convex" },
      {
        type: "customJwt",
        applicationID: "rubrica-site",
        issuer: "https://auth.exemplo.dev/t/mmlo",
        jwks: "https://auth.exemplo.dev/t/mmlo/jwks",
        algorithm: "RS256",
      },
    ]);
  });
});

const identity = (extra: Record<string, unknown> = {}) => ({
  tokenIdentifier: "x",
  subject: "gk-ana",
  issuer: "https://auth.exemplo.dev/t/mmlo",
  ...extra,
});

describe("leitura do token do GateKey", () => {
  it("reconhece o emissor do GateKey (com ou sem barra) e recusa outro", () => {
    expect(isGateKeyIdentity(identity(), GK)).toBe(true);
    expect(isGateKeyIdentity(identity({ issuer: "https://auth.exemplo.dev/t/mmlo/" }), GK)).toBe(true);
    expect(isGateKeyIdentity(identity({ issuer: "https://teste-1.convex.site" }), GK)).toBe(false);
    expect(isGateKeyIdentity(identity(), {})).toBe(false);
  });

  it("papel = o único perfil do token que é um papel do Rubrica", () => {
    expect(roleFromIdentity(identity({ access: { profiles: ["admin"], scopes: [], modifiers: [] } }))).toBe("admin");
    // Achatado pelo Convex (`access.profiles` em JSON) e só em `grants`.
    expect(roleFromIdentity(identity({ "access.profiles": '["blog-editor"]' }))).toBe("blog-editor");
    expect(roleFromIdentity(identity({ grants: [{ profile: "comercial", scopes: [], modifiers: [], dimensions: {} }] }))).toBe("comercial");
    expect(roleFromIdentity(identity({ access: { profiles: ["gerente"], scopes: [], modifiers: [] } }))).toBeNull();
    expect(roleFromIdentity(identity())).toBeNull();
    // Dois papéis do Rubrica não deveriam existir (perfis exclusivos): na dúvida, nenhum.
    expect(roleFromIdentity(identity({ access: { profiles: ["admin", "root"], scopes: [], modifiers: [] } }))).toBeNull();
  });

  it("e-mail verificado do perfil, em minúsculas; nome do perfil", () => {
    expect(emailOf(identity({ profile: { email: " Ana@Exemplo.DEV ", email_verified: true } }))).toBe("ana@exemplo.dev");
    expect(emailOf(identity({ "profile.email": "bia@exemplo.dev", "profile.email_verified": true }))).toBe("bia@exemplo.dev");
    expect(emailOf(identity({ profile: { email: "ana@exemplo.dev", email_verified: false } }))).toBeNull();
    expect(emailOf(identity())).toBeNull();
    expect(nameOf(identity({ profile: { name: " Ana Souza " } }))).toBe("Ana Souza");
    expect(nameOf(identity())).toBeUndefined();
  });
});

describe("erros da Management API", () => {
  it("lê os dois formatos de erro e traduz os conhecidos", async () => {
    const { apiErrorFrom } = await import("../../src/convex/lib/gatekeyApi");
    const nested = apiErrorFrom(409, { error: { code: "last_holder", message: "x" } });
    expect(nested).toMatchObject({ status: 409, code: "last_holder", message: "O site precisa de pelo menos um root" });
    expect(apiErrorFrom(409, { error: "duplicate_invite", message: "x" })).toMatchObject({ code: "duplicate_invite", message: expect.stringMatching(/convite pendente/) });
    expect(apiErrorFrom(500, null)).toMatchObject({ code: "http_500", message: expect.stringMatching(/GateKey/) });
  });
});
