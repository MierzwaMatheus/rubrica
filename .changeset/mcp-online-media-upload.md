---
"@rubrica/mcp": minor
---

Conector online: upload de imagens locais sem base64 — nova ferramenta `media_prepare_upload` (devolve `uploadUrl` + `curl` para envio direto + `storageId` em `media_upload`, e link temporário `/mcp/upload` de 15 min para enviar pelo navegador quando não há terminal).
