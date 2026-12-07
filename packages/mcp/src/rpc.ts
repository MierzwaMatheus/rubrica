/**
 * Respostas às mensagens do MCP (ferramentas, recursos e prompts), iguais no servidor
 * local (stdio) e no conector online (Convex).
 */
import { blockResource, catalogBlocks, catalogMarkdown, PROMPTS, recipesMarkdown, themeSummary, writingGuide } from "./guide";
import type { Runtime } from "./runtime";

/** Método que o servidor não conhece, ou parâmetro que não existe (erro JSON-RPC). */
export class RpcError extends Error {
  constructor(
    message: string,
    readonly code: number = -32602,
  ) {
    super(message);
    this.name = "RpcError";
  }
}

export const RPC_METHODS = ["tools/list", "tools/call", "resources/list", "resources/read", "prompts/list", "prompts/get"] as const;
export type RpcMethod = (typeof RPC_METHODS)[number];

type Params = Record<string, unknown>;

export async function listResources(runtime: Runtime) {
  const state = await runtime.ensureState();
  return {
    resources: [
      { uri: "rubrica://guia/escrita", name: "Regras de escrita", description: "Idiomas, h1 do hero, links (inclusive whatsapp:), faixa de aviso, imagens e como gravar com segurança.", mimeType: "text/markdown" },
      { uri: "rubrica://blocos/catalogo", name: "Catálogo de blocos", description: "Os tipos de bloco do site (núcleo e projeto), com quando usar, variações do tema e campos.", mimeType: "text/markdown" },
      { uri: "rubrica://receitas", name: "Receitas de página", description: "A lista de blocos de cada página padrão, na receita do tema para o tipo do site.", mimeType: "text/markdown" },
      { uri: "rubrica://site/estado", name: "Estado do site", description: "Papel, idiomas, tema, plugins e ferramentas disponíveis agora.", mimeType: "application/json" },
      ...catalogBlocks(state).map((b) => ({ uri: `rubrica://blocos/${b.type}`, name: `Bloco ${b.type}`, description: b.guidance?.use ?? b.description, mimeType: "application/json" })),
    ],
  };
}

export async function readResource(runtime: Runtime, uri: string) {
  const state = await runtime.ensureState();
  const reply = (mimeType: string, body: string) => ({ contents: [{ uri, mimeType, text: body }] });
  if (uri === "rubrica://guia/escrita") return reply("text/markdown", writingGuide());
  if (uri === "rubrica://blocos/catalogo") return reply("text/markdown", catalogMarkdown(state));
  if (uri === "rubrica://receitas") return reply("text/markdown", recipesMarkdown(state));
  if (uri === "rubrica://site/estado") {
    return reply(
      "application/json",
      JSON.stringify(
        {
          loggedIn: !!state.me,
          role: state.me?.role ?? null,
          convex: { host: new URL(runtime.project.convexUrl).hostname, environment: runtime.project.environment },
          site: state.settings && { kind: state.settings.kind, url: state.settings.url, locales: state.settings.locales, theme: state.settings.theme },
          theme: themeSummary(state),
          blockCatalog: state.catalog.source,
          plugins: state.plugins.map((p) => ({ id: p.id, enabled: p.enabled })),
          tools: runtime.toolNames(),
          ...(state.problem ? { problem: state.problem } : {}),
        },
        null,
        2,
      ),
    );
  }
  const block = /^rubrica:\/\/blocos\/([a-z0-9-]+)$/.exec(uri);
  const data = block ? blockResource(block[1]!, state) : null;
  if (data) return reply("application/json", JSON.stringify(data, null, 2));
  throw new RpcError(`Recurso desconhecido: ${uri}`);
}

export function listPrompts() {
  return { prompts: PROMPTS.map(({ name, description, arguments: args }) => ({ name, description, arguments: args })) };
}

export function getPrompt(name: string, args: Record<string, string> = {}) {
  const prompt = PROMPTS.find((p) => p.name === name);
  if (!prompt) throw new RpcError(`Prompt desconhecido: ${name}`);
  return { description: prompt.description, messages: [{ role: "user" as const, content: { type: "text" as const, text: prompt.text(args) } }] };
}

/** Uma mensagem do MCP. Erros de ferramenta voltam no resultado (`isError`); o resto lança `RpcError`. */
export async function handleRpc(runtime: Runtime, method: string, params: Params = {}): Promise<unknown> {
  switch (method) {
    case "tools/list":
      return { tools: await runtime.listTools() };
    case "tools/call":
      if (typeof params.name !== "string") throw new RpcError("Falta o nome da ferramenta.");
      return runtime.callTool(params.name, (params.arguments ?? {}) as Params);
    case "resources/list":
      return listResources(runtime);
    case "resources/read":
      if (typeof params.uri !== "string") throw new RpcError("Falta o uri do recurso.");
      return readResource(runtime, params.uri);
    case "prompts/list":
      return listPrompts();
    case "prompts/get":
      if (typeof params.name !== "string") throw new RpcError("Falta o nome do prompt.");
      return getPrompt(params.name, (params.arguments ?? {}) as Record<string, string>);
    default:
      throw new RpcError(`Método desconhecido: ${method}`, -32601);
  }
}
