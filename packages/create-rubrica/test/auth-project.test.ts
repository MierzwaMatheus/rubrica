import { describe, expect, it } from "vitest";
import { ROLES, ROLE_LABELS } from "@rubrica/core/convex/roles";
import { AUTH_CONFIG_SOURCE, LEGACY_AUTH_CONFIG, classifyAuthConfig, gatekeyAccessSchema, gatekeyAdminGuide, gatekeyEnv, normalizeIssuer } from "../src/project/auth";
import { convexOwnedFiles } from "../src/project/convex";
import { repo } from "./helpers";
import { readFileSync } from "node:fs";

describe("auth.config.ts", () => {
  it("o modelo novo usa rubricaAuthProviders do núcleo", () => {
    expect(AUTH_CONFIG_SOURCE).toBe('import { rubricaAuthProviders } from "@rubrica/core/convex/auth-config";\n\nexport default { providers: rubricaAuthProviders() };\n');
    expect(convexOwnedFiles()["convex/auth.config.ts"]).toBe(AUTH_CONFIG_SOURCE);
  });

  it("o projeto de referência (apps/demo) usa o modelo novo", () => {
    expect(readFileSync(repo("apps/demo/convex/auth.config.ts"), "utf-8")).toBe(AUTH_CONFIG_SOURCE);
  });

  it("classifica o arquivo", () => {
    expect(classifyAuthConfig(undefined)).toBe("ausente");
    expect(classifyAuthConfig(AUTH_CONFIG_SOURCE)).toBe("novo");
    expect(classifyAuthConfig(LEGACY_AUTH_CONFIG)).toBe("antigo");
    expect(classifyAuthConfig(LEGACY_AUTH_CONFIG.replace(/\n/g, "\r\n"))).toBe("antigo");
    expect(classifyAuthConfig(`${LEGACY_AUTH_CONFIG}\n\n`)).toBe("antigo");
  });

  it("arquivo personalizado não é tratado como o padrão", () => {
    expect(classifyAuthConfig(LEGACY_AUTH_CONFIG.replace('"convex"', '"outro"'))).toBe("personalizado");
    expect(classifyAuthConfig(LEGACY_AUTH_CONFIG.replace("providers: [", "providers: [\n    { domain: 'https://x', applicationID: 'x' },"))).toBe("personalizado");
  });

  it("personalizado que já chama rubricaAuthProviders está em dia", () => {
    expect(classifyAuthConfig('import { rubricaAuthProviders } from "@rubrica/core/convex/auth-config";\nexport default { providers: [...rubricaAuthProviders(), { domain: "x", applicationID: "y" }] };\n')).toBe("novo");
  });
});

describe("variáveis do GateKey", () => {
  it("monta as variáveis do Convex", () => {
    expect(gatekeyEnv({ issuer: "https://auth.mmlo.app/t/mmlo/", clientId: "rub", secret: "s3gredo" })).toEqual({
      RUBRICA_AUTH: "gatekey",
      GATEKEY_ISSUER: "https://auth.mmlo.app/t/mmlo",
      GATEKEY_CLIENT_ID: "rub",
      GATEKEY_SERVER_SECRET: "s3gredo",
    });
  });

  it("jwks e base de servidor só quando informados; sem segredo não grava o segredo", () => {
    const env = gatekeyEnv({ issuer: "https://a.b/t/x", clientId: "c", jwksUrl: "https://a.b/jwks", serverBase: "https://srv.a.b" });
    expect(env.GATEKEY_JWKS_URL).toBe("https://a.b/jwks");
    expect(env.GATEKEY_SERVER_BASE).toBe("https://srv.a.b");
    expect(env).not.toHaveProperty("GATEKEY_SERVER_SECRET");
    expect(gatekeyEnv({ issuer: "https://a.b", clientId: "c" })).not.toHaveProperty("GATEKEY_JWKS_URL");
  });

  it("normaliza o issuer (sem barra no fim)", () => {
    expect(normalizeIssuer(" https://a.b/t/x/// ")).toBe("https://a.b/t/x");
  });
});

describe("esquema de acesso e instruções para quem administra o GateKey", () => {
  it("6 perfis exclusivos, um por papel, com os rótulos do núcleo; só o root precisa de alguém", () => {
    const schema = gatekeyAccessSchema();
    expect(schema.profiles.map((p) => p.key)).toEqual([...ROLES]);
    for (const p of schema.profiles) {
      expect(p).toMatchObject({ name: ROLE_LABELS[p.key as keyof typeof ROLE_LABELS], dimensions: [], exclusive: true });
      expect("atLeastOne" in p).toBe(p.key === "root");
    }
    expect(schema.profiles.find((p) => p.key === "root")?.atLeastOne).toBe(true);
    expect(schema).toMatchObject({ permissions: [], dimensions: [] });
    expect(schema).not.toHaveProperty("scopes");
    expect(schema).not.toHaveProperty("modifiers");
  });

  it("o texto traz redirecionamentos, back-channel, escopos, perfil do instalador e o JSON; sem segredo", () => {
    const guide = gatekeyAdminGuide({ siteUrl: "https://ana.dev/", convexSiteUrl: "https://ana-123.convex.site/", issuer: "https://auth.mmlo.app/t/mmlo", clientId: "rub-ana" });
    for (const piece of [
      "https://ana.dev/admin/callback",
      "https://ana.dev/admin",
      "http://127.0.0.1/callback",
      "https://ana-123.convex.site/gatekey/logout",
      "grants:read grants:write invites:read invites:write",
      "root",
      "rub-ana",
    ]) expect(guide, piece).toContain(piece);
    expect(guide).not.toContain("ana.dev//");
    expect(guide).toContain(JSON.stringify(gatekeyAccessSchema(), null, 2));
  });

  it("sem o endereço do .convex.site, deixa um espaço reservado", () => {
    expect(gatekeyAdminGuide({ siteUrl: "https://ana.dev", issuer: "https://a.b", clientId: "c" })).toContain("<CONVEX_SITE_URL>/gatekey/logout");
  });
});
