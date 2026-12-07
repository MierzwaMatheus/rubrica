---
"create-rubrica": minor
---

O `create`, o `update` e o `migrar` geram o backend do conector de IA (`convex/convex.config.ts`, rotas no `http.ts`, `rubrica/mcp.ts`, `rubrica/mcpNode.ts` e `rubrica.theme.ts`) e o `update` instala o `@convex-dev/mcp` e o `@rubrica/mcp` quando faltam. A página de autorização nunca abre em iframe. Depois de atualizar, publique o backend (`npx convex dev --once`) e ligue o plugin no painel.
