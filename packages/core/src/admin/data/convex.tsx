/**
 * Backend real: o Convex do projeto. O modo de login vem do próprio backend
 * (`users.authConfig`, em tempo de execução, sem rebuild):
 * - senha: `@convex-dev/auth` (como sempre);
 * - gatekey: OIDC pelo GateKey (`@gatekey/react`) e o token dele no Convex.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ConvexProviderWithAuth, ConvexReactClient, useAction, useConvex, useConvexAuth, useMutation, useQuery } from "convex/react";
import { ConvexAuthProvider, useAuthActions } from "@convex-dev/auth/react";
import { useConvexAuthFromGateKey, GateKeyAccessBoundary } from "../../vendor/gatekey/convex/react";
import { createSessionStorageRefreshStore, describeGateKeyError, GateKeyProvider, useGateKey } from "../../vendor/gatekey/react/index";
import { api, type AuthConfig } from "./api";
import { BackendContext, type Backend } from "./backend";
import { errorMessage } from "../editor/model";
import { CALLBACK_PATH, rememberReturnPath } from "../lib/returnTo";
import { Spinner } from "../ui/form";

const baseBackend: Omit<Backend, "useAuth"> = {
  mode: "convex",
  useQuery: (ref, args) => useQuery(ref, args as never),
  useMutation: (ref) => useMutation(ref) as never,
  useAction: (ref) => useAction(ref) as never,
  useQueryOnce() {
    const client = useConvex();
    return (ref, args) => client.query(ref, args as never);
  },
  async upload(uploadUrl, file) {
    const res = await fetch(uploadUrl, { method: "POST", headers: { "Content-Type": file.type || "application/octet-stream" }, body: file });
    if (!res.ok) throw new Error(`Falha no envio do arquivo (${res.status})`);
    const { storageId } = (await res.json()) as { storageId: string };
    return storageId;
  },
};

const passwordBackend: Backend = {
  ...baseBackend,
  useAuth() {
    const { isLoading, isAuthenticated } = useConvexAuth();
    const actions = useAuthActions();
    return {
      isLoading,
      isAuthenticated,
      mode: "password",
      async signIn(email, password) {
        await actions.signIn("password", { email, password, flow: "signIn" });
      },
      async signOut() {
        await actions.signOut();
      },
    };
  },
};

function gatekeyBackend(accountUrl: string): Backend {
  return {
    ...baseBackend,
    useAuth() {
      const gk = useGateKey();
      const { isLoading, isAuthenticated } = useConvexAuth();
      const loginError = useMemo(() => (gk.error ? describeGateKeyError(gk.error, { appName: "o painel" }) : null), [gk.error]);
      return {
        isLoading,
        isAuthenticated,
        mode: "gatekey",
        accountUrl,
        loginError,
        sdkStatus: gk.status,
        async signIn() {},
        async signOut() {
          await gk.logout();
        },
        async login() {
          rememberReturnPath(window.location.pathname + window.location.search);
          await gk.login();
        },
      };
    },
  };
}

const GATEKEY_SCOPES = ["openid", "profile", "email", "offline_access"];

/**
 * Entrada silenciosa (a pessoa já tem sessão no GateKey): o SDK sai para o GateKey sem
 * passar pelo `login()`, então a tela de volta é guardada aqui. Sem isso, a autorização
 * do conector (`/admin/conectar?request=…`) voltava para o início do painel.
 */
function silentSignIn(url: URL): boolean {
  if (!url.pathname.startsWith(CALLBACK_PATH)) rememberReturnPath(url.pathname + url.search);
  return true;
}

function GateKeyBackend({ client, config, children }: { client: ConvexReactClient; config: Extract<AuthConfig, { mode: "gatekey" }>; children: ReactNode }) {
  const refreshStorage = useMemo(() => createSessionStorageRefreshStore(`rubrica:gk:${config.clientId}`), [config.clientId]);
  const backend = useMemo(() => gatekeyBackend(config.accountUrl), [config.accountUrl]);
  const origin = window.location.origin;
  return (
    <GateKeyProvider
      issuer={config.issuer}
      clientId={config.clientId}
      redirectUri={`${origin}/admin/callback`}
      postLogoutRedirectUri={`${origin}/admin`}
      scopes={GATEKEY_SCOPES}
      refreshStorage={refreshStorage}
      silentSignIn={silentSignIn}
    >
      <ConvexProviderWithAuth client={client} useAuth={useConvexAuthFromGateKey}>
        <GateKeyAccessBoundary>
          <BackendContext.Provider value={backend}>{children}</BackendContext.Provider>
        </GateKeyAccessBoundary>
      </ConvexProviderWithAuth>
    </GateKeyProvider>
  );
}

type Loaded = { config: AuthConfig } | { error: string };

/** Pergunta ao backend como o site entra. Backend antigo (sem a função) = senha. */
function useAuthConfig(client: ConvexReactClient): Loaded | undefined {
  const [loaded, setLoaded] = useState<Loaded>();
  useEffect(() => {
    let alive = true;
    client
      .query(api.users.authConfig, {})
      .then((config) => alive && setLoaded({ config }))
      .catch((err: unknown) => {
        if (!alive) return;
        const message = errorMessage(err);
        setLoaded(/Could not find public function/i.test(message) ? { config: { mode: "password" } } : { error: message });
      });
    return () => {
      alive = false;
    };
  }, [client]);
  return loaded;
}

export function ConvexBackend({ url, children }: { url: string; children: ReactNode }) {
  const client = useMemo(() => new ConvexReactClient(url), [url]);
  const loaded = useAuthConfig(client);
  if (!loaded) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6 text-muted-foreground">
        <Spinner />
      </div>
    );
  }
  if ("error" in loaded) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6 text-center text-sm text-muted-foreground" role="alert">
        <p>Não foi possível falar com o servidor do site. Confira a conexão e recarregue a página.</p>
      </div>
    );
  }
  if (loaded.config.mode === "gatekey") return <GateKeyBackend client={client} config={loaded.config}>{children}</GateKeyBackend>;
  return (
    <ConvexAuthProvider client={client}>
      <BackendContext.Provider value={passwordBackend}>{children}</BackendContext.Provider>
    </ConvexAuthProvider>
  );
}
