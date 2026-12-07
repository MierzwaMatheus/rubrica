// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { BackendContext, type Backend } from "../../src/admin/data/backend";
import { RouterProvider } from "../../src/admin/lib/router";
import Consent from "../../src/admin/screens/Consent";

vi.mock("../../src/admin/lib/toast", () => ({ toast: { error: vi.fn(), success: vi.fn() }, Toaster: () => null }));
let enabled = new Set(["ai-connector"]);
let role = "content-editor";
vi.mock("../../src/admin/panel", () => ({
  usePanel: () => ({
    me: { role, email: "ana@exemplo.dev" },
    settings: { name: { "pt-BR": "Site da Ana" } },
    locales: { locales: ["pt-BR"], default: "pt-BR" },
    enabled,
  }),
}));

const REQUEST = {
  serverName: "Rubrica",
  kind: "redirect",
  clientId: "c1",
  clientName: "Claude",
  redirectUri: "https://claude.ai/api/mcp/auth_callback",
  status: "pending",
  scopes: [
    { name: "rubrica:read", description: "Ver o conteúdo do site" },
    { name: "rubrica:write", description: "Criar e editar conteúdo" },
  ],
};

afterEach(() => {
  cleanup();
  enabled = new Set(["ai-connector"]);
  role = "content-editor";
});

function renderAt(url: string, request: unknown = REQUEST) {
  window.history.replaceState(null, "", url);
  const authorize = vi.fn(async () => ({ redirectUrl: null }));
  const backend = {
    mode: "demo",
    useQuery: (ref: Parameters<typeof getFunctionName>[0]) => (getFunctionName(ref) === "rubrica/mcp:getAuthRequest" ? request : undefined),
    useMutation: () => async () => null,
    useAction: (ref: Parameters<typeof getFunctionName>[0]) => (getFunctionName(ref) === "rubrica/mcp:authorize" ? authorize : async () => null),
    useQueryOnce: () => async () => null,
    useAuth: () => ({ isLoading: false, isAuthenticated: true, signIn: async () => {}, signOut: async () => {} }),
  } as unknown as Backend;
  render(
    <BackendContext.Provider value={backend}>
      <RouterProvider>
        <Consent />
      </RouterProvider>
    </BackendContext.Provider>,
  );
  return { authorize };
}

describe("autorizar app de IA", () => {
  it("mostra o app, o retorno, os escopos e a conta, e autoriza", async () => {
    const { authorize } = renderAt("/admin/conectar?request=r1");
    expect(screen.getByRole("heading", { name: "Claude quer acessar Site da Ana" })).toBeTruthy();
    expect(screen.getByText(/não verificado · volta para claude\.ai/)).toBeTruthy();
    expect(screen.getByText("Criar e editar conteúdo")).toBeTruthy();
    expect(screen.getByText(/ana@exemplo\.dev, Editor de conteúdo/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Autorizar" }));
    await waitFor(() => expect(authorize).toHaveBeenCalledWith({ requestId: "r1", approve: true }));
    expect(await screen.findByRole("heading", { name: "Acesso autorizado" })).toBeTruthy();
  });

  it("recusa", async () => {
    const { authorize } = renderAt("/admin/conectar?request=r1");
    fireEvent.click(screen.getByRole("button", { name: "Recusar" }));
    await waitFor(() => expect(authorize).toHaveBeenCalledWith({ requestId: "r1", approve: false }));
    expect(await screen.findByRole("heading", { name: "Acesso recusado" })).toBeTruthy();
  });

  it("link sem pedido, pedido vencido e plugin desligado", () => {
    renderAt("/admin/conectar");
    expect(screen.getByRole("heading", { name: "Link incompleto" })).toBeTruthy();
    cleanup();
    renderAt("/admin/conectar?request=velho", null);
    expect(screen.getByRole("heading", { name: "Pedido não encontrado" })).toBeTruthy();
    cleanup();
    enabled = new Set();
    renderAt("/admin/conectar?request=r1");
    expect(screen.getByRole("heading", { name: "Conector de IA desligado" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Abrir os plugins" })).toBeNull();
    cleanup();
    role = "admin";
    renderAt("/admin/conectar?request=r1");
    expect(screen.getByRole("link", { name: "Abrir os plugins" })).toBeTruthy();
  });

  it("não abre dentro de iframe", () => {
    const top = Object.getOwnPropertyDescriptor(window, "top");
    Object.defineProperty(window, "top", { configurable: true, get: () => ({}) });
    try {
      renderAt("/admin/conectar?request=r1");
      expect(screen.getByText(/abra esta página direto no navegador/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Autorizar" })).toBeNull();
    } finally {
      if (top) Object.defineProperty(window, "top", top);
    }
  });
});
