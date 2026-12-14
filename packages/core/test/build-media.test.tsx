import { describe, expect, it } from "vitest";
import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import {
  findStorageUrls,
  inParallel,
  kindFromContentType,
  rewriteSnapshotMedia,
  withRetry,
  type MediaManifest,
} from "../src/astro/media";
import { copyBuildMedia, prepareBuildMedia, sharpProcessor, type MediaProcessor } from "../src/astro/fetch-media";
import { resolveImage } from "../src/render/resolve";
import { Img } from "../src/components/primitives";
import Carrossel from "../src/islands/carrossel";
import { buildHead } from "../src/seo/head";
import { fixtureSource } from "../src/data/source";
import { buildSite } from "../src/render/site";
import { CORE_BLOCKS } from "../src/blocks/catalog";
import { CORE_PLUGINS } from "../src/plugins/registry";
import { defineTheme } from "../src/theme/contract";
import { DefaultShell } from "../src/components";
import { fileURLToPath } from "node:url";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const url = (id: string) => `https://happy-animal-123.convex.cloud/api/storage/${id}`;
const external = "https://cdn.exemplo.com/foto.png";

const snapshot = () => ({
  site: { ogImage: { url: url(A), width: 100, height: 50 } },
  pages: [{ blocks: [{ fields: { image: { url: url(B), alt: { "pt-BR": "x" } }, html: `<p><img src="${url(A)}"> e <img src="${external}"></p>` } }] }],
});

describe("detecção e reescrita", () => {
  it("acha URLs do storage em campos e HTML, ignorando externas", () => {
    const found = findStorageUrls(snapshot());
    expect([...found.keys()].sort()).toEqual([A, B]);
    expect(found.get(A)).toBe(url(A));
  });
  it("aceita convex.site", () => {
    expect(findStorageUrls({ u: `https://x.convex.site/api/storage/${C}` }).has(C)).toBe(true);
  });
  it("classifica content-type", () => {
    expect(kindFromContentType("image/png")).toBe("raster");
    expect(kindFromContentType("image/webp; charset=x")).toBe("raster");
    expect(kindFromContentType("image/svg+xml")).toBe("copy");
    expect(kindFromContentType("image/gif")).toBe("copy");
    expect(kindFromContentType("video/mp4")).toBe("skip");
    expect(kindFromContentType("application/pdf")).toBe("skip");
    expect(kindFromContentType(null)).toBe("skip");
  });
  it("reescreve raster com srcSet, shareUrl e dimensões; SVG sem; externa e não mapeada intactas", () => {
    const manifest: MediaManifest = {
      [A]: { kind: "raster", display: `${A}.webp`, small: `${A}-800.webp`, share: `${A}.jpg`, width: 1600, height: 900 },
      [B]: { kind: "copy", display: `${B}.svg`, width: 10, height: 10 },
    };
    const out = rewriteSnapshotMedia(snapshot(), manifest) as ReturnType<typeof snapshot>;
    expect(out.site.ogImage).toEqual({
      url: `/_astro/media/${A}.webp`,
      width: 1600,
      height: 900,
      srcSet: `/_astro/media/${A}-800.webp 800w, /_astro/media/${A}.webp 1600w`,
      shareUrl: `/_astro/media/${A}.jpg`,
    });
    const f = out.pages[0]!.blocks[0]!.fields as { image: Record<string, unknown>; html: string };
    expect(f.image.url).toBe(`/_astro/media/${B}.svg`);
    expect(f.image.srcSet).toBeUndefined();
    expect(f.image.shareUrl).toBeUndefined();
    expect(f.html).toBe(`<p><img src="/_astro/media/${A}.webp"> e <img src="${external}"></p>`);
    // original não muda
    expect(snapshot().site.ogImage.url).toBe(url(A));
    // sem entrada: URL do Convex fica
    const kept = rewriteSnapshotMedia(snapshot(), {}) as ReturnType<typeof snapshot>;
    expect(kept.site.ogImage.url).toBe(url(A));
  });
  it("inParallel respeita o limite e a ordem; withRetry tenta de novo", async () => {
    let live = 0;
    let max = 0;
    const r = await inParallel([1, 2, 3, 4, 5, 6], 2, async (n) => {
      live++;
      max = Math.max(max, live);
      await new Promise((x) => setTimeout(x, 5));
      live--;
      return n * 2;
    });
    expect(r).toEqual([2, 4, 6, 8, 10, 12]);
    expect(max).toBeLessThanOrEqual(2);
    let n = 0;
    expect(await withRetry(async () => (++n < 3 ? Promise.reject(new Error("x")) : "ok"), 2, 1)).toBe("ok");
  });
});

const fakeProcessor: MediaProcessor = async ({ id, kind }) => ({
  entry: { kind, display: `${id}.webp`, width: 10, height: 10 },
  files: [{ name: `${id}.webp`, data: Buffer.from("x") }],
});

function fakeFetch(types: Record<string, string>, calls: string[], fail: string[] = []): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const u = String(input);
    const method = init?.method ?? "GET";
    calls.push(`${method} ${u}`);
    if (fail.some((f) => u.includes(f))) return new Response("no", { status: 500 });
    const id = u.split("/").pop()!;
    return new Response(method === "HEAD" ? null : "bytes", { status: 200, headers: { "content-type": types[id] ?? "image/png" } });
  }) as typeof fetch;
}

describe("cache em disco", () => {
  it("1º build baixa, 2º usa o cache sem rede; .skip evita novo download", async () => {
    const dir = await mkdtemp(join(tmpdir(), "media-"));
    const snap = { a: url(A), b: url(B), c: url(C) };
    const types = { [C]: "video/mp4" };
    const calls: string[] = [];
    const r1 = await prepareBuildMedia(snap, { cacheDir: dir, fetch: fakeFetch(types, calls), processor: fakeProcessor, retries: 0 });
    expect(r1.summary).toMatchObject({ total: 3, downloaded: 2, skipped: 1, failed: 0 });
    expect(Object.keys(r1.manifest).sort()).toEqual([A, B]);
    expect(existsSync(join(dir, `${C}.skip`))).toBe(true);
    const calls2: string[] = [];
    const r2 = await prepareBuildMedia(snap, { cacheDir: dir, fetch: fakeFetch(types, calls2), processor: fakeProcessor, retries: 0 });
    expect(calls2).toEqual([]);
    expect(r2.summary).toMatchObject({ cached: 2, skipped: 1, downloaded: 0 });
    expect(r2.manifest).toEqual(r1.manifest);
  });
  it("falha isolada avisa e não derruba o build", async () => {
    const dir = await mkdtemp(join(tmpdir(), "media-"));
    const warns: string[] = [];
    const r = await prepareBuildMedia({ a: url(A), b: url(B) }, {
      cacheDir: dir,
      fetch: fakeFetch({}, [], [B]),
      processor: fakeProcessor,
      retries: 0,
      logger: { info() {}, warn: (m) => warns.push(m) },
    });
    expect(r.summary).toMatchObject({ downloaded: 1, failed: 1 });
    expect(Object.keys(r.manifest)).toEqual([A]);
    expect(warns[0]).toContain(B);
  });
  it("repete a imagem que falha e só desiste depois das tentativas", async () => {
    const dir = await mkdtemp(join(tmpdir(), "media-"));
    let n = 0;
    const flaky = (async (_u: string, init?: RequestInit) => {
      if (init?.method !== "HEAD" && ++n < 3) throw new TypeError("fetch failed");
      return new Response(init?.method === "HEAD" ? null : "b", { headers: { "content-type": "image/png" } });
    }) as unknown as typeof fetch;
    const ok = await prepareBuildMedia({ a: url(A) }, { cacheDir: dir, fetch: flaky, processor: fakeProcessor, retries: 3, retryDelayMs: 1 });
    expect(ok.summary).toMatchObject({ downloaded: 1, failed: 0 });
    const dead = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    const bad = await prepareBuildMedia({ b: url(B) }, { cacheDir: dir, fetch: dead, processor: fakeProcessor, retries: 2, retryDelayMs: 1 });
    expect(bad.summary).toMatchObject({ failed: 1 });
  });
  it("copia só os arquivos em uso", async () => {
    const dir = await mkdtemp(join(tmpdir(), "media-"));
    const out = await mkdtemp(join(tmpdir(), "dist-"));
    await writeFile(join(dir, "a.webp"), "a");
    await writeFile(join(dir, "velho.webp"), "v");
    await copyBuildMedia(dir, join(out, "_astro", "media"), ["a.webp"]);
    expect(await readdir(join(out, "_astro", "media"))).toEqual(["a.webp"]);
  });
});

describe("sharp real", () => {
  const png = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 4, background: { r: 200, g: 10, b: 10, alpha: 0.5 } } }).png().toBuffer();
  it("PNG grande: WebP 1600, variante 800 e JPG 1200", async () => {
    const out = await sharpProcessor()({ id: "g", data: await png(2400, 1200), kind: "raster", contentType: "image/png" });
    expect(out.entry).toMatchObject({ display: "g.webp", small: "g-800.webp", share: "g.jpg", width: 1600, height: 800 });
    const dims = async (n: string) => sharp(out.files.find((f) => f.name === n)!.data).metadata();
    expect(await dims("g.webp")).toMatchObject({ format: "webp", width: 1600 });
    expect(await dims("g-800.webp")).toMatchObject({ format: "webp", width: 800 });
    expect(await dims("g.jpg")).toMatchObject({ format: "jpeg", width: 1200 });
  });
  it("PNG pequeno: sem variante 800 e sem ampliar", async () => {
    const out = await sharpProcessor()({ id: "p", data: await png(400, 300), kind: "raster", contentType: "image/png" });
    expect(out.entry.small).toBeUndefined();
    expect(out.entry).toMatchObject({ width: 400, height: 300 });
  });
  it("SVG é copiado sem conversão", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"></svg>');
    const out = await sharpProcessor()({ id: "s", data: svg, kind: "copy", contentType: "image/svg+xml" });
    expect(out.entry).toMatchObject({ kind: "copy", display: "s.svg" });
    expect(out.files[0]!.data.equals(svg)).toBe(true);
  });
});

describe("renderização e SEO", () => {
  it("resolveImage repassa srcSet e shareSrc; <Img> e carrossel emitem srcset", () => {
    const img = resolveImage({ url: "/a.webp", srcSet: "/s.webp 800w, /a.webp 1600w", shareUrl: "/a.jpg" }, { locale: "pt-BR", locales: { default: "pt-BR", locales: ["pt-BR"] } } as never)!;
    expect(img).toMatchObject({ srcSet: "/s.webp 800w, /a.webp 1600w", shareSrc: "/a.jpg" });
    expect(renderToStaticMarkup(<Img image={img} sizes="100vw" />)).toContain('srcSet="/s.webp 800w, /a.webp 1600w"');
    expect(renderToStaticMarkup(<Img image={{ src: "/x.png", alt: "" }} />)).not.toContain("srcSet");
    const html = renderToStaticMarkup(<Carrossel images={[img]} title="t" texts={{}} />);
    expect(html).toContain('srcSet="/s.webp 800w, /a.webp 1600w"');
  });
  it("og:image usa shareSrc quando existe", async () => {
    const theme = defineTheme({ id: "teste", label: "Teste", contract: "^1", tokens: {}, Shell: DefaultShell });
    const fixtures = fileURLToPath(new URL("../../../apps/demo/fixtures/pessoal", import.meta.url));
    const snap = await fixtureSource(fixtures).load();
    snap.site.ogImage = { url: "/a.webp", shareUrl: "/a.jpg", width: 10, height: 10 } as never;
    const s = await buildSite({ snapshot: snap, theme, blocks: CORE_BLOCKS, plugins: CORE_PLUGINS });
    const route = s.routes.find((r) => r.url === "/")!;
    const tags = buildHead(route, s.settings, s.context(route.locale, route.url, route.alternates));
    expect(tags.find((t) => t.attrs?.property === "og:image")?.attrs?.content).toMatch(/\/a\.jpg$/);
  });
});
