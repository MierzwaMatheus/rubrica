/**
 * Conteúdo cru → props do tema, num idioma. Funções puras: rodam no build (Astro),
 * na prévia do painel e nos testes.
 */
import { localizedPath, pick, type Locale, type LocaleConfig, type Localized } from "../i18n";
import type { FieldDef, FieldMap, RawImage, RawLink, ResolvedImage, ResolvedLink } from "../blocks/fields";
import { HEX_COLOR } from "../blocks/fields";
import { resolveWhatsAppHref, WHATSAPP_HREF } from "./sitewide";

export interface ResolveOptions {
  locale: Locale;
  locales: LocaleConfig;
  /** Capa dos posts sem capa própria (`SiteSettings.defaultPostCover`). */
  defaultPostCover?: RawImage;
  /** WhatsApp do site, para os links `whatsapp:` (número só com dígitos e a mensagem no idioma). */
  whatsapp?: { number: string; message?: string };
  /** Id da janela de contato, quando o site tem uma: os links para o contato a abrem. */
  contactDialog?: string;
  /**
   * Projetos com corpo de case NESTE idioma (o `buildSite` calcula com `resolveBlocks` no
   * contexto `case`). Dá o `hasCase` dos itens; sem ele (fora do build), vale a conta
   * aproximada do `resolveProject`.
   */
  caseIds?: ReadonlySet<string>;
}

/** Links para o contato: a âncora do bloco (`#contato`, `/#contato`) ou o endereço `contato:`. */
export const CONTACT_HREF = /^(\/?#contato|contato:)$/i;

const EXTERNAL = /^(https?:|mailto:|tel:|\/\/)/i;

export function resolveImage(raw: RawImage | undefined, opts: ResolveOptions): ResolvedImage | undefined {
  if (!raw?.url) return undefined;
  const img: ResolvedImage = { src: raw.url, alt: pick(raw.alt, opts.locale) ?? "" };
  if (raw.width) img.width = raw.width;
  if (raw.height) img.height = raw.height;
  if (raw.srcSet) img.srcSet = raw.srcSet;
  if (raw.shareUrl) img.shareSrc = raw.shareUrl;
  return img;
}

/**
 * Link interno ganha o prefixo do idioma; âncora (`#x`) e externo ficam como estão.
 * `whatsapp:` vira o `wa.me` do site; sem WhatsApp configurado, `href` vem vazio (quem
 * monta o link o descarta).
 */
export function resolveHref(href: string, opts: ResolveOptions): { href: string; external: boolean } {
  if (WHATSAPP_HREF.test(href)) {
    const url = resolveWhatsAppHref(href, opts.whatsapp?.number, opts.whatsapp?.message);
    return url ? { href: url, external: true } : { href: "", external: false };
  }
  // `contato:` sem a janela leva ao bloco de contato da home.
  if (/^contato:$/i.test(href)) return resolveHref("/#contato", opts);
  if (EXTERNAL.test(href)) return { href, external: /^(https?:|\/\/)/i.test(href) };
  if (href.startsWith("#")) return { href, external: false };
  const [path = "/", hash] = href.split("#");
  const localized = localizedPath(path || "/", opts.locale, opts.locales);
  return { href: hash ? `${localized}#${hash}` : localized, external: false };
}

export function resolveLink(raw: RawLink | undefined, opts: ResolveOptions): ResolvedLink | undefined {
  if (!raw?.href) return undefined;
  const label = pick(raw.label, opts.locale);
  if (!label) return undefined;
  const resolved = resolveHref(raw.href, opts);
  if (!resolved.href) return undefined;
  return opts.contactDialog && CONTACT_HREF.test(raw.href.trim()) ? { label, ...resolved, dialog: opts.contactDialog } : { label, ...resolved };
}

export function resolveText(raw: Localized<string> | string | undefined, opts: ResolveOptions): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw === "string") return raw.trim() ? raw : undefined;
  return pick(raw, opts.locale);
}

function resolveValue(def: FieldDef, raw: unknown, opts: ResolveOptions): unknown {
  if (raw === undefined || raw === null) return undefined;
  switch (def.kind) {
    case "text":
    case "richText":
      return resolveText(raw as Localized<string> | string, opts);
    case "number":
    case "boolean":
    case "select":
      return raw;
    case "color":
      return typeof raw === "string" && HEX_COLOR.test(raw) ? raw.toLowerCase() : undefined;
    case "image":
      return resolveImage(raw as RawImage, opts);
    case "link":
      return resolveLink(raw as RawLink, opts);
    case "list": {
      if (!Array.isArray(raw)) return undefined;
      const items = raw
        .map((item) => resolveFields(def.of, item as Record<string, unknown>, opts))
        // Item sem nenhum campo obrigatório traduzido some da lista no idioma.
        .filter((item) => requiredPresent(def.of, item));
      return items;
    }
  }
}

function requiredPresent(fields: FieldMap, resolved: Record<string, unknown>): boolean {
  return Object.entries(fields).every(([key, def]) => !def.required || resolved[key] !== undefined);
}

/** Campos resolvidos no idioma. Booleanos e seleções sem valor recebem o padrão do schema. */
export function resolveFields(fields: FieldMap, raw: Record<string, unknown> | undefined, opts: ResolveOptions): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, def] of Object.entries(fields)) {
    let value = resolveValue(def, raw?.[key], opts);
    if (value === undefined && (def.kind === "boolean" || def.kind === "select") && def.default !== undefined) value = def.default;
    if (value !== undefined) out[key] = value;
  }
  return out;
}
