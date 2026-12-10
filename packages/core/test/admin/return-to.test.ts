// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { hasPendingAuthResponse, rememberReturnPath, takeReturnPath } from "../../src/admin/lib/returnTo";

beforeEach(() => sessionStorage.clear());

describe("tela de volta do login", () => {
  it("guarda e entrega uma vez; sem nada, volta ao início do painel", () => {
    rememberReturnPath("/admin/paginas?x=1");
    expect(takeReturnPath()).toBe("/admin/paginas?x=1");
    expect(takeReturnPath()).toBe("/admin");
  });

  it("só aceita caminhos do painel e nunca a própria volta", () => {
    for (const bad of ["https://evil.dev/admin", "//evil.dev", "/outra", "/administrador", "/admin/callback?code=1"]) {
      rememberReturnPath(bad);
      expect(takeReturnPath()).toBe("/admin");
    }
  });

  it("reconhece a resposta pendente do GateKey na URL", () => {
    expect(hasPendingAuthResponse("?code=abc&state=x")).toBe(true);
    expect(hasPendingAuthResponse("?error=access_denied")).toBe(true);
    expect(hasPendingAuthResponse("")).toBe(false);
  });
});
