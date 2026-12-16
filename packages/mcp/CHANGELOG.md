# @rubrica/mcp

## 2.5.0

### Minor Changes

- bb278ab: Agendar a publicação de um post. No painel, o editor do post ganha o botão "Agendar" (data e hora), e a lista mostra "agendado para…". Na hora marcada, o post vai ao ar com essa data e o site é publicado pelo deploy hook, levando junto as outras mudanças pendentes. Se a publicação falhar, o sistema tenta de novo depois de 1, 5 e 15 min; se as tentativas acabarem, ou se quem agendou não puder publicar o site (editor do blog), o dono recebe um aviso no Telegram. Sem deploy hook, o post vai ao ar e o site fica pendente. Backend: `posts.schedule`, `posts.unschedule` e as internas `posts.runScheduled`, `publish.scheduledTrigger` e `publish.beginScheduled` (o `update` do CLI regenera `convex/rubrica/posts.ts` e `publish.ts`); campos opcionais `scheduledFor`, `scheduledBy` e `scheduledJobId` em `posts`, sem migração. MCP: `posts_publish` aceita `at` (ISO 8601 com fuso) e `cancelSchedule`; `posts_list` mostra `scheduledFor`.

## 2.4.0

### Minor Changes

- 8e1cdae: Conector online: upload de imagens locais sem base64 — nova ferramenta `media_prepare_upload` (devolve `uploadUrl` + `curl` para envio direto + `storageId` em `media_upload`, e link temporário `/mcp/upload` de 15 min para enviar pelo navegador quando não há terminal).

## 2.3.0

### Minor Changes

- 9680233: O conector de IA e o `rubrica mcp` funcionam em sites com login pelo GateKey. No conector online, a cada mensagem o papel da pessoa é conferido no GateKey (com cache curto) e quem foi suspenso ou perdeu o acesso deixa de usar as ferramentas. No MCP local, o `rubrica mcp login` entra pelo navegador, na página do GateKey, em vez de pedir senha no terminal. No modo senha nada muda.

## 2.2.3

### Patch Changes

- 9aa75bb: As ferramentas de bloco e as de página aceitam o slug do case e o id da página também na produção. Lá o Convex esconde a mensagem do erro de validação, e o MCP não percebia que tinha recebido um slug: a chamada falhava com "Server Error".

## 2.2.2

### Patch Changes

- 1009f4d: Conector de IA: aceita o `JWT_PRIVATE_KEY` no formato em que o Convex Auth o grava (espaços no lugar das quebras de linha). Antes, nesses sites, toda chamada do conector falhava.

## 2.2.1

### Patch Changes

- 2092693: O `@rubrica/mcp` passa a usar o `convex` do projeto (dependência de par), em vez de trazer uma cópia própria: projetos com outra versão do `convex` deixavam de compilar o `convex/` depois de atualizar. O `update` também sobe o próprio `create-rubrica` (o `verificar` do projeto roda o instalado).

## 2.2.0

### Minor Changes

- 3e3fb59: Conector online: o mesmo conjunto de ferramentas do MCP local roda dentro do Convex do site, em `<deployment>.convex.site/mcp`, com OAuth (Claude no site e no celular, ChatGPT, Claude Code, VS Code e Cursor). Novas entradas `@rubrica/mcp/convex` e `@rubrica/mcp/convex/node`; escopos `rubrica:read` e `rubrica:write`; `media_upload` aceita `url` e `base64`. O MCP local não muda.

## 2.1.0

### Minor Changes

- 2ba484f: O corpo do case passa a ser feito de blocos, e o case pode ter a cara do cliente (contrato de blocos 1.4). Blocos novos de marca e mídia: antes e depois, paleta de cores, tipografia, variações de marca e imagens, mais capítulos no vídeo do YouTube e do Vimeo. O bloco ganha `contexts` (página, case ou os dois) e o campo `color`. O projeto ganha `blocks` e `brand`: cores (claro e escuro) e fonte de título do cliente só dentro do case, com contraste mínimo conferido. O template de case recebe `blocks` e `brand`, e os 14 temas ganham o template e o CSS do case em blocos. No painel, editor de blocos e prévia do case no projeto, e "Cara do cliente". No MCP, as ferramentas `block_*` aceitam `project`, `blocks_catalog` filtra por `context` e a marca é validada. O `create-rubrica` converte os cases da v1 em blocos e o `update` lista a migração `projects-sections-to-blocks` (`rubrica/collections:migrateSectionsToBlocks`; na produção, `npx convex run --prod` depois de publicar o backend). `sections` e `content` ficam obsoletos: temas de terceiros devem ler `blocks` no template de case.

## 2.0.3

### Patch Changes

- 81288a2: `proposals_create` e `proposals_update` explicam o que acontece com as formas de pagamento e a política de rescisão vazias (os padrões da página).

## 2.0.2

### Patch Changes

- 6af212b: O pacote volta a sair com o código desta versão: a 2.1.0 do `create-rubrica` e a 2.0.1 do `@rubrica/mcp` foram publicadas com o `dist` da versão anterior, sem as mudanças do conversor (assistente de contato, números do case, mosaico, destaques do blog) e dos campos novos no MCP. Agora os dois compilam antes de publicar (`prepublishOnly`).

## 2.0.1

### Patch Changes

- 5b7c350: Currículo como o da v1 e páginas com cabeçalho.

  - **Núcleo:** dois tipos novos de item de currículo, `soft-skill` (competências comportamentais) e `volunteer` (voluntariado), no painel, no MCP e no PDF. O bloco `curriculo` padrão agrupa as competências pelo campo **Grupo** e mostra as comportamentais e o voluntariado em seções próprias; sem título no bloco, as seções sobem um nível. O PDF passa a ler descrições em texto rico (antes saíam com as tags) e ganha a chave `sidebar.downloadCV`.
  - **Padrão (e cyberpunk):** variação `pagina` do `hero`, um cabeçalho de página com título e apoio. A receita abre as páginas de currículo, portfólio, blog e depoimentos com ele. O currículo segue a v1: resumo com fio lateral, números, botão de PDF e duas colunas (experiência, com as anteriores recolhidas; formação, cursos e voluntariado; competências por grupo, comportamentais e idiomas). Portfólio e blog em duas colunas, ícones do WhatsApp e do Behance na sidebar e o marcador em V nos princípios.
  - **Cyberpunk:** na página de case com seções, o resumo e o texto longo não aparecem, e a categoria não repete como etiqueta.
  - **`migrar`:** monta o currículo da v1 (cabeçalho, resumo com os números em negrito, números e currículo), converte competências comportamentais e voluntariado para os tipos novos, leva o título das páginas de lista para o cabeçalho, destaca os números do "sobre", mantém a ordem das redes e traz os rótulos da v1 que diferem do padrão da v2 ("Habilidades", "Baixar CV (PDF)", "Contact me").

- cee8092: Casca, home, Sobre, depoimentos e 404 do padrão e do cyberpunk como os da v1 (mmlo.com.br).

  - **Núcleo:** campo opcional `span` nos itens do dia a dia (`1x1`, `1x2`, `2x1`, `2x2`: o tamanho no mosaico), no painel, no MCP e na coleção resolvida; as etiquetas do depoimento chegam ao tema (`TestimonialItem.tags`); o bloco `depoimentos` ganha o campo opcional `cta` ("Ver todos os depoimentos"); bloco de receita pode vir escondido (`RecipeBlock.visible: false`). Textos novos: `notFound.label`, `notFound.code`, `testimonials.count` e `testimonials.countOne`.
  - **Padrão (e cyberpunk):** rodapé da sidebar com as medidas da v1 no desktop (o "Fale comigo" e o "Baixar CV" cabem na tela) e um X para fechar a gaveta no celular; depoimentos da home com o balão no título, "Ver todos os depoimentos" e o "Deixar meu depoimento" com estrela; ícones nos botões do fechamento; variação `pessoal` do `texto` ("Fora do trabalho": cartão largo, parágrafos iguais, `</>` decorativo); dia a dia em mosaico (3 colunas, células de 200 px, legenda no hover, foco e toque); FAQ num cartão só, com "?" e seta; variação `categorias` dos depoimentos (contagem e grupos por categoria, em colunas); 404 em tela de terminal. A receita já usa as variações novas.
  - **Cyberpunk:** avatar de 80 px e logo à esquerda, como a sidebar do mmlo.com.br.
  - **`migrar`:** leva o `span_size` da v1, o link "Ver todos os depoimentos", a visibilidade (`visible: false`, quando a receita pede) e as variações da receita do tema, e grava o "Deixar meu depoimento" e o "voltar ao início" da v1 nas chaves que os botões usam.

- 1f8bc51: Portfólio e case como na v1 (mmlo.com.br).

  - Núcleo: campo opcional `metrics` nos projetos ("Resultados em números": número, rótulo e ícone do Lucide), editável no painel e no MCP; sem `metric`, o primeiro número vai para o card. `CaseMetrics` e `LucideIcon` em `@rubrica/core/components`; o template de case padrão (e os do blueprint, poster e desktop) mostram os números. A rota do case traz o próximo case (`next`) e o tema pode pedir o carrossel das telas (`caseCarousel`): a ilha `carrossel` (capa e galeria, duas por vez, imagem ampliada) chega ao template em `carousel`. Textos novos: `case.metrics`, `case.details`, `case.next`, `case.ctaTitle`, `case.ctaBody`, `case.ctaButton`, `cases.all`, `cases.filter` e `gallery.*`.
  - Padrão: cartões de case da v1 (número, "$ cat case.md", "ver todos" ao lado do título) e a variação `pagina` do bloco `cases` (a receita a usa em `/portfolio`): filtro por categoria sem JavaScript, até 3 etiquetas e "+N", e o botão "$ cat case.md" ou "$ view --details".
  - Cyberpunk: números com ícone sem cartão em volta, telas no carrossel e, no fim, "$ ./contato.sh --projeto" com "Falar sobre um projeto" e o próximo case.
  - Migração: os números do case da v1 viram `metrics` (com o ícone) em vez de uma seção de texto; os textos personalizados do portfólio e do case vão para as chaves novas.

## 2.0.0

### Major Changes

- cbe27f1: Rubrica 2.0.0: servidor MCP local (`rubrica mcp`) que substitui o script Python da skill `rubrica`. O agente edita páginas, blocos, coleções, textos, mídia e contatos pelo Convex do projeto, com o login de um usuário do painel (`rubrica mcp login`), respeitando o papel dele, e com prévia antes de gravar (`dryRun` ligado por padrão).
