// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { BackendContext, type AuthState, type Backend } from "../../src/admin/data/backend";
import { RouterProvider } from "../../src/admin/lib/router";
import { toast } from "../../src/admin/lib/toast";
import Users from "../../src/admin/screens/Users";
import Account from "../../src/admin/screens/Account";

vi.mock("../../src/admin/lib/toast", () => ({ toast: { error: vi.fn(), success: vi.fn() }, Toaster: () => null }));
vi.mock("../../src/admin/Layout", () => ({
  PageHeader: ({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) => (
    <header>
      <h1>{title}</h1>
      <p>{description}</p>
      {actions}
    </header>
  ),
}));
vi.mock("../../src/admin/panel", () => ({
  usePanel: () => ({ me: { userId: "u-ana", role: "root", email: "ana@exemplo.dev" } }),
}));

type Row = { gatekeyUserId: string; userId: string | null; email: string; name: string | null; role: string | null; suspended: boolean };
const ROWS: Row[] = [
  { gatekeyUserId: "gk-ana", userId: "u-ana", email: "ana@exemplo.dev", name: "Ana", role: "root", suspended: false },
  { gatekeyUserId: "gk-bia", userId: "u-bia", email: "bia@exemplo.dev", name: "Bia", role: "blog-editor", suspended: false },
  { gatekeyUserId: "gk-caio", userId: null, email: "caio@exemplo.dev", name: null, role: "comercial", suspended: false },
  { gatekeyUserId: "gk-dani", userId: "u-dani", email: "dani@exemplo.dev", name: "Dani", role: "content-editor", suspended: true },
];
const INVITES = [{ id: "inv-1", email: "novo@exemplo.dev", role: "admin", expiresAt: Date.UTC(2027, 0, 20, 12) }];

let calls: { name: string; args: unknown }[];
let handlers: Record<string, (args: never) => unknown>;
let auth: Partial<AuthState>;

beforeEach(() => {
  calls = [];
  auth = { mode: "gatekey", accountUrl: "https://auth.exemplo.app/conta" };
  handlers = {
    "users:gatekeyList": () => ROWS,
    "users:listInvites": () => INVITES,
  };
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mount(ui: React.ReactElement) {
  const run = (kind: string) => (ref: Parameters<typeof getFunctionName>[0]) => async (args: unknown) => {
    const name = getFunctionName(ref).replace("rubrica/", "");
    calls.push({ name, args });
    const handler = handlers[name];
    if (!handler) throw new Error(`sem handler para ${kind} ${name}`);
    return handler(args as never);
  };
  const backend = {
    mode: "demo",
    useQuery: () => undefined,
    useMutation: run("mutation"),
    useAction: run("action"),
    useQueryOnce: () => async () => null,
    useAuth: () => ({ isLoading: false, isAuthenticated: true, signIn: async () => {}, signOut: async () => {}, ...auth }),
  } as unknown as Backend;
  return render(
    <BackendContext.Provider value={backend}>
      <RouterProvider>{ui}</RouterProvider>
    </BackendContext.Provider>,
  );
}

const row = (email: string) => screen.getByText(email).closest("li") as HTMLElement;
const called = (name: string) => calls.filter((c) => c.name === name);

describe("Usuários no modo gatekey", () => {
  it("lista quem tem acesso, com suspenso e nunca entrou, sem reiniciar senha", async () => {
    mount(<Users />);
    await screen.findByText("bia@exemplo.dev");
    expect(within(row("caio@exemplo.dev")).getByText("nunca entrou")).toBeTruthy();
    expect(within(row("dani@exemplo.dev")).getByText("suspenso")).toBeTruthy();
    expect(within(row("ana@exemplo.dev")).getByText("(você)")).toBeTruthy();
    expect(screen.queryByLabelText(/Reiniciar a senha/)).toBeNull();
    expect(screen.queryByText("Novo usuário")).toBeNull();
    expect(called("users:list")).toHaveLength(0);
  });

  it("convida: pendente avisa do e-mail, acesso direto avisa que foi liberado", async () => {
    handlers["users:gatekeyInvite"] = (args: { email: string }) =>
      args.email === "novo@exemplo.dev"
        ? { status: "pending", inviteId: "inv-2", email: args.email, role: "blog-editor", expiresAt: 1, emailSent: true }
        : { status: "granted", gatekeyUserId: "gk-x" };
    mount(<Users />);
    await screen.findByText("bia@exemplo.dev");
    fireEvent.change(screen.getByLabelText("E-mail do convite"), { target: { value: "novo@exemplo.dev" } });
    fireEvent.change(screen.getByLabelText("Papel do convite"), { target: { value: "blog-editor" } });
    fireEvent.click(screen.getByRole("button", { name: /Convidar/ }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Convite enviado por e-mail para novo@exemplo.dev."));
    expect(called("users:gatekeyInvite")[0]!.args).toEqual({ email: "novo@exemplo.dev", role: "blog-editor" });
    // recarrega a lista e os convites
    expect(called("users:gatekeyList").length).toBeGreaterThan(1);

    fireEvent.change(screen.getByLabelText("E-mail do convite"), { target: { value: "eva@exemplo.dev" } });
    fireEvent.click(screen.getByRole("button", { name: /Convidar/ }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Acesso liberado para eva@exemplo.dev."));
  });

  it("mostra o erro amigável do convite", async () => {
    handlers["users:gatekeyInvite"] = () => {
      throw new Error("Já existe um convite pendente para esse e-mail");
    };
    mount(<Users />);
    await screen.findByText("bia@exemplo.dev");
    fireEvent.change(screen.getByLabelText("E-mail do convite"), { target: { value: "novo@exemplo.dev" } });
    fireEvent.click(screen.getByRole("button", { name: /Convidar/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Já existe um convite pendente para esse e-mail"));
  });

  it("convites pendentes: lista e revoga", async () => {
    handlers["users:revokeInvite"] = () => null;
    mount(<Users />);
    const section = (await screen.findByText("Convites pendentes")).closest("section") as HTMLElement;
    expect(within(section).getByText("novo@exemplo.dev")).toBeTruthy();
    fireEvent.click(within(section).getByRole("button", { name: "Revogar convite de novo@exemplo.dev" }));
    await waitFor(() => expect(called("users:revokeInvite")[0]!.args).toEqual({ inviteId: "inv-1" }));
  });

  it("troca o papel pelo id do GateKey e mostra o erro do último root", async () => {
    handlers["users:gatekeySetRole"] = (args: { role: string }) => {
      if (args.role === "admin") throw new Error("O site precisa de pelo menos um root");
      return null;
    };
    mount(<Users />);
    await screen.findByText("bia@exemplo.dev");
    const select = screen.getByLabelText("Papel de bia@exemplo.dev");
    fireEvent.change(select, { target: { value: "comercial" } });
    await waitFor(() => expect(called("users:gatekeySetRole")[0]!.args).toEqual({ gatekeyUserId: "gk-bia", role: "comercial" }));
    expect(toast.success).toHaveBeenCalledWith("Papel trocado.");
    fireEvent.change(select, { target: { value: "admin" } });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("O site precisa de pelo menos um root"));
  });

  it("suspende com confirmação e reativa", async () => {
    handlers["users:gatekeySuspend"] = () => null;
    handlers["users:gatekeyReactivate"] = () => null;
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
    mount(<Users />);
    await screen.findByText("bia@exemplo.dev");
    fireEvent.click(screen.getByLabelText("Suspender bia@exemplo.dev"));
    expect(called("users:gatekeySuspend")).toHaveLength(0);
    fireEvent.click(screen.getByLabelText("Suspender bia@exemplo.dev"));
    await waitFor(() => expect(called("users:gatekeySuspend")[0]!.args).toEqual({ gatekeyUserId: "gk-bia" }));
    fireEvent.click(screen.getByLabelText("Reativar dani@exemplo.dev"));
    await waitFor(() => expect(called("users:gatekeyReactivate")[0]!.args).toEqual({ gatekeyUserId: "gk-dani" }));
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("remove o acesso só depois de confirmar", async () => {
    handlers["users:gatekeyRemove"] = () => null;
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
    mount(<Users />);
    await screen.findByText("caio@exemplo.dev");
    fireEvent.click(screen.getByLabelText("Remover o acesso de caio@exemplo.dev"));
    expect(called("users:gatekeyRemove")).toHaveLength(0);
    fireEvent.click(screen.getByLabelText("Remover o acesso de caio@exemplo.dev"));
    await waitFor(() => expect(called("users:gatekeyRemove")[0]!.args).toEqual({ gatekeyUserId: "gk-caio" }));
    expect(confirm.mock.calls[0]![0]).toMatch(/caio@exemplo.dev/);
  });

  it("não age em si mesmo", async () => {
    mount(<Users />);
    await screen.findByText("bia@exemplo.dev");
    expect((screen.getByLabelText("Papel de ana@exemplo.dev") as HTMLSelectElement).disabled).toBe(true);
    expect((screen.getByLabelText("Suspender ana@exemplo.dev") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText("Remover o acesso de ana@exemplo.dev") as HTMLButtonElement).disabled).toBe(true);
  });

  it("falha ao carregar: mostra o motivo", async () => {
    handlers["users:gatekeyList"] = () => {
      throw new Error("Falta a variável GATEKEY_SERVER_SECRET no Convex (gestão de usuários pelo GateKey).");
    };
    mount(<Users />);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("GATEKEY_SERVER_SECRET"));
  });
});

describe("Usuários no modo senha (igual a hoje)", () => {
  it("continua com o botão de novo usuário e sem as funções do GateKey", () => {
    auth = { mode: "password" };
    mount(<Users />);
    expect(screen.getByText("Novo usuário")).toBeTruthy();
    expect(called("users:gatekeyList")).toHaveLength(0);
  });
});

describe("Minha conta", () => {
  it("modo gatekey: link para gerenciar no GateKey, sem troca de senha", () => {
    mount(<Account />);
    const link = screen.getByRole("link", { name: /Gerenciar minha conta no GateKey/ }) as HTMLAnchorElement;
    expect(link.href).toBe("https://auth.exemplo.app/conta");
    expect(screen.queryByText("Trocar senha")).toBeNull();
  });

  it("modo senha: troca de senha como sempre", () => {
    auth = { mode: "password" };
    mount(<Account />);
    expect(screen.getAllByText("Trocar senha").length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: /GateKey/ })).toBeNull();
  });
});
