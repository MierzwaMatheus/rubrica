// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";

const state = vi.hoisted(() => ({
  config: { mode: "password" } as unknown,
  queryError: null as Error | null,
  providerProps: null as Record<string, unknown> | null,
  storeKey: null as string | null,
  authProvider: 0,
  withAuth: 0,
  gk: { login: vi.fn(async () => {}), logout: vi.fn(async () => {}), error: null as Error | null, status: "unauthenticated" as const },
  convexAuth: { isLoading: false, isAuthenticated: false },
}));

vi.mock("convex/react", () => ({
  ConvexReactClient: class {
    query = vi.fn(async () => {
      if (state.queryError) throw state.queryError;
      return state.config;
    });
  },
  ConvexProviderWithAuth: ({ children }: { children: ReactNode }) => ((state.withAuth += 1), (<>{children}</>)),
  useConvexAuth: () => state.convexAuth,
  useQuery: vi.fn(),
  useMutation: vi.fn(),
  useAction: vi.fn(),
  useConvex: vi.fn(),
}));
vi.mock("@convex-dev/auth/react", () => ({
  ConvexAuthProvider: ({ children }: { children: ReactNode }) => ((state.authProvider += 1), (<>{children}</>)),
  useAuthActions: () => ({ signIn: vi.fn(), signOut: vi.fn() }),
}));
vi.mock("../../src/vendor/gatekey/react/index", () => ({
  GateKeyProvider: ({ children, ...props }: { children: ReactNode } & Record<string, unknown>) => ((state.providerProps = props), (<>{children}</>)),
  createSessionStorageRefreshStore: (key: string) => ((state.storeKey = key), { key }),
  useGateKey: () => state.gk,
  describeGateKeyError: (e: Error) => ({ message: `amigável: ${e.message}`, code: "x" }),
}));
vi.mock("../../src/vendor/gatekey/convex/react", () => ({
  useConvexAuthFromGateKey: () => ({ isLoading: false, isAuthenticated: false, fetchAccessToken: async () => null }),
  GateKeyAccessBoundary: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

import { ConvexBackend } from "../../src/admin/data/convex";
import { useAuth } from "../../src/admin/data/backend";

function Probe() {
  const auth = useAuth();
  return (
    <div>
      <p data-testid="mode">{auth.mode}</p>
      <p data-testid="account">{auth.accountUrl ?? ""}</p>
      <p data-testid="error">{auth.loginError?.message ?? ""}</p>
      <button onClick={() => void auth.login?.()}>login</button>
      <button onClick={() => void auth.signOut()}>logout</button>
    </div>
  );
}

beforeEach(() => {
  state.config = { mode: "password" };
  state.queryError = null;
  state.providerProps = null;
  state.storeKey = null;
  state.authProvider = 0;
  state.withAuth = 0;
  state.gk.error = null;
  state.gk.login.mockClear();
  state.gk.logout.mockClear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/admin/paginas");
});
afterEach(cleanup);

const GK = { mode: "gatekey", issuer: "https://auth.exemplo.app/t/loja", clientId: "rubrica-loja", accountUrl: "https://auth.exemplo.app/conta" };

describe("backend do Convex escolhe o login em tempo de execução", () => {
  it("modo senha: provedor de senha de sempre, sem GateKey", async () => {
    render(<ConvexBackend url="https://x.convex.cloud"><Probe /></ConvexBackend>);
    await waitFor(() => expect(screen.getByTestId("mode").textContent).toBe("password"));
    expect(state.authProvider).toBeGreaterThan(0);
    expect(state.providerProps).toBeNull();
  });

  it("backend sem authConfig (versão antiga): segue no modo senha", async () => {
    state.queryError = new Error("[CONVEX Q(rubrica/users:authConfig)] Could not find public function for 'rubrica/users:authConfig'");
    render(<ConvexBackend url="https://x.convex.cloud"><Probe /></ConvexBackend>);
    await waitFor(() => expect(screen.getByTestId("mode").textContent).toBe("password"));
  });

  it("modo gatekey: provedor do GateKey com a volta em /admin/callback e a sessão por site", async () => {
    state.config = GK;
    render(<ConvexBackend url="https://x.convex.cloud"><Probe /></ConvexBackend>);
    await waitFor(() => expect(screen.getByTestId("mode").textContent).toBe("gatekey"));
    expect(state.authProvider).toBe(0);
    expect(state.withAuth).toBeGreaterThan(0);
    expect(state.providerProps).toMatchObject({
      issuer: GK.issuer,
      clientId: GK.clientId,
      redirectUri: `${window.location.origin}/admin/callback`,
    });
    expect(state.storeKey).toBe("rubrica:gk:rubrica-loja");
    expect(screen.getByTestId("account").textContent).toBe(GK.accountUrl);
  });

  it("login guarda a tela atual e abre o GateKey; sair usa o logout do GateKey", async () => {
    state.config = GK;
    render(<ConvexBackend url="https://x.convex.cloud"><Probe /></ConvexBackend>);
    await waitFor(() => expect(screen.getByTestId("mode").textContent).toBe("gatekey"));
    screen.getByText("login").click();
    await waitFor(() => expect(state.gk.login).toHaveBeenCalled());
    expect(sessionStorage.getItem("rubrica:returnTo")).toBe("/admin/paginas");
    screen.getByText("logout").click();
    await waitFor(() => expect(state.gk.logout).toHaveBeenCalled());
  });

  it("entrada silenciosa (já logado no GateKey) também guarda a tela: a autorização do conector volta para /admin/conectar", async () => {
    state.config = GK;
    render(<ConvexBackend url="https://x.convex.cloud"><Probe /></ConvexBackend>);
    await waitFor(() => expect(screen.getByTestId("mode").textContent).toBe("gatekey"));
    const silent = state.providerProps!.silentSignIn as (url: URL) => boolean;
    expect(typeof silent).toBe("function");
    expect(silent(new URL("https://ana.dev/admin/conectar?request=mcp_req_1"))).toBe(true);
    expect(sessionStorage.getItem("rubrica:returnTo")).toBe("/admin/conectar?request=mcp_req_1");
    // Na volta do GateKey não sobrescreve o destino guardado.
    silent(new URL("https://ana.dev/admin/callback?code=x"));
    expect(sessionStorage.getItem("rubrica:returnTo")).toBe("/admin/conectar?request=mcp_req_1");
  });

  it("erro do SDK vira mensagem amigável na tela de entrada", async () => {
    state.config = GK;
    state.gk.error = new Error("access_denied");
    render(<ConvexBackend url="https://x.convex.cloud"><Probe /></ConvexBackend>);
    await waitFor(() => expect(screen.getByTestId("error").textContent).toBe("amigável: access_denied"));
  });

  it("servidor fora do ar: avisa em vez de cair no login por senha", async () => {
    state.queryError = new Error("Failed to fetch");
    render(<ConvexBackend url="https://x.convex.cloud"><Probe /></ConvexBackend>);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Não foi possível falar com o servidor"));
    expect(screen.queryByTestId("mode")).toBeNull();
  });
});
