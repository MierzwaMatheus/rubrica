import { readFile, stat } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { RubricaError } from "../client";
import { diffValues } from "../diff";
import { ImageError, MAX_IMAGE_BYTES, inspectImage, sniffExtension } from "../media-file";
import { localizedSchema } from "../schema/json-schema";
import { siteLocales } from "../state";
import { prop } from "./shared";
import { commit, ToolInputError, type ToolDef } from "./types";

interface MediaDoc {
  _id: string;
  storageId: string;
  name: string;
  folder: string;
  url: string | null;
  alt?: Record<string, string>;
  width?: number;
  height?: number;
  size: number;
  contentType: string;
  createdAt: number;
}

/** Baixa a imagem de um link (http ou https), até 20 MB. */
async function download(url: string): Promise<{ bytes: Uint8Array; fileName: string }> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ToolInputError(`Link inválido: ${url}`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new ToolInputError("O link precisa começar com https:// ou http://.");
  let response: Response;
  try {
    response = await fetch(parsed, { redirect: "follow", signal: AbortSignal.timeout(30_000) });
  } catch (e) {
    throw new ToolInputError(`Não consegui baixar ${parsed.hostname}: ${(e as Error).message}`);
  }
  if (!response.ok) throw new ToolInputError(`O link respondeu HTTP ${response.status}.`);
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > MAX_IMAGE_BYTES) throw new ToolInputError(`Imagem acima de 20 MB (${(declared / 1048576).toFixed(1)} MB).`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > MAX_IMAGE_BYTES) throw new ToolInputError(`Imagem acima de 20 MB (${(bytes.length / 1048576).toFixed(1)} MB).`);
  return { bytes, fileName: decodeURIComponent(parsed.pathname.split("/").pop() ?? "") };
}

function fromBase64(value: string): Uint8Array {
  const data = value.replace(/^data:[^;,]*;base64,/, "").replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data)) throw new ToolInputError("base64 inválido.");
  if ((data.length * 3) / 4 > MAX_IMAGE_BYTES) throw new ToolInputError("Imagem acima de 20 MB.");
  return new Uint8Array(Buffer.from(data, "base64"));
}

/** Nome com a extensão do conteúdo, para conferir o tipo (`inspectImage` olha a extensão). */
function withSniffedExtension(fileName: string, bytes: Uint8Array): string {
  if (/\.(png|jpe?g|webp|avif|gif|svg)$/i.test(fileName)) return fileName;
  const ext = sniffExtension(bytes);
  if (!ext) throw new ToolInputError("O conteúdo não é uma imagem aceita (PNG, JPG, WebP, AVIF, GIF ou SVG).");
  return `${fileName.replace(/\.[^.]*$/, "") || "imagem"}${ext}`;
}

const toImage = (m: { url: string | null; storageId: string; alt?: Record<string, string>; width?: number; height?: number }) => ({
  url: m.url ?? "",
  storageId: m.storageId,
  ...(m.alt && Object.keys(m.alt).length ? { alt: m.alt } : {}),
  ...(m.width ? { width: m.width } : {}),
  ...(m.height ? { height: m.height } : {}),
});

export const mediaTools: ToolDef[] = [
  {
    name: "media_list",
    title: "Listar imagens",
    description: 'Lista a biblioteca de imagens (mais novas primeiro). Cada item traz `image`: o objeto pronto para usar em campos de imagem (capa, hero, galeria).',
    access: { permission: "media" },
    input: () => ({
      type: "object",
      properties: {
        folder: prop.string('Pasta, ex.: "/blog". Padrão: todas.'),
        search: prop.string("Filtra pelo nome do arquivo."),
        limit: { type: "integer", minimum: 1, maximum: 200, description: "Padrão: 30." },
      },
      additionalProperties: false,
    }),
    async handler(args: { folder?: string; search?: string; limit?: number }, ctx) {
      const docs = await ctx.client.query<MediaDoc[]>("rubrica/media:list", args.folder ? { folder: args.folder } : {});
      const needle = args.search?.toLowerCase();
      const rows = docs.filter((d) => !needle || d.name.toLowerCase().includes(needle));
      return {
        total: rows.length,
        images: rows.slice(0, args.limit ?? 30).map((d) => ({ id: d._id, name: d.name, folder: d.folder, size: d.size, contentType: d.contentType, image: toImage(d) })),
      };
    },
  },
  {
    name: "media_prepare_upload",
    title: "Preparar envio de imagem",
    description:
      "Gera os links temporários para subir uma imagem local sem passar o arquivo em base64 pela conversa. Devolve `uploadUrl` + exemplo de `curl` (para agentes com terminal subirem direto do disco e depois chamarem `media_upload` com `storageId`) e, no conector online, `browserUrl` (um link temporário de 15 minutos para a pessoa arrastar a imagem no navegador quando não há terminal).",
    access: { permission: "media", writeScope: true },
    input: ({ state }) => ({
      type: "object",
      properties: {
        name: prop.string("Nome na biblioteca (opcional; já vem preenchido no link do navegador)."),
        folder: prop.string('Pasta, ex.: "/blog" (opcional; padrão "/").'),
        alt: localizedSchema({ locales: siteLocales(state) }, "Texto alternativo por idioma (opcional; já fica salvo no link do navegador)."),
      },
      additionalProperties: false,
    }),
    async handler(args: { name?: string; folder?: string; alt?: Record<string, string> }, ctx) {
      const uploadUrl = await ctx.client.mutation<string>("rubrica/media:generateUploadUrl", {});
      const browser = ctx.runtime.remote?.createUploadUrl?.({
        ...(args.name ? { name: args.name } : {}),
        ...(args.folder ? { folder: args.folder } : {}),
        ...(args.alt && Object.keys(args.alt).length ? { alt: args.alt } : {}),
      });
      return {
        uploadUrl,
        curl: `curl -sS -X POST -H "Content-Type: image/png" --data-binary @CAMINHO_DO_ARQUIVO "${uploadUrl}"`,
        ...(browser ? { browserUrl: browser.browserUrl, expiresInMinutes: browser.expiresInMinutes } : {}),
        next: browser
          ? "Com terminal: rode o curl (ajustando o Content-Type e o caminho do arquivo), pegue o storageId do JSON devolvido e chame media_upload com storageId. Sem terminal (chat web): mande browserUrl para a pessoa enviar a imagem pelo navegador; depois chame media_list para usar a imagem pronta."
          : "Rode o curl (ajustando o Content-Type e o caminho do arquivo), pegue o storageId do JSON devolvido e chame media_upload com storageId.",
      };
    },
  },
  {
    name: "media_upload",
    title: "Subir imagem",
    description:
      "Sobe uma imagem para a biblioteca (PNG, JPG, WebP, AVIF, GIF ou SVG, até 20 MB; o tipo é conferido pelo conteúdo), a partir de um caminho local, de um `storageId` vindo de `media_prepare_upload`, de um link (`url`) ou de `base64` (só para arquivos bem pequenos, como SVG). Devolve `image`, o objeto pronto para campos de imagem. Escreva sempre o `alt`, descrevendo a imagem, por idioma.",
    access: { permission: "media" },
    write: true,
    input: ({ state, remote }) => ({
      type: "object",
      properties: {
        ...(remote ? {} : { path: prop.string("Caminho do arquivo nesta máquina (absoluto ou relativo à pasta do agente).") }),
        storageId: prop.string("ID devolvido pelo upload direto para o `uploadUrl` de `media_prepare_upload`. Preferido no conector online para arquivos locais."),
        url: prop.string("Link público da imagem (https://...). O servidor baixa a imagem."),
        base64: prop.string('Conteúdo da imagem em base64 (só para arquivos bem pequenos como SVG; para PNG/JPG/WebP locais no conector online, use `media_prepare_upload`).'),
        name: prop.string("Nome na biblioteca. Padrão: o nome do arquivo."),
        folder: prop.string('Pasta, ex.: "/blog" (letras, números, _ - e espaço; até 6 níveis). Padrão: "/".'),
        alt: localizedSchema({ locales: siteLocales(state) }, "Texto alternativo, descrevendo o que a imagem mostra (sem \"imagem de\")."),
        width: { type: "integer", minimum: 1, maximum: 20000, description: "Largura em pixels (opcional, usado com `storageId`)." },
        height: { type: "integer", minimum: 1, maximum: 20000, description: "Altura em pixels (opcional, usado com `storageId`)." },
      },
      additionalProperties: false,
    }),
    async handler(
      args: { path?: string; storageId?: string; url?: string; base64?: string; name?: string; folder?: string; alt?: Record<string, string>; width?: number; height?: number },
      ctx,
    ) {
      const sources = [args.path, args.storageId, args.url, args.base64].filter((v) => v !== undefined).length;
      const options = ctx.runtime.remote ? "`storageId`, `url` ou `base64`" : "`path`, `storageId`, `url` ou `base64`";
      if (sources !== 1) throw new ToolInputError(`Informe ${sources === 0 ? "a imagem" : "só uma origem"}: ${options}.`);
      if (args.path !== undefined && ctx.runtime.remote) throw new ToolInputError("O conector online não lê arquivos do computador: use `media_prepare_upload` + `storageId`, ou `url`.");
      const warnings: string[] = [];
      if (!args.alt || Object.keys(args.alt).length === 0) warnings.push("Sem `alt`: descreva a imagem (acessibilidade e SEO). Dá para preencher depois no campo de imagem.");

      if (args.storageId !== undefined) {
        const storageId = args.storageId.trim();
        if (!storageId) throw new ToolInputError("Informe um `storageId` válido.");
        const name = (args.name ?? "imagem").trim() || "imagem";
        const folder = args.folder ?? "/";
        return commit(ctx, {
          summary: `Registrar ${name}${args.width && args.height ? ` (${args.width}x${args.height})` : ""} em ${folder}.`,
          changes: diffValues(undefined, { name, folder, ...(args.alt ? { alt: args.alt } : {}) }, siteLocales(ctx.state)),
          warnings,
          info: { storageId, ...(args.width ? { width: args.width } : {}), ...(args.height ? { height: args.height } : {}) },
          apply: async () => {
            const saved = await ctx.client
              .mutation<{ id: string; url: string | null }>("rubrica/media:save", {
                storageId,
                name,
                ...(args.folder ? { folder: args.folder } : {}),
                ...(args.alt ? { alt: args.alt } : {}),
                ...(args.width ? { width: args.width } : {}),
                ...(args.height ? { height: args.height } : {}),
              })
              .catch((e: unknown) => {
                if (e instanceof RubricaError) throw new RubricaError(`Não consegui registrar a imagem na biblioteca: ${e.message}`, e.kind);
                throw e;
              });
            return { id: saved.id, image: toImage({ url: saved.url, storageId, alt: args.alt, width: args.width, height: args.height }) };
          },
        });
      }

      let file: string;
      let bytes: Uint8Array;
      if (args.path !== undefined) {
        file = resolve(args.path);
        try {
          const info = await stat(file);
          if (!info.isFile()) throw new ToolInputError(`${file} não é um arquivo.`);
          if (info.size > MAX_IMAGE_BYTES) throw new ToolInputError(`Imagem acima de 20 MB (${(info.size / 1048576).toFixed(1)} MB).`);
          bytes = new Uint8Array(await readFile(file));
        } catch (e) {
          if (e instanceof ToolInputError) throw e;
          throw new ToolInputError(`Não consegui ler ${file}: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`);
        }
      } else if (args.url !== undefined) {
        const got = await download(args.url);
        bytes = got.bytes;
        file = withSniffedExtension(got.fileName || args.name || "imagem", bytes);
      } else {
        bytes = fromBase64(args.base64!);
        file = withSniffedExtension(args.name ?? "imagem", bytes);
      }
      let meta;
      try {
        meta = inspectImage(file, bytes);
      } catch (e) {
        if (e instanceof ImageError) throw new ToolInputError(e.message);
        throw e;
      }
      const name = (args.name ?? basename(file)).trim() || "imagem";
      return commit(ctx, {
        summary: `Subir ${name} (${meta.contentType}, ${(bytes.length / 1024).toFixed(0)} KB${meta.width ? `, ${meta.width}x${meta.height}` : ""}) para ${args.folder ?? "/"}.`,
        changes: diffValues(undefined, { name, folder: args.folder ?? "/", ...(args.alt ? { alt: args.alt } : {}) }, siteLocales(ctx.state)),
        warnings,
        info: { ...(args.path !== undefined ? { file } : {}), ...(args.url !== undefined ? { url: args.url } : {}), contentType: meta.contentType, bytes: bytes.length, ...(meta.width ? { width: meta.width, height: meta.height } : {}) },
        apply: async () => {
          const uploadUrl = await ctx.client.mutation<string>("rubrica/media:generateUploadUrl", {});
          const { storageId } = await ctx.client.upload(uploadUrl, bytes, meta.contentType);
          const saved = await ctx.client
            .mutation<{ id: string; url: string | null }>("rubrica/media:save", {
              storageId,
              name,
              ...(args.folder ? { folder: args.folder } : {}),
              ...(args.alt ? { alt: args.alt } : {}),
              ...(meta.width ? { width: meta.width, height: meta.height } : {}),
            })
            .catch((e: unknown) => {
              if (e instanceof RubricaError) throw new RubricaError(`Subiu, mas o registro na biblioteca falhou: ${e.message}`, e.kind);
              throw e;
            });
          return { id: saved.id, image: toImage({ url: saved.url, storageId, alt: args.alt, width: meta.width, height: meta.height }) };
        },
      });
    },
  },
];
