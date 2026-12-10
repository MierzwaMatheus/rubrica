// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { BackendContext, type AuthState, type Backend } from "../../src/admin/data/backend";
import { App } from "../../src/admin/App";

vi.mock("../../src/admin/lib/toast", () => ({ toast: { error: vi.fn(), success: vi.fn() }, Toaster: () => null }));
vi.mock("../../src/admin/panel", () => ({ PanelProvider: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("../../src/admin/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <div data-testid="layout">{children}</div> }));
vi.mock("../../src/admin/screens", () => ({ ScreenOutlet: () => <p>tela do painel</p> }));

type Me = Record<string, unknown> | null;
interface Setup {
  auth?: Partial<AuthState>;
  me?: Me;
  ensure?: () => Promise<unknown>;
  setupRequired?: boolean;
}

function renderApp({ auth = {}, me = null, ensure = async () => "u1", setupRequired = false }: Setup = {}, url = "/admin") {
  window.history.replaceState(null, "", url);
  const meArgs: unknown[] = [];
  const authState: AuthState = {
    isLoading: false,
    isAuthenticated: false,
    mode: "gatekey",
    signIn: vi.fn(async () => {}),
    signOut: vi.fn(async () => {}),
    login: vi.fn(async () => {}),
    ...auth,
  };
  const backend = {
    mode: "convex",
    useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
      const name = getFunctionName(ref);
      if (name === "rubrica/users:me") {
        meArgs.push(args);
        return args === "skip" ? undefined : me;
      }
      if (name === "rubrica/users:isSetupRequired") return args === "skip" ? undefined : setupRequired;
      return undefined;
    },
    useMutation: (ref: Parameters<typeof getFunctionName>[0]) => (getFunctionName(ref) === "rubrica/users:ensureGateKeyAccount" ? ensure : async () => null),
    useAction: () => async () => null,
    useQueryOnce: () => async () => null,
    useAuth: () => authState,
  } as unknown as Backend;
  render(
    <BackendContext.Provider value={backend}>
      <App />
    </BackendContext.Provider>,
  );
  return { authState, meArgs };
}

beforeEach(() => sessionStorage.clear());
afterEach(cleanup);

const ROOT = { userId: "u1", email: "ana@exemplo.dev", name: "Ana", role: "root", suspended: false, mustChangePassword: false, authMode: "gatekey" };

describe("painel no modo gatekey", () => {
  it("sem login: um botão só, sem e-mail, senha nem primeiro acesso", async () => {
    const { authState } = renderApp({ setupRequired: true });
    const button = screen.getByRole("button", { name: /Entrar com GateKey/ });
    expect(screen.queryByLabelText(/E-mail/)).toBeNull();
    expect(screen.queryByLabelText(/Senha/)).toBeNull();
    expect(screen.queryByText(/Primeiro acesso/)).toBeNull();
    fireEvent.click(button);
    expect(authState.login).toHaveBeenCalled();
  });

  it("mostra o erro do login em pt-BR", () => {
    renderApp({ auth: { loginError: { message: "Seu acesso foi suspenso.", code: "access_denied" } } });
    expect(screen.getByRole("alert").textContent).toContain("Seu acesso foi suspenso.");
  });

  it("logado: liga a conta antes de perguntar quem é e abre o painel, sem exigir troca de senha", async () => {
    const ensure = vi.fn(async () => "u1");
    const { meArgs } = renderApp({ auth: { isAuthenticated: true }, me: { ...ROOT, mustChangePassword: true }, ensure });
    await waitFor(() => expect(screen.getByText("tela do painel")).toBeTruthy());
    expect(ensure).toHaveBeenCalledTimes(1);
    expect(meArgs[0]).toBe("skip");
    expect(meArgs.at(-1)).toEqual({});
    expect(screen.queryByText(/Crie a sua senha/)).toBeNull();
  });

  it("sem papel: aviso para pedir a quem administra o site, e dá para sair", async () => {
    const { authState } = renderApp({ auth: { isAuthenticated: true }, me: { ...ROOT, role: null } });
    await waitFor(() => expect(screen.getByText("Sem acesso a este painel. Peça a quem administra o site.")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Sair" }));
    expect(authState.signOut).toHaveBeenCalled();
  });

  it("falha ao ligar a conta: mostra a mensagem e oferece sair", async () => {
    renderApp({ auth: { isAuthenticated: true }, ensure: async () => Promise.reject(new Error("Este e-mail já está ligado a outra conta do GateKey")) });
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("já está ligado a outra conta"));
    expect(screen.getByRole("button", { name: "Sair" })).toBeTruthy();
  });
});

describe("volta do GateKey (/admin/callback)", () => {
  it("enquanto a URL ainda tem o code, espera; depois leva à tela de origem", async () => {
    sessionStorage.setItem("rubrica:returnTo", "/admin/paginas");
    renderApp({ auth: { sdkStatus: "unauthenticated" } }, "/admin/callback?code=abc&state=x");
    expect(screen.getByText("Entrando…")).toBeTruthy();
    // O SDK consome o code e limpa a URL: só então a tela de volta decide.
    window.history.replaceState(null, "", "/admin/callback");
    await waitFor(() => expect(window.location.pathname).toBe("/admin/paginas"), { timeout: 2000 });
  });

  it("sem sessão no GateKey (login silencioso sem sessão): não fica preso em Entrando…", async () => {
    renderApp({ auth: { sdkStatus: "unauthenticated" } }, "/admin/callback");
    await waitFor(() => expect(window.location.pathname).toBe("/admin"));
    expect(screen.getByRole("button", { name: /Entrar com GateKey/ })).toBeTruthy();
  });

  it("logado: volta para onde estava", async () => {
    sessionStorage.setItem("rubrica:returnTo", "/admin/paginas");
    renderApp({ auth: { isAuthenticated: true, sdkStatus: "authenticated" }, me: ROOT }, "/admin/callback");
    await waitFor(() => expect(window.location.pathname).toBe("/admin/paginas"));
  });

  it("erro do GateKey: volta ao início com o erro na tela de entrada", async () => {
    renderApp({ auth: { sdkStatus: "unauthenticated", loginError: { message: "Sem convite", code: "access_denied" } } }, "/admin/callback?error=access_denied");
    await waitFor(() => expect(window.location.pathname).toBe("/admin"));
    expect(screen.getByRole("alert").textContent).toContain("Sem convite");
  });
});

describe("modo senha (igual a hoje)", () => {
  it("sem login: e-mail e senha", () => {
    renderApp({ auth: { mode: "password" } });
    expect(screen.getByLabelText("E-mail")).toBeTruthy();
    expect(screen.getByLabelText("Senha")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /GateKey/ })).toBeNull();
  });

  it("sem root: primeiro acesso", () => {
    renderApp({ auth: { mode: undefined }, setupRequired: true });
    expect(screen.getByText("Primeiro acesso")).toBeTruthy();
  });

  it("senha temporária força a troca", async () => {
    renderApp({ auth: { mode: "password", isAuthenticated: true }, me: { ...ROOT, authMode: "password", mustChangePassword: true } });
    await waitFor(() => expect(screen.getByText("Crie a sua senha")).toBeTruthy());
  });
});
