/**
 * Conector de IA: o endereço do conector online, os apps conectados (com desconectar)
 * e como conectar o Claude, o ChatGPT, o Claude Code e os editores.
 */
import { useState, type ReactNode } from "react";
import { Check, ChevronDown, Copy, Unplug } from "lucide-react";
import { adminBackend } from "virtual:rubrica/admin";
import { api, type McpConnection } from "../data/api";
import { useMutation, useQuery } from "../data/backend";
import { errorMessage } from "../editor/model";
import { PageHeader } from "../Layout";
import { formatDateTime } from "../lib/format";
import { toast } from "../lib/toast";
import { cn } from "../lib/utils";
import { Button } from "../ui/button";
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Spinner } from "../ui/form";

/** `https://<deployment>.convex.cloud` → `https://<deployment>.convex.site/mcp`. */
export function connectorUrl(convexUrl: string | null): string {
  if (!convexUrl) return "https://<seu-deployment>.convex.site/mcp";
  return `${convexUrl.replace(/\/+$/, "").replace(/\.convex\.cloud$/, ".convex.site")}/mcp`;
}

const URL_MCP = connectorUrl(adminBackend.kind === "convex" ? adminBackend.url : null);
const ORIGIN = URL_MCP.replace(/\/mcp$/, "");

function CopyField({ value, label }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Não deu para copiar. Selecione o texto e copie à mão.");
    }
  }
  return (
    <div className="space-y-1">
      {label && <p className="text-xs text-muted-foreground">{label}</p>}
      <div className="flex items-stretch gap-2">
        <code className="min-w-0 flex-1 rounded-md border bg-muted px-3 py-2 text-xs break-all whitespace-pre-wrap">{value}</code>
        <Button type="button" size="sm" variant="secondary" onClick={() => void copy()} aria-label={label ? `Copiar ${label}` : "Copiar"}>
          {copied ? <Check /> : <Copy />}
          {copied ? "Copiado" : "Copiar"}
        </Button>
      </div>
    </div>
  );
}

function Guide({ id, title, subtitle, open, onToggle, children }: { id: string; title: string; subtitle: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-lg border bg-card">
      <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={`guia-${id}`} className="flex w-full items-center justify-between gap-3 p-4 text-left hover:bg-muted/50">
        <span>
          <span className="block font-medium">{title}</span>
          <span className="block text-xs text-muted-foreground">{subtitle}</span>
        </span>
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <div id={`guia-${id}`} className="space-y-3 px-4 pb-4 text-sm">
          {children}
        </div>
      )}
    </section>
  );
}

function Steps({ children, start }: { children: ReactNode; start?: number }) {
  return (
    <ol start={start} className="list-decimal space-y-1.5 pl-5 text-muted-foreground marker:text-muted-foreground">
      {children}
    </ol>
  );
}

function scopeLabel(scopes: string[]): string {
  return scopes.includes("rubrica:write") ? "ver e editar" : "só ver";
}

function Connections() {
  const rows = useQuery(api.mcp.listConnections, {});
  const revoke = useMutation(api.mcp.revokeConnection);
  const [confirming, setConfirming] = useState<string>();
  const [busy, setBusy] = useState<string>();

  async function disconnect(row: McpConnection) {
    setBusy(row.id);
    try {
      await revoke({ id: row.id });
      toast.success(`${row.name} desconectado. Ele perde o acesso na hora.`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(undefined);
      setConfirming(undefined);
    }
  }

  if (rows === undefined)
    return (
      <div className="flex justify-center p-4" role="status">
        <Spinner />
      </div>
    );
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">Nenhum app conectado com a sua conta.</p>;
  return (
    <ul className="divide-y rounded-lg border">
      {rows.map((row) => (
        <li key={row.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="font-medium">{row.name}</p>
            <p className="text-xs text-muted-foreground">
              Conectado em {formatDateTime(row.createdAt)}
              {row.lastUsedAt ? ` · usado em ${formatDateTime(row.lastUsedAt)}` : ""}
            </p>
          </div>
          <Badge variant="secondary">{scopeLabel(row.scopes)}</Badge>
          {confirming === row.id ? (
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={busy === row.id} onClick={() => setConfirming(undefined)}>
                Cancelar
              </Button>
              <Button size="sm" variant="destructive" disabled={busy === row.id} onClick={() => void disconnect(row)}>
                Desconectar
              </Button>
            </div>
          ) : (
            <Button size="sm" variant="outline" onClick={() => setConfirming(row.id)}>
              <Unplug />
              Desconectar
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

type GuideId = "claude" | "chatgpt" | "claudeCode" | "editors" | "manual";

export default function AiConnector() {
  const [open, setOpen] = useState<GuideId | null>("claude");
  const toggle = (id: GuideId) => setOpen((current) => (current === id ? null : id));
  const vscode = JSON.stringify({ servers: { rubrica: { type: "http", url: URL_MCP } } }, null, 2);
  const cursor = JSON.stringify({ mcpServers: { rubrica: { url: URL_MCP } } }, null, 2);

  return (
    <>
      <PageHeader
        title="Conector de IA"
        description="Conecte o Claude, o ChatGPT e outros apps de IA ao site. O app usa a sua conta e só faz o que o seu papel permite no painel."
      />
      <div className="max-w-3xl space-y-6 p-6">
        <Card>
          <CardHeader>
            <CardTitle>Endereço do conector</CardTitle>
            <CardDescription>
              É só isso que o app pede. Na hora de conectar, ele abre o painel: você entra e clica em <strong>Autorizar</strong>. Sua senha nunca passa para o app. Tudo o que o app
              grava aparece em Atividades, marcado como vindo do conector.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <CopyField value={URL_MCP} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Apps conectados</CardTitle>
            <CardDescription>Os seus. Desconectar corta o acesso na hora; para usar de novo, conecte outra vez pelo app.</CardDescription>
          </CardHeader>
          <CardContent>
            <Connections />
          </CardContent>
        </Card>

        <div className="space-y-3">
          <h2 className="text-lg font-semibold">Como conectar</h2>
          <Guide id="claude" title="Claude (site, computador e celular)" subtitle="Conecte uma vez pelo site e use em todos os aparelhos" open={open === "claude"} onToggle={() => toggle("claude")}>
            <Steps>
              <li>
                No computador, abra <strong>claude.ai</strong> e vá em <strong>Configurações → Conectores</strong>.
              </li>
              <li>
                Clique em <strong>Adicionar conector personalizado</strong>.
              </li>
              <li>Dê um nome (por exemplo, o nome do site) e cole o endereço acima.</li>
              <li>
                Clique em <strong>Conectar</strong>. O painel abre: entre e clique em <strong>Autorizar</strong>.
              </li>
              <li>Pronto: o conector aparece também no app do celular e no Claude para computador.</li>
            </Steps>
            <p className="text-xs text-muted-foreground">Toda gravação começa como prévia: o Claude mostra o antes e depois e só grava depois do seu ok.</p>
          </Guide>
          <Guide id="chatgpt" title="ChatGPT" subtitle="Pelo site, com o modo desenvolvedor" open={open === "chatgpt"} onToggle={() => toggle("chatgpt")}>
            <Steps>
              <li>
                Em <strong>chatgpt.com</strong>, abra <strong>Configurações → Apps → Configurações avançadas</strong> e ligue o <strong>Modo desenvolvedor</strong>.
              </li>
              <li>
                Volte em <strong>Apps</strong> e clique em <strong>Criar</strong>.
              </li>
              <li>
                Dê um nome, cole o endereço acima e escolha autenticação <strong>OAuth</strong>.
              </li>
              <li>
                Salve. O painel abre: entre e clique em <strong>Autorizar</strong>.
              </li>
            </Steps>
            <p className="text-xs text-muted-foreground">Em alguns planos do ChatGPT, conectores personalizados só podem ler, não gravar.</p>
          </Guide>
          <Guide id="claudeCode" title="Claude Code (terminal)" subtitle="Um comando e o login no navegador" open={open === "claudeCode"} onToggle={() => toggle("claudeCode")}>
            <Steps>
              <li>No terminal, rode:</li>
            </Steps>
            <CopyField value={`claude mcp add --transport http --scope user rubrica ${URL_MCP}`} />
            <Steps start={2}>
              <li>
                No Claude Code, digite <strong>/mcp</strong>, escolha <strong>rubrica</strong> e <strong>Authenticate</strong>.
              </li>
              <li>
                O navegador abre o painel: entre e clique em <strong>Autorizar</strong>.
              </li>
            </Steps>
            <p className="text-xs text-muted-foreground">Dentro da pasta do projeto, o MCP local (`rubrica mcp`) continua funcionando como antes.</p>
          </Guide>
          <Guide id="editors" title="VS Code e Cursor" subtitle="Arquivo de configuração do editor" open={open === "editors"} onToggle={() => toggle("editors")}>
            <p className="text-muted-foreground">
              <strong>VS Code</strong>: em <code>.vscode/mcp.json</code> (ou <strong>MCP: Add Server</strong> na paleta de comandos):
            </p>
            <CopyField value={vscode} />
            <p className="text-muted-foreground">
              <strong>Cursor</strong>: em <code>~/.cursor/mcp.json</code>:
            </p>
            <CopyField value={cursor} />
          </Guide>
          <Guide id="manual" title="Outros apps (configuração manual)" subtitle="Para qualquer app compatível com MCP" open={open === "manual"} onToggle={() => toggle("manual")}>
            <CopyField label="URL do servidor (Streamable HTTP)" value={URL_MCP} />
            <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
              <li>Autenticação: OAuth 2.1 com PKCE e registro dinâmico de cliente (sem client ID nem secret).</li>
              <li>
                Permissões: <code>rubrica:read</code> (ver) e <code>rubrica:write</code> (editar). Pedindo só a primeira, o app fica só com leitura.
              </li>
            </ul>
            <CopyField label="Descoberta do recurso protegido" value={`${ORIGIN}/.well-known/oauth-protected-resource`} />
            <CopyField label="Servidor de autorização" value={`${ORIGIN}/.well-known/oauth-authorization-server`} />
          </Guide>
        </div>
      </div>
    </>
  );
}
