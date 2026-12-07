---
"@rubrica/mcp": patch
---

As ferramentas de bloco e as de página aceitam o slug do case e o id da página também na produção. Lá o Convex esconde a mensagem do erro de validação, e o MCP não percebia que tinha recebido um slug: a chamada falhava com "Server Error".
