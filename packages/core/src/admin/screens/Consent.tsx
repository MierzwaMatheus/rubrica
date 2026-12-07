/**
 * Autorizar um app de IA (conector online, `/admin/conectar?request=<id>`). O app
 * (Claude, ChatGPT...) abre esta página no navegador; a pessoa entra com a conta do
 * painel e autoriza ou recusa. Fica fora do layout do painel e não abre em iframe.
 */
import { useState } from "react";
import { Check, ShieldAlert, ShieldCheck } from "lucide-react";
import { ROLE_LABELS } from "../../convex/lib/roles";
import { api } from "../data/api";
import { useAction, useQuery } from "../data/backend";
import { errorMessage } from "../editor/model";
import { Link, useRouter } from "../lib/router";
import { usePanel } from "../panel";
import { Button } from "../ui/button";
import { Alert, Card, CardContent, CardDescription, CardHeader, CardTitle, Spinner } from "../ui/form";

/** Plugin do conector (o mesmo id de `@rubrica/mcp/convex`). */
export const AI_CONNECTOR_PLUGIN = "ai-connector";

export function isFramed(): boolean {
  try {
    return window.top !== window.self;
  } catch {
    return true;
  }
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4">
      <div className="w-full max-w-md">{children}</div>
    </main>
  );
}

function Message({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h1">{title}</CardTitle>
        {children && <CardDescription>{children}</CardDescription>}
      </CardHeader>
    </Card>
  );
}

function hostOf(uri: string | undefined): string | null {
  try {
    return uri ? new URL(uri).host : null;
  } catch {
    return null;
  }
}

function ConsentCard({ requestId }: { requestId: string }) {
  const panel = usePanel();
  const request = useQuery(api.mcp.getAuthRequest, { requestId });
  const authorize = useAction(api.mcp.authorize);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<"approved" | "denied" | null>(null);
  const [error, setError] = useState<string>();

  if (request === undefined)
    return (
      <div className="flex justify-center p-6" role="status">
        <Spinner />
      </div>
    );
  if (request === null) return <Message title="Pedido não encontrado">Este link expirou ou já foi usado. Volte ao app que pediu acesso e conecte de novo.</Message>;
  const status = done ?? request.status;
  if (status !== "pending") {
    return (
      <Message title={status === "denied" ? "Acesso recusado" : "Acesso autorizado"}>
        {status === "denied" ? "O app não recebeu acesso. Pode fechar esta página." : "Pode fechar esta página e voltar para o app."}
      </Message>
    );
  }
  if (request.kind !== "redirect") return <Message title="Pedido não suportado">Este tipo de conexão não é aceito pelo site.</Message>;

  const siteName = panel.settings?.name?.[panel.locales.default] ?? Object.values(panel.settings?.name ?? {})[0] ?? "este site";
  const appName = request.clientName || "Um app";
  const back = hostOf(request.redirectUri);

  async function decide(approve: boolean) {
    setBusy(true);
    setError(undefined);
    try {
      const { redirectUrl } = await authorize({ requestId, approve });
      setDone(approve ? "approved" : "denied");
      if (redirectUrl) window.location.assign(redirectUrl);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-3">
          <ShieldCheck className="size-7 shrink-0 text-primary" aria-hidden />
          <div>
            <CardTitle as="h1">
              {appName} quer acessar {siteName}
            </CardTitle>
            <CardDescription>
              Nome informado pelo próprio app, não verificado{back ? ` · volta para ${back}` : ""}
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">Se você autorizar, ele vai poder:</p>
          <ul className="space-y-2">
            {request.scopes.map((scope) => (
              <li key={scope.name} className="flex items-start gap-2 text-sm">
                <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                {scope.description}
              </li>
            ))}
          </ul>
        </div>
        <p className="text-xs text-muted-foreground">
          O app age com a sua conta ({panel.me.email ?? "sem e-mail"}, {ROLE_LABELS[panel.me.role]}) e só faz o que o seu papel permite no painel. Sua senha não é compartilhada. Para
          desconectar, use <strong>Conector de IA</strong> no painel.
        </p>
        {error && <Alert variant="destructive">{error}</Alert>}
        <div className="flex gap-3">
          <Button type="button" variant="outline" className="flex-1" disabled={busy} onClick={() => void decide(false)}>
            Recusar
          </Button>
          <Button type="button" className="flex-1" disabled={busy} onClick={() => void decide(true)}>
            Autorizar
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

/** Página inteira; o login (quando falta) é o do painel, antes desta tela. */
export default function Consent() {
  const panel = usePanel();
  const { search } = useRouter();
  const requestId = search.get("request");

  if (isFramed()) {
    return (
      <Shell>
        <Alert variant="destructive">
          <ShieldAlert />
          <p>Por segurança, abra esta página direto no navegador.</p>
        </Alert>
      </Shell>
    );
  }
  if (!requestId) {
    return (
      <Shell>
        <Message title="Link incompleto">Abra o link que o app de IA gerou ao pedir acesso ao site.</Message>
      </Shell>
    );
  }
  if (!panel.enabled.has(AI_CONNECTOR_PLUGIN)) {
    const canEnable = panel.me.role === "root" || panel.me.role === "admin";
    return (
      <Shell>
        <Message title="Conector de IA desligado">
          {canEnable ? "Ligue o plugin “Conector de IA” e abra este link de novo." : "Peça para quem administra o site ligar o plugin “Conector de IA” e conecte o app de novo."}
        </Message>
        {canEnable && (
          <Button asChild variant="outline" size="sm" className="mt-4">
            <Link to="/admin/plugins">Abrir os plugins</Link>
          </Button>
        )}
      </Shell>
    );
  }
  return (
    <Shell>
      <ConsentCard requestId={requestId} />
    </Shell>
  );
}
