import { describe, expect, it } from "vitest";
import { authOf, validateAuth } from "../src/state";
import { sampleState } from "./helpers";

describe("rubrica.json: auth", () => {
  it("sem a chave, o login é por senha", () => {
    expect(authOf(sampleState())).toEqual({ mode: "senha" });
    expect(validateAuth(undefined)).toEqual([]);
  });

  it("aceita senha e gatekey com issuer e clientId", () => {
    expect(validateAuth({ mode: "senha" })).toEqual([]);
    expect(validateAuth({ mode: "gatekey", issuer: "https://auth.mmlo.app/t/mmlo", clientId: "rubrica-ana" })).toEqual([]);
    expect(authOf(sampleState({ auth: { mode: "gatekey", issuer: "https://a.b/t/x", clientId: "c" } }))).toEqual({ mode: "gatekey", issuer: "https://a.b/t/x", clientId: "c" });
  });

  it("aceita http só em localhost", () => {
    expect(validateAuth({ mode: "gatekey", issuer: "http://localhost:3000/t/x", clientId: "c" })).toEqual([]);
    expect(validateAuth({ mode: "gatekey", issuer: "http://auth.exemplo.com", clientId: "c" })).not.toEqual([]);
  });

  it("recusa modo desconhecido, campos faltando e issuer inválido", () => {
    expect(validateAuth({ mode: "oauth" })).not.toEqual([]);
    expect(validateAuth({ mode: "gatekey", clientId: "c" })).not.toEqual([]);
    expect(validateAuth({ mode: "gatekey", issuer: "https://a.b" })).not.toEqual([]);
    expect(validateAuth({ mode: "gatekey", issuer: "isto não é url", clientId: "c" })).not.toEqual([]);
    expect(validateAuth("gatekey")).not.toEqual([]);
  });

  it("nunca guarda segredo no arquivo", () => {
    const problems = validateAuth({ mode: "gatekey", issuer: "https://a.b", clientId: "c", serverSecret: "x" });
    expect(problems.join(" ")).toMatch(/serverSecret/);
    expect(validateAuth({ mode: "senha", secret: "x" })).not.toEqual([]);
  });
});
