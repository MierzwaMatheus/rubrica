/**
 * Página HTML autocontida para envio de imagem pelo navegador (`/mcp/upload`),
 * usada quando a pessoa conversa com a IA em um chat web sem terminal.
 * Sem dependências de Node (roda no runtime padrão do Convex).
 */
import { UPLOAD_PATH } from "./shared";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}

const BASE_STYLES = `
  :root { color-scheme: light dark; --bg: #fafaf9; --card: #ffffff; --fg: #18181b; --muted: #52525b; --border: #e4e4e7; --accent: #18181b; --accent-fg: #ffffff; --ok: #15803d; --err: #b91c1c; }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #09090b; --card: #18181b; --fg: #fafafa; --muted: #a1a1aa; --border: #27272a; --accent: #fafafa; --accent-fg: #09090b; --ok: #4ade80; --err: #f87171; }
  }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; background: var(--bg); color: var(--fg); font: 15px/1.5 system-ui, -apple-system, sans-serif; }
  main { width: 100%; max-width: 480px; background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 28px; box-shadow: 0 8px 30px rgba(0,0,0,.06); }
  h1 { margin: 0 0 6px; font-size: 20px; letter-spacing: -0.02em; }
  p { margin: 0 0 18px; color: var(--muted); }
  .drop { border: 2px dashed var(--border); border-radius: 12px; padding: 28px 16px; text-align: center; cursor: pointer; transition: border-color .15s, background .15s; }
  .drop.over, .drop:hover { border-color: var(--accent); }
  .drop input { display: none; }
  .drop strong { display: block; margin-bottom: 4px; }
  .drop small { color: var(--muted); }
  .preview { display: none; margin: 16px 0; text-align: center; }
  .preview img { max-width: 100%; max-height: 220px; border-radius: 10px; border: 1px solid var(--border); }
  .preview .meta { margin-top: 8px; font-size: 13px; color: var(--muted); }
  label { display: block; margin: 14px 0 6px; font-size: 13px; font-weight: 500; }
  input[type=text] { width: 100%; padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px; background: transparent; color: var(--fg); font: inherit; }
  button { margin-top: 18px; width: 100%; padding: 12px 16px; border: 0; border-radius: 10px; background: var(--accent); color: var(--accent-fg); font: 600 15px/1 system-ui, -apple-system, sans-serif; cursor: pointer; }
  button:disabled { opacity: .5; cursor: not-allowed; }
  .status { margin-top: 14px; font-size: 14px; min-height: 20px; }
  .status.ok { color: var(--ok); }
  .status.err { color: var(--err); }
  .alt-box { margin-top: 12px; padding: 10px 12px; border-radius: 8px; border: 1px solid var(--border); font-size: 13px; color: var(--muted); }
`;

export function renderUploadErrorPage(message: string): string {
  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Rubrica — Envio de imagem</title>
  <style>${BASE_STYLES}</style>
</head>
<body>
  <main>
    <h1>Link de envio indisponível</h1>
    <p>${escapeHtml(message)}</p>
  </main>
</body>
</html>`;
}

export function renderUploadPage(opts: {
  ticket: string;
  name?: string;
  folder?: string;
  alt?: Record<string, string>;
  expiresAt: number;
}): string {
  const defaultFolder = opts.folder || "/";
  const altEntries = opts.alt ? Object.entries(opts.alt).filter(([, v]) => v) : [];
  const altHtml = altEntries.length
    ? `<div class="alt-box"><strong>Texto alternativo já preparado:</strong><br>${altEntries.map(([k, v]) => `${escapeHtml(k)}: ${escapeHtml(v)}`).join("<br>")}</div>`
    : "";
  const config = escapeJson({
    ticket: opts.ticket,
    uploadPath: UPLOAD_PATH,
    defaultName: opts.name ?? "",
    defaultFolder,
  });

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Rubrica — Enviar imagem</title>
  <style>${BASE_STYLES}</style>
</head>
<body>
  <main>
    <h1>Enviar imagem para o site</h1>
    <p>Escolha ou arraste uma imagem (PNG, JPG, WebP, AVIF, GIF ou SVG, até 20 MB). Link válido por 15 minutos.</p>
    <form id="form">
      <label class="drop" id="drop">
        <input id="file" type="file" accept="image/png,image/jpeg,image/webp,image/avif,image/gif,image/svg+xml" />
        <strong>Clique para escolher ou arraste a imagem aqui</strong>
        <small>O arquivo vai direto para a biblioteca do Rubrica.</small>
      </label>
      <div class="preview" id="preview">
        <img id="thumb" alt="Prévia da imagem selecionada" />
        <div class="meta" id="meta"></div>
      </div>
      <label for="name">Nome na biblioteca</label>
      <input id="name" type="text" value="${escapeHtml(opts.name ?? "")}" placeholder="ex.: capa-post.png" />
      <label for="folder">Pasta</label>
      <input id="folder" type="text" value="${escapeHtml(defaultFolder)}" placeholder="/" />
      ${altHtml}
      <button id="submit" type="submit" disabled>Enviar imagem</button>
      <div class="status" id="status" role="status" aria-live="polite"></div>
    </form>
  </main>
  <script>
    (function () {
      try { history.replaceState(null, "", location.pathname); } catch (_) {}
      var cfg = ${config};
      var MAX = 20 * 1024 * 1024;
      var TYPES = /^image\\/(png|jpe?g|webp|avif|gif|svg\\+xml)$/i;
      var drop = document.getElementById("drop");
      var input = document.getElementById("file");
      var preview = document.getElementById("preview");
      var thumb = document.getElementById("thumb");
      var meta = document.getElementById("meta");
      var nameEl = document.getElementById("name");
      var folderEl = document.getElementById("folder");
      var submit = document.getElementById("submit");
      var status = document.getElementById("status");
      var selected = null;
      var dims = null;

      function setStatus(msg, kind) {
        status.textContent = msg;
        status.className = "status" + (kind ? " " + kind : "");
      }

      function pick(file) {
        setStatus("", "");
        if (!file) return;
        if (!TYPES.test(file.type)) {
          setStatus("Formato não aceito. Use PNG, JPG, WebP, AVIF, GIF ou SVG.", "err");
          return;
        }
        if (file.size === 0 || file.size > MAX) {
          setStatus("A imagem precisa ter entre 1 byte e 20 MB.", "err");
          return;
        }
        selected = file;
        dims = null;
        if (!nameEl.value.trim() && file.name) nameEl.value = file.name;
        var url = URL.createObjectURL(file);
        thumb.onload = function () {
          if (thumb.naturalWidth && thumb.naturalHeight) {
            dims = { width: thumb.naturalWidth, height: thumb.naturalHeight };
          }
          meta.textContent = file.name + " · " + Math.max(1, Math.round(file.size / 1024)) + " KB" + (dims ? " · " + dims.width + "×" + dims.height : "");
        };
        thumb.src = url;
        preview.style.display = "block";
        submit.disabled = false;
      }

      input.addEventListener("change", function () { pick(input.files && input.files[0]); });
      drop.addEventListener("dragover", function (e) { e.preventDefault(); drop.classList.add("over"); });
      drop.addEventListener("dragleave", function () { drop.classList.remove("over"); });
      drop.addEventListener("drop", function (e) {
        e.preventDefault();
        drop.classList.remove("over");
        pick(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]);
      });

      document.getElementById("form").addEventListener("submit", async function (e) {
        e.preventDefault();
        if (!selected) return;
        submit.disabled = true;
        setStatus("Enviando imagem...", "");
        try {
          var headers = {
            "Authorization": "Bearer " + cfg.ticket,
            "Content-Type": selected.type,
            "X-File-Name": encodeURIComponent(nameEl.value.trim() || selected.name || "imagem"),
            "X-Folder": encodeURIComponent(folderEl.value.trim() || "/")
          };
          if (dims) {
            headers["X-Width"] = String(dims.width);
            headers["X-Height"] = String(dims.height);
          }
          var res = await fetch(cfg.uploadPath, { method: "POST", headers: headers, body: selected });
          var data = await res.json().catch(function () { return {}; });
          if (!res.ok || !data.ok) {
            setStatus(data.error || "Não foi possível enviar a imagem.", "err");
            submit.disabled = false;
            return;
          }
          setStatus("Imagem enviada para a biblioteca do site! Pode voltar para a conversa e avisar a IA.", "ok");
          submit.textContent = "Enviada";
        } catch (err) {
          setStatus("Erro de rede ao enviar a imagem. Tente de novo.", "err");
          submit.disabled = false;
        }
      });
    })();
  </script>
</body>
</html>`;
}
