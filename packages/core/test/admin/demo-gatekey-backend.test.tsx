// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { fileURLToPath } from "node:url";
import { fixtureSource } from "../../src/data/source";
import { createDemoBackend } from "../../src/admin/data/demo";

const fixtures = fileURLToPath(new URL("../../../../apps/demo/fixtures/pessoal", import.meta.url));

describe("backend de demonstração: ganchos de login", () => {
  it("modo gatekey: botão do GateKey entra como root e sair volta ao login", async () => {
    const { backend } = createDemoBackend({ snapshot: await fixtureSource(fixtures).load(), gatekey: true, latency: 0 });
    const { result } = renderHook(() => backend.useAuth());
    expect(result.current).toMatchObject({ mode: "gatekey", isAuthenticated: false, sdkStatus: "unauthenticated" });
    expect(result.current.accountUrl).toMatch(/^https:\/\//);
    await act(async () => result.current.login!());
    expect(result.current.isAuthenticated).toBe(true);
    await act(async () => result.current.signOut());
    expect(result.current.isAuthenticated).toBe(false);
  });

  it("modo padrão: senha, sem login do GateKey", async () => {
    const { backend } = createDemoBackend({ snapshot: await fixtureSource(fixtures).load(), latency: 0 });
    const { result } = renderHook(() => backend.useAuth());
    expect(result.current.mode).toBe("password");
    expect(result.current.login).toBeUndefined();
  });
});
