/**
 * Mídia do Convex no build (parte pura, sem I/O): acha as URLs do Convex Storage no conteúdo
 * e as reescreve para os arquivos otimizados em `/_astro/media/`. O download e o processamento
 * ficam em `fetch-media.ts`.
 */
import type { SiteSnapshot } from "../data/source";

export const MEDIA_PREFIX = "/_astro/media/";
/** Muda quando o processamento muda: invalida o cache em disco. */
export const MEDIA_VERSION = "v2-webp1600+800q80-jpg1200q82";
export const MAX_WIDTH = 1600;
export const SMALL_WIDTH = 800;
export const SHARE_WIDTH = 1200;

/** `raster` vira WebP + JPG de compartilhamento; `copy` (SVG, GIF) segue como está; `skip` fica no Convex. */
export type MediaKind = "raster" | "copy" | "skip";

export interface MediaEntry {
  kind: "raster" | "copy";
  /** Arquivo principal (relativo a `MEDIA_PREFIX`). */
  display: string;
  /** Variante de 800px (só quando a imagem final é mais larga). */
  small?: string;
  /** JPG para `og:image` (só raster). */
  share?: string;
  /** Dimensões do arquivo principal. */
  width?: number;
  height?: number;
}

/** storageId → entrada. Ausente = mantém a URL do Convex. */
export type MediaManifest = Record<string, MediaEntry>;

const STORAGE_SOURCE = String.raw`https?://[a-z0-9.-]+\.convex\.(?:cloud|site)/api/storage/([0-9a-fA-F-]{36})(?:\?[^\s"'<>)]*)?`;
const storageRe = () => new RegExp(STORAGE_SOURCE, "g");

export function kindFromContentType(contentType: string | null | undefined): MediaKind {
  const type = (contentType ?? "").split(";")[0]!.trim().toLowerCase();
  if (type === "image/svg+xml" || type === "image/gif") return "copy";
  if (type.startsWith("image/")) return "raster";
  return "skip";
}

/** storageId da URL, se for do Convex Storage. */
export function storageIdOf(url: unknown): string | undefined {
  if (typeof url !== "string") return undefined;
  const m = new RegExp(`^${STORAGE_SOURCE}$`).exec(url);
  return m?.[1];
}

/** Todas as URLs do Convex Storage do conteúdo (campos de imagem e HTML): storageId → URL. */
export function findStorageUrls(snapshot: unknown): Map<string, string> {
  const found = new Map<string, string>();
  const visit = (v: unknown): void => {
    if (typeof v === "string") {
      for (const m of v.matchAll(storageRe())) if (!found.has(m[1]!)) found.set(m[1]!, m[0]);
    } else if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === "object") Object.values(v).forEach(visit);
  };
  visit(snapshot);
  return found;
}

const publicPath = (file: string) => `${MEDIA_PREFIX}${file}`;

function rewriteImage(obj: Record<string, unknown>, entry: MediaEntry): Record<string, unknown> {
  const out: Record<string, unknown> = { ...obj, url: publicPath(entry.display) };
  if (entry.width) out.width = entry.width;
  if (entry.height) out.height = entry.height;
  if (entry.small && entry.width) out.srcSet = `${publicPath(entry.small)} ${SMALL_WIDTH}w, ${publicPath(entry.display)} ${entry.width}w`;
  if (entry.share) out.shareUrl = publicPath(entry.share);
  return out;
}

/** Cópia do conteúdo com as URLs do Convex trocadas pelas da mídia otimizada. URLs fora do manifesto ficam como estão. */
export function rewriteSnapshotMedia<T = SiteSnapshot>(snapshot: T, manifest: MediaManifest): T {
  const replaceStrings = (s: string) => s.replace(storageRe(), (all, id: string) => (manifest[id] ? publicPath(manifest[id]!.display) : all));
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return replaceStrings(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const obj = v as Record<string, unknown>;
      const id = storageIdOf(obj.url);
      const entry = id ? manifest[id] : undefined;
      const base: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(obj)) base[k] = k === "url" && entry ? val : walk(val);
      return entry ? rewriteImage(base, entry) : base;
    }
    return v;
  };
  return walk(snapshot) as T;
}

/** Tenta de novo com espera crescente (`delayMs`, 2×, 4×…). */
export async function withRetry<T>(fn: () => Promise<T>, retries = 2, delayMs = 400): Promise<T> {
  let last: unknown;
  for (let i = 0; i <= retries; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (i < retries) await new Promise((r) => setTimeout(r, delayMs * 2 ** i));
    }
  }
  throw last;
}

/** `map` com no máximo `limit` itens em andamento; mantém a ordem do resultado. */
export async function inParallel<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
