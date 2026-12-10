/**
 * Conteúdo dos docs publicados, lido do repositório no build (import.meta.glob).
 * As imagens de docs/guia/img entram no build como arquivos do site.
 */
import type { Lang } from "../i18n/routes";
import { docSlug, isPublishedDoc, splitTitle } from "./docs";

const RAW = import.meta.glob("../../../../docs/**/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const IMAGES = import.meta.glob("../../../../docs/guia/img/**/*.{jpg,jpeg,png,svg,webp,gif}", {
  query: "?url",
  import: "default",
  eager: true,
}) as Record<string, string>;

const toRepoPath = (key: string) => key.replace(/^(\.\.\/)+/, "");
const files = new Map(Object.entries(RAW).map(([k, v]) => [toRepoPath(k), v]));
const images = new Map(Object.entries(IMAGES).map(([k, v]) => [toRepoPath(k), v]));

export interface Doc {
  slug: string;
  /** Arquivo de cada idioma, relativo à raiz do repositório. */
  file: Record<Lang, string>;
  title: Record<Lang, string>;
  body: Record<Lang, string>;
}

function load(repoPath: string): Doc {
  const enPath = repoPath.replace(/\.md$/, ".en.md");
  const pt = splitTitle(files.get(repoPath) ?? "");
  // Sem tradução, a página em inglês mostra o original (o teste de docs avisa antes).
  const en = files.has(enPath) ? splitTitle(files.get(enPath)!) : pt;
  return {
    slug: docSlug(repoPath),
    file: { pt: repoPath, en: files.has(enPath) ? enPath : repoPath },
    title: { pt: pt.title, en: en.title },
    body: { pt: pt.body, en: en.body },
  };
}

const ALL = [...files.keys()].filter(isPublishedDoc).sort().map(load);
const bySlug = new Map(ALL.map((d) => [d.slug, d]));

const START = ["guia/comecando", "guia/conteudo", "guia/blocos", "guia/plugins", "guia/empresa", "guia/publicar", "guia/integracoes", "guia/atualizar"];
const LOOK = ["guia/temas", "guia/idiomas"];
const EXTEND = ["guia/criar-bloco", "guia/criar-tema"];
const ADVANCED = ["guia/agentes", "guia/conectar-ia", "guia/login-gatekey", "guia/variaveis", "guia/migrar", "guia/cli", "guia/telemetria"];
const listed = new Set([...START, ...LOOK, ...EXTEND, ...ADVANCED]);
const pick = (slugs: string[]) => slugs.map((s) => bySlug.get(s)).filter((d): d is Doc => Boolean(d));

/** Docs na ordem da navegação; doc novo fora das listas entra no fim de "Começar". */
export const DOC_GROUPS: { key: "start" | "look" | "extend" | "layouts"; docs: Doc[] }[] = [
  { key: "start", docs: pick([...START, ...ALL.map((d) => d.slug).filter((s) => !listed.has(s))]) },
  { key: "look", docs: pick(LOOK) },
  { key: "extend", docs: pick(EXTEND) },
  { key: "layouts", docs: pick(ADVANCED) },
];

/** Primeira página da documentação. */
export const FIRST_DOC = "guia/comecando";

export const DOCS: Doc[] = DOC_GROUPS.flatMap((g) => g.docs);

export function imageUrl(repoPath: string): string | undefined {
  return images.get(repoPath);
}
