/** Constantes do conector online, sem dependências (valem nos dois runtimes do Convex e no painel). */

/** Plugin que liga o conector. Desligado por padrão em todo site. */
export const AI_CONNECTOR_PLUGIN = "ai-connector";

/** Caminho do endpoint no `.convex.site` do projeto. */
export const MCP_PATH = "/mcp";

/** Caminho da página temporária de upload de imagem pelo navegador. */
export const UPLOAD_PATH = "/mcp/upload";

export const READ_SCOPE = "rubrica:read";
export const WRITE_SCOPE = "rubrica:write";

/** Escopos e o texto que a página de autorização mostra. */
export const SCOPES: Record<string, string> = {
  [READ_SCOPE]: "Ver o conteúdo do site: páginas, blocos, posts, projetos, textos, imagens e configurações",
  [WRITE_SCOPE]: "Criar, editar, publicar e apagar conteúdo, dentro do que o seu papel no painel permite",
};

/** Caminho da página de autorização no painel. */
export const CONSENT_PATH = "/admin/conectar";
