---
"@rubrica/core": minor
"@rubrica/mcp": minor
---

Agendar a publicação de um post. No painel, o editor do post ganha o botão "Agendar" (data e hora), e a lista mostra "agendado para…". Na hora marcada, o post vai ao ar com essa data e o site é publicado pelo deploy hook, levando junto as outras mudanças pendentes. Se a publicação falhar, o sistema tenta de novo depois de 1, 5 e 15 min; se as tentativas acabarem, ou se quem agendou não puder publicar o site (editor do blog), o dono recebe um aviso no Telegram. Sem deploy hook, o post vai ao ar e o site fica pendente. Backend: `posts.schedule`, `posts.unschedule` e as internas `posts.runScheduled`, `publish.scheduledTrigger` e `publish.beginScheduled` (o `update` do CLI regenera `convex/rubrica/posts.ts` e `publish.ts`); campos opcionais `scheduledFor`, `scheduledBy` e `scheduledJobId` em `posts`, sem migração. MCP: `posts_publish` aceita `at` (ISO 8601 com fuso) e `cancelSchedule`; `posts_list` mostra `scheduledFor`.
