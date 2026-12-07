---
"@rubrica/mcp": patch
"create-rubrica": patch
---

O `@rubrica/mcp` passa a usar o `convex` do projeto (dependência de par), em vez de trazer uma cópia própria: projetos com outra versão do `convex` deixavam de compilar o `convex/` depois de atualizar. O `update` também sobe o próprio `create-rubrica` (o `verificar` do projeto roda o instalado).
