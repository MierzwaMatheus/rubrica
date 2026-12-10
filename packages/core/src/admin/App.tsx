/** Painel: login, sessão e a tela pedida, com o menu do papel e dos plugins. */
import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { api } from "./data/api";
import { useAuth, useMutation, useQuery } from "./data/backend";
import { errorMessage } from "./editor/model";
import { CALLBACK_PATH } from "./lib/returnTo";
import { RouterProvider, useRouter } from "./lib/router";
import { Toaster } from "./lib/toast";
import { PanelProvider } from "./panel";
import { Layout } from "./Layout";
import { ChangePasswordScreen, FirstAccessScreen, GateKeyCallback, GateKeyLoginScreen, LoginScreen, NoRoleScreen } from "./screens/auth";
import { ScreenOutlet } from "./screens";

/** Autorização de app de IA: sem o layout do painel (é a página que o app abre). */
const CONSENT_PATH = "/admin/conectar";
const Consent = lazy(() => import("./screens/Consent"));
import { Alert, Spinner } from "./ui/form";
import { Button } from "./ui/button";

export function Loading({ label = "Carregando…" }: { label?: string }) {
  return (
    <div className="flex min-h-[40vh] items-center justify-center gap-3 text-sm text-muted-foreground" role="status">
      <Spinner /> {label}
    </div>
  );
}

/** Erro de uma tela (ex.: query recusada) vira aviso, sem derrubar o painel. */
export class ScreenBoundary extends Component<{ children: ReactNode; resetKey: string }, { error?: unknown }> {
  state: { error?: unknown } = {};
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: undefined });
  }
  render() {
    if (this.state.error) {
      return (
        <Alert variant="destructive" className="m-6 flex-col">
          <p className="font-medium">Não foi possível abrir esta tela.</p>
          <p>{errorMessage(this.state.error)}</p>
          <Button variant="outline" size="sm" onClick={() => this.setState({ error: undefined })}>
            Tentar de novo
          </Button>
        </Alert>
      );
    }
    return this.props.children;
  }
}

/** Modo gatekey: liga a conta do GateKey ao usuário do painel, uma vez, depois do login. */
function useEnsureGateKeyAccount(enabled: boolean): { status: "idle" | "ready" | "error"; message: string } {
  const ensure = useMutation(api.users.ensureGateKeyAccount);
  const [state, setState] = useState<{ status: "idle" | "ready" | "error"; message: string }>({ status: "idle", message: "" });
  useEffect(() => {
    if (!enabled) {
      setState({ status: "idle", message: "" });
      return;
    }
    let alive = true;
    ensure({})
      .then(() => alive && setState({ status: "ready", message: "" }))
      .catch((err: unknown) => alive && setState({ status: "error", message: errorMessage(err) }));
    return () => {
      alive = false;
    };
  }, [enabled, ensure]);
  return state;
}

function Gate() {
  const auth = useAuth();
  const gatekey = auth.mode === "gatekey";
  const setupRequired = useQuery(api.users.isSetupRequired, auth.isAuthenticated || gatekey ? "skip" : {});
  const account = useEnsureGateKeyAccount(gatekey && auth.isAuthenticated);
  const ready = !gatekey || account.status === "ready";
  const me = useQuery(api.users.me, auth.isAuthenticated && ready ? {} : "skip");
  const { path, navigate } = useRouter();
  const strayCallback = !gatekey && path === CALLBACK_PATH;
  useEffect(() => {
    if (strayCallback) navigate("/admin", { replace: true, force: true });
  }, [strayCallback, navigate]);

  if (gatekey && path === CALLBACK_PATH) return <GateKeyCallback />;
  if (auth.isLoading || strayCallback) return <Loading />;
  if (!auth.isAuthenticated) {
    if (gatekey) return <GateKeyLoginScreen />;
    if (setupRequired === undefined) return <Loading />;
    return setupRequired ? <FirstAccessScreen /> : <LoginScreen />;
  }
  if (gatekey && account.status === "error") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-4">
        <Alert variant="destructive" className="max-w-sm flex-col">
          <p>{account.message}</p>
          <Button variant="outline" size="sm" onClick={() => auth.signOut()}>
            Sair
          </Button>
        </Alert>
      </main>
    );
  }
  if (!ready || me === undefined) return <Loading />;
  if (me === null || !me.role) return <NoRoleScreen suspended={!!me?.suspended} gatekey={gatekey} />;
  if (!gatekey && me.mustChangePassword) return <ChangePasswordScreen forced />;
  const user = { ...me, role: me.role };
  if (path === CONSENT_PATH) {
    return (
      <PanelProvider me={user} fallback={<Loading />}>
        <Suspense fallback={<Loading />}>
          <Consent />
        </Suspense>
      </PanelProvider>
    );
  }
  return (
    <PanelProvider me={user} fallback={<Loading />}>
      <Layout>
        <ScreenBoundary resetKey={path}>
          <Suspense fallback={<Loading />}>
            <ScreenOutlet />
          </Suspense>
        </ScreenBoundary>
      </Layout>
    </PanelProvider>
  );
}

export function App() {
  return (
    <RouterProvider>
      <Gate />
      <Toaster richColors position="bottom-right" />
    </RouterProvider>
  );
}
