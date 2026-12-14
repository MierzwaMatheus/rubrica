/**
 * Mídia do Convex no build (I/O): baixa as imagens do Convex Storage, otimiza com `sharp` e
 * guarda em cache incremental (`node_modules/.cache/rubrica-media/<versão>`), que a Vercel
 * preserva entre builds. Falha numa imagem avisa e mantém a URL do Convex.
 */
import { copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import type SharpFn from "sharp";
import {
  MAX_WIDTH,
  MEDIA_VERSION,
  SHARE_WIDTH,
  SMALL_WIDTH,
  findStorageUrls,
  inParallel,
  kindFromContentType,
  withRetry,
  type MediaEntry,
  type MediaManifest,
} from "./media";

export interface ProcessedMedia {
  entry: MediaEntry;
  files: { name: string; data: Buffer }[];
}

export type MediaProcessor = (input: { id: string; data: Buffer; kind: "raster" | "copy"; contentType: string }) => Promise<ProcessedMedia>;

export interface PrepareOptions {
  cacheDir: string;
  fetch?: typeof fetch;
  processor?: MediaProcessor;
  concurrency?: number;
  timeoutMs?: number;
  /** Novas tentativas por imagem (padrão 3), com espera de `retryDelayMs` (500) dobrando a cada uma. */
  retries?: number;
  retryDelayMs?: number;
  logger?: { info(m: string): void; warn(m: string): void };
}

export interface PrepareResult {
  manifest: MediaManifest;
  /** Arquivos (nomes) do cache usados pelo conteúdo atual. */
  filesToCopy: string[];
  summary: { total: number; cached: number; downloaded: number; skipped: number; failed: number };
}

export const mediaCacheDir = (root: string) => join(root, "node_modules", ".cache", "rubrica-media", MEDIA_VERSION);

// `require` nativo: a integração roda no carregador de config do Vite, que fecha antes do `import()` dinâmico terminar.
let sharpModule: typeof SharpFn | undefined;
function loadSharp(): typeof SharpFn {
  return (sharpModule ??= createRequire(import.meta.url)("sharp") as typeof SharpFn);
}

export function sharpProcessor(): MediaProcessor {
  return async ({ id, data, kind, contentType }) => {
    const sharp = loadSharp();
    if (kind === "copy") {
      const ext = contentType.includes("svg") ? "svg" : "gif";
      let width: number | undefined;
      let height: number | undefined;
      try {
        const meta = await sharp(data).metadata();
        width = meta.width;
        height = meta.height;
      } catch {
        /* sem dimensões: o <img> se vira */
      }
      const name = `${id}.${ext}`;
      return { entry: { kind: "copy", display: name, ...(width && { width }), ...(height && { height }) }, files: [{ name, data }] };
    }
    const base = () => sharp(data, { failOn: "none" }).rotate();
    const main = await base().resize({ width: MAX_WIDTH, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer({ resolveWithObject: true });
    const files = [{ name: `${id}.webp`, data: main.data }];
    const entry: MediaEntry = { kind: "raster", display: `${id}.webp`, width: main.info.width, height: main.info.height };
    if (main.info.width > SMALL_WIDTH) {
      const small = await base().resize({ width: SMALL_WIDTH, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
      files.push({ name: `${id}-${SMALL_WIDTH}.webp`, data: small });
      entry.small = `${id}-${SMALL_WIDTH}.webp`;
    }
    const share = await base()
      .resize({ width: SHARE_WIDTH, withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 82, mozjpeg: true })
      .toBuffer();
    files.push({ name: `${id}.jpg`, data: share });
    entry.share = `${id}.jpg`;
    return { entry, files };
  };
}

async function writeAtomic(path: string, data: Buffer | string) {
  const tmp = `${path}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, path);
}

const entryFiles = (e: MediaEntry) => [e.display, e.small, e.share].filter((f): f is string => !!f);

export async function prepareBuildMedia(snapshot: unknown, opts: PrepareOptions): Promise<PrepareResult> {
  const doFetch = opts.fetch ?? fetch;
  const processor = opts.processor ?? sharpProcessor();
  const urls = findStorageUrls(snapshot);
  const summary = { total: urls.size, cached: 0, downloaded: 0, skipped: 0, failed: 0 };
  const manifest: MediaManifest = {};
  const filesToCopy = new Set<string>();
  await mkdir(opts.cacheDir, { recursive: true });

  const readCached = async (id: string): Promise<MediaEntry | "skip" | undefined> => {
    if (existsSync(join(opts.cacheDir, `${id}.skip`))) return "skip";
    const metaPath = join(opts.cacheDir, `${id}.meta.json`);
    if (!existsSync(metaPath)) return undefined;
    try {
      const entry = JSON.parse(await readFile(metaPath, "utf-8")) as MediaEntry;
      return entryFiles(entry).every((f) => existsSync(join(opts.cacheDir, f))) ? entry : undefined;
    } catch {
      return undefined;
    }
  };

  await inParallel([...urls], opts.concurrency ?? 4, async ([id, url]) => {
    try {
      const cached = await readCached(id);
      if (cached === "skip") return void summary.skipped++;
      if (cached) {
        manifest[id] = cached;
        entryFiles(cached).forEach((f) => filesToCopy.add(f));
        return void summary.cached++;
      }
      const timeout = () => AbortSignal.timeout(opts.timeoutMs ?? 30_000);
      // Retry por imagem: HEAD, download e processamento juntos, com espera crescente entre as tentativas.
      const result = await withRetry(
        async () => {
          const head = await doFetch(url, { method: "HEAD", signal: timeout() });
          if (!head.ok) throw new Error(`HEAD ${head.status}`);
          const contentType = head.headers.get("content-type") ?? "";
          const kind = kindFromContentType(contentType);
          if (kind === "skip") return "skip" as const;
          const r = await doFetch(url, { signal: timeout() });
          if (!r.ok) throw new Error(`GET ${r.status}`);
          return processor({ id, data: Buffer.from(await r.arrayBuffer()), kind, contentType });
        },
        opts.retries ?? 3,
        opts.retryDelayMs ?? 500,
      );
      if (result === "skip") {
        await writeAtomic(join(opts.cacheDir, `${id}.skip`), "");
        return void summary.skipped++;
      }
      const processed = result;
      for (const f of processed.files) await writeAtomic(join(opts.cacheDir, f.name), f.data);
      await writeAtomic(join(opts.cacheDir, `${id}.meta.json`), JSON.stringify(processed.entry));
      manifest[id] = processed.entry;
      entryFiles(processed.entry).forEach((f) => filesToCopy.add(f));
      summary.downloaded++;
    } catch (e) {
      summary.failed++;
      opts.logger?.warn(`mídia ${id}: ${(e as Error).message}; mantendo a URL do Convex.`);
    }
  });

  return { manifest, filesToCopy: [...filesToCopy].sort(), summary };
}

/** Copia para `<dist>/_astro/media/` só os arquivos que o conteúdo atual usa. */
export async function copyBuildMedia(cacheDir: string, outDir: string, files: string[]): Promise<void> {
  if (!files.length) return;
  await mkdir(outDir, { recursive: true });
  for (const f of files) await copyFile(join(cacheDir, f), join(outDir, f));
}
