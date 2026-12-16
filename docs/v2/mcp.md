# MCP local do Rubrica

O Rubrica traz um servidor [MCP](https://modelcontextprotocol.io) **local** (RFC v2, decisão 10): o agente (Claude Code, Codex…) o inicia na sua máquina com `npx rubrica mcp`, ele fala com o Convex **daquele projeto** com o login de um usuário do painel e fecha junto com o agente. Para apps sem terminal (Claude no site e no celular, ChatGPT), o mesmo conjunto de ferramentas roda também **dentro do Convex** do site: veja [Conector online](#conector-online).

O código está em `packages/mcp` (`@rubrica/mcp`, binário `rubrica-mcp`; o CLI o expõe como `rubrica mcp`). Ele substitui o script Python da skill `rubrica` da v1. As skills de escrita (`rubrica-voz`, `rubrica-case`, `rubrica-blog`…) ficam só com o "como escrever" e gravam por aqui.

## Como funciona

```
agente (Claude Code, Codex)  ──stdio──▶  rubrica mcp  ──HTTPS──▶  Convex do projeto
                                          │                         (funções do @rubrica/core,
                                          └─ token em ~/.config/rubrica/   papel do usuário logado)
```

- As ferramentas saem dos mesmos schemas que valem no backend e no painel: os campos dos blocos e os validadores do Convex das coleções. O JSON Schema é gerado em código, com descrições em pt-BR, e já traz os idiomas do site.
- **O catálogo de blocos é o do backend do projeto** (`rubrica/pages:blockCatalog`): os do núcleo e os próprios (`createRubrica({ blocks })`, de `src/blocks/`), só com dados (`serializeBlock`: tipo, rótulo, descrição, orientação, categoria, plugin, fonte, campos). Regras em função (`validate`) não viajam: as dos blocos do núcleo o MCP tem; as dos blocos do projeto são conferidas pelo backend já na prévia (`rubrica/panel:validatePage`, sem gravar). Num backend anterior a essa função, ou sem login, vale o `CORE_BLOCKS` que vem com o MCP (e um bloco genérico no schema, para blocos próprios que o MCP não conhece).
- **O tema instalado** dá as variações por bloco e as receitas. O pacote do tema é TypeScript com React, então o MCP faz como o CLI: empacota um trecho que importa o tema com o esbuild que vem com o `convex` do projeto (React fica de fora, nada é renderizado) e lê só `variants`, `recipes` e quais blocos o tema desenha. O tema é o `theme` do `astro.config.ts` (ou o `tema` do `rubrica.json`), lido uma vez por processo. Sem projeto, sem esbuild ou com erro, valem `CORE_VARIANTS` e `CORE_RECIPES`, a variação desconhecida vira aviso em vez de erro, e `whoami` diz o motivo. (Ler pelo backend não daria: o Convex não importa o tema.)
- Valem as permissões do **papel** do usuário logado. O MCP só **mostra** o que o papel pode, e o backend recusa o resto de qualquer forma.
- Toda gravação começa em **prévia** (ver [Prévia antes de gravar](#prévia-antes-de-gravar)).

## Configurar

Na raiz do projeto Rubrica. O servidor acha o projeto subindo as pastas até um `rubrica.json` ou `rubrica.config.ts`, e a URL do Convex no `.env.local` (`CONVEX_URL` ou `VITE_CONVEX_URL`).

### Claude Code

`.mcp.json` na raiz do projeto (pode ir para o git: não tem segredo):

```json
{
  "mcpServers": {
    "rubrica": {
      "command": "npx",
      "args": ["rubrica", "mcp"]
    }
  }
}
```

Ou pela linha de comando: `claude mcp add rubrica -- npx rubrica mcp`.

Para o site publicado (Convex de produção, de `producao.convexUrl` no `rubrica.json`), acrescente `"--producao"` aos `args`. Deixe dev e produção como servidores separados, com nomes diferentes, se usar os dois:

```json
{
  "mcpServers": {
    "rubrica": { "command": "npx", "args": ["rubrica", "mcp"] },
    "rubrica-producao": { "command": "npx", "args": ["rubrica", "mcp", "--producao"] }
  }
}
```

### Codex

`~/.codex/config.toml` (ou `.codex/config.toml` do projeto):

```toml
[mcp_servers.rubrica]
command = "npx"
args = ["rubrica", "mcp"]
env = { RUBRICA_PROJECT = "/caminho/do/projeto" }
```

`RUBRICA_PROJECT` garante que o servidor ache o projeto mesmo se o agente iniciar em outra pasta.

### Sem o CLI `rubrica` instalado

Enquanto o subcomando `mcp` do CLI não chega ao seu projeto, o pacote tem o binário próprio: `npx -p @rubrica/mcp rubrica-mcp` (mesmos argumentos). No monorepo: `pnpm --filter @rubrica/mcp build` e `node packages/mcp/bin/rubrica-mcp.js`.

## Login

O login é da **pessoa**, no terminal dela. A senha é digitada lá, sem eco, e **nunca passa pelo agente**:

```bash
npx rubrica mcp login            # pergunta o e-mail e a senha
npx rubrica mcp login --email ana@exemplo.com
npx rubrica mcp login --producao # Convex do site publicado
npx rubrica mcp whoami           # projeto, Convex, conta e papel
npx rubrica mcp logout           # sai e apaga o token
```

No Claude Code a pessoa pode digitar `! npx rubrica mcp login` no próprio prompt. Para scripts: `--senha-stdin` lê a senha da entrada padrão.

- A conta é a de um usuário do painel (Convex Auth, e-mail e senha; ou o GateKey, pelo navegador, ver [Login pelo GateKey](#login-pelo-gatekey)). O papel dela decide as ferramentas.
- O token de sessão fica em `~/.config/rubrica/<projeto>__<convex>.json` (pasta 700, arquivo 600; respeita `XDG_CONFIG_HOME` e `RUBRICA_CONFIG_DIR`). Há um arquivo por projeto **e por Convex**: dev e produção têm logins separados. Fica fora do repositório. A senha não é guardada.
- O MCP só lê o token e **renova** sozinho quando falta menos de um minuto para expirar. Se a sessão expirar de vez, as ferramentas pedem `npx rubrica mcp login` de novo. Vários agentes ao mesmo tempo dividem a sessão sem se atrapalhar.
- Tokens e senhas nunca saem em respostas das ferramentas, em recursos nem em mensagens de erro.
- A ferramenta `login` do MCP **não aceita senha** por padrão: ela confere a sessão e devolve a instrução do terminal. Só com `RUBRICA_MCP_ALLOW_PASSWORD=1` no ambiente do servidor ela passa a aceitar `password` (para automação; evite: a senha entra no contexto do agente).
- A conta de uma pessoa que ainda precisa trocar a senha (`mustChangePassword`) é avisada em `whoami`; troque no painel.

### Login pelo GateKey

Num site com `RUBRICA_AUTH=gatekey` (ver `docs/v2/entregas/gatekey-backend.md`), o `login` não pede senha: é o fluxo de CLI do GateKey (authorization code + PKCE S256, redirect loopback da RFC 8252), em `src/gatekey.ts`.

1. O CLI lê `rubrica/users:authConfig` (query pública, sem token) → `{mode:"gatekey", issuer, clientId, accountUrl}`. Backend sem a função = modo senha, como antes.
2. Lê `<issuer>/.well-known/openid-configuration` (o `issuer` do documento tem que bater; endpoints só `https`, ou `http` em loopback).
3. Sobe um servidor HTTP em `127.0.0.1:0` (porta livre) e abre o navegador (`open`, `xdg-open` ou `rundll32` conforme o sistema; `--sem-navegador` só imprime) no `authorization_endpoint` com `response_type=code`, `client_id`, `redirect_uri=http://127.0.0.1:<porta>/callback`, `scope=openid email profile offline_access`, `code_challenge` (S256), `state` e `nonce`. O endereço é sempre impresso.
4. Em `/callback`, retorno com `state` ausente ou diferente é ignorado (400) e o servidor segue esperando; com o `state` certo, `error` vira mensagem (`access_denied` → acesso negado) e `code` é trocado no `token_endpoint` como **cliente público** (só `client_id`, `redirect_uri` e `code_verifier`). O `nonce` do `id_token` é conferido. A página do navegador diz se deu certo; o servidor fecha. Sem retorno em 5 minutos, o comando desiste com a mensagem.
5. Grava a sessão, chama `rubrica/users:ensureGateKeyAccount` (liga a conta do GateKey ao usuário do Rubrica; sem isso o `me` volta `null`) e o `users.me`, exige papel e mostra conta e papel.

**No GateKey**, o app do site (o mesmo `GATEKEY_CLIENT_ID` do Convex, porque o `aud` do token precisa bater com o provedor do `auth.config.ts`) precisa ter a redirect URI **`http://127.0.0.1/callback`** cadastrada (uma vez; vale para qualquer porta) e aceitar troca sem segredo (app público, `token_endpoint_auth_method` `none`). `localhost` é recusado pelo GateKey.

**Sessão** (mesmo arquivo, 600, gravação por temporário + rename): `{authMode:"gatekey", convexUrl, email, issuer, clientId, token, refreshToken, savedAt}`. O `token` é o access token do GateKey (5 min), que o Convex aceita direto como token de autenticação. O `id_token` não é guardado.

**Renovação**: o `AuthManager` renova no `token_endpoint` (`grant_type=refresh_token`, `client_id`) quando falta menos de um minuto, ou depois de um 401. O refresh do GateKey é de uso único e reusar um já rotacionado revoga a família inteira, então além do single-flight no processo há uma **trava entre processos** (`<sessão>.lock`, criada com exclusividade; esquecida vence em 30 s): dentro dela o arquivo é relido e, se outro agente já renovou (token diferente do recusado e com mais de um minuto), vale o dele. `invalid_grant` apaga a sessão local e pede `npx rubrica mcp login` de novo. Falha de rede mantém a sessão.

**`logout`** revoga o refresh token no `revocation_endpoint` do discovery (melhor esforço; sem endpoint ou com o GateKey fora, só apaga a sessão local). **`whoami`** (CLI e ferramenta) mostra o modo de login (`authMode`). A ferramenta **`login`** num site com GateKey devolve só a instrução do terminal (`npx rubrica mcp login`, navegador) e ignora `password`, mesmo com `RUBRICA_MCP_ALLOW_PASSWORD=1`.

O papel continua vindo do `users.me` (no modo gatekey, o perfil do token): a visibilidade das ferramentas não muda.

### Qual Convex?

Ordem: `RUBRICA_CONVEX_URL` → (com `--producao`) `producao.convexUrl` do `rubrica.json` → `.env.local` (`CONVEX_URL`, `VITE_CONVEX_URL`, `PUBLIC_CONVEX_URL`) → variáveis de ambiente → `convexUrl` do `rubrica.config.ts`. O tipo do deployment (`dev:`/`prod:`) vem do `CONVEX_DEPLOYMENT` do `.env.local`. O agente deve dizer à pessoa onde vai gravar (`whoami` mostra `environment`). **Em produção, o conteúdo muda na hora; o site estático só muda no próximo rebuild.**

## Prévia antes de gravar

Toda ferramenta que grava (`pages_create`, `block_update_fields`, `posts_update`, `texts_set`, `media_upload`, `site_update`…) tem o argumento `dryRun`, **padrão `true`**:

1. O agente chama a ferramenta. Nada é gravado; a resposta traz `applied: false`, um `summary`, a lista `changes` (cada item com `path`, `op`, `before`, `after` e, em texto traduzível, o `locale`) e `warnings`.
2. O agente mostra a prévia à pessoa.
3. Com o "ok", repete a **mesma chamada** com `dryRun: false`. A resposta traz `applied: true` (e o `result`, como o id criado).

```jsonc
// pages_update { "page": "/sobre", "title": { "en": "About" } }
{
  "applied": false, "dryRun": true,
  "summary": "Atualizar a página /sobre.",
  "changes": [{ "path": "title.en", "op": "add", "locale": "en", "after": "About" }],
  "next": "Nada foi gravado. Se a prévia estiver certa, repita a mesma chamada com dryRun: false."
}
```

Por que o padrão é prévia: é o que o RFC pede ("antes de gravar, o MCP mostra uma prévia"), um agente que esquece o argumento erra para o lado seguro, e o custo é uma chamada a mais. Para automação confiável, `RUBRICA_MCP_DRYRUN=0` no ambiente do servidor inverte o padrão (grava direto; `dryRun: true` continua dando a prévia). O padrão aparece na descrição do argumento no schema.

Detalhes da prévia:

- **Só o que muda.** Atualizações mostram apenas os campos alterados; textos longos (HTML de post) são cortados na prévia (o valor inteiro é gravado).
- **Textos por idioma são mesclados.** Mandar só `{"en": "..."}` mantém o `pt-BR` (`replaceLocales: true` troca o texto inteiro). Listas e imagens são trocadas inteiras.
- **Avisos** sobre o resultado: texto preenchido em alguns idiomas do site e vazio em outros (conteúdo sem tradução não aparece no idioma), `<h1>` no corpo (o h1 é do hero), slug ou caminho que muda (links quebram), mudança técnica de configuração.
- **Validação local antes do backend**, com erros por campo. Blocos passam por `validateBlock` e pelas regras de tipo do site e plugin; itens de coleção, configurações e argumentos passam por JSON Schema. A resposta de erro traz `problems: [{ blockId?, path, message }]`. O backend valida de novo (e sanitiza o HTML).

## Ferramentas

As colunas "papel" dizem quem enxerga a ferramenta (permissões de `PERMISSIONS` em `convex/lib/roles.ts`). O servidor só oferece o que o papel pode, o plugin está ligado e o backend tem; `tools/list_changed` avisa o agente quando isso muda (login, plugin ligado ou desligado).

**Conta e ambiente** (sempre)

| Ferramenta | O que faz |
|---|---|
| `whoami` | Projeto, Convex (dev/produção), conta, papel, site (tipo, idiomas, tema), plugins ligados e ferramentas disponíveis |
| `login` | Confere a sessão e devolve a instrução do login no terminal |
| `logout` | Encerra a sessão e apaga o token |
| `blocks_catalog` | Tipos de bloco do site (núcleo e projeto, `origin`), com onde cada um vale (`contexts`: `page`, `case` ou os dois), a orientação (`guidance`: quando usar, quando não usar, combina com), as variações do tema e os campos; com `type`, o JSON Schema de um tipo; com `context` (`page` ou `case`), só os blocos que valem ali (o corpo de um case não aceita `hero`, `contato` nem `cases`) |
| `page_recipes` | Receita do tema para o tipo do site: as páginas padrão e a ordem dos blocos de cada uma (com variação, fonte e se o bloco está disponível). Com `page` (caminho ou título), os campos de exemplo de uma página, nos idiomas do site |

**Site** — `panel`: todo papel; `settings`: root e admin

| Ferramenta | Papel | O que faz |
|---|---|---|
| `site_get` | todos | Configurações: nome, URL, tipo, idiomas, tema, aparência, navegação, redes, pessoa/empresa |
| `site_update` | root, admin | Muda parte das configurações (objetos e textos por idioma são mesclados). Idiomas, URL, tema e tipo do site só aparecem para root |
| `plugins_list` | todos | Plugins do tipo do site e se estão ligados |
| `plugin_set` | root, admin | Liga ou desliga um plugin |
| `site_publish` | root, admin | Dispara o deploy hook (rebuild). **Usa `rubrica/publish:trigger`** |

**Páginas e blocos** — `pages`: root, admin, content-editor

As ferramentas `block_*` mexem nos blocos de uma página (`page`: caminho ou id) **ou no corpo de um case** (`project`: slug ou id do projeto, de `projects_list`). Informe um dos dois. No case, o bloco é conferido contra o contexto `case` (o MCP e o backend recusam `hero`, `contato` e `cases`) e os blocos começam no `h2`.

| Ferramenta | O que faz |
|---|---|
| `pages_list` / `pages_get` | Lista (caminho, idiomas, blocos) e lê uma página inteira |
| `pages_create` | Cria uma página (rascunho) com blocos tipados |
| `pages_update` | Título (mesclado por idioma), caminho e SEO |
| `pages_set_published` | Publica ou volta para rascunho |
| `pages_remove` | Manda para a lixeira (só root restaura; páginas do sistema não saem) |
| `block_add` | Acrescenta um bloco (tipado pelo catálogo) numa posição, de uma página (`page`) ou de um case (`project`) |
| `block_update_fields` | Muda só alguns campos de um bloco (`fields`, `unset`, `variant`, `source`) |
| `block_move` | Muda a posição de um bloco |
| `block_set_visible` | Oculta ou mostra um bloco sem apagar |
| `block_remove` | Apaga um bloco (sem lixeira: para só esconder, use `block_set_visible`) |

**Coleções** — para cada coleção ativa (plugin ligado no tipo do site), com a permissão dela: `posts` (`blog`: root, admin, content-editor, blog-editor), `projects`, `services`, `testimonials`, `faq`, `resume`, `routine`, `team` (`content`: root, admin, content-editor) e `plans` (`plans`: root, admin, content-editor, comercial)

| Ferramenta | O que faz |
|---|---|
| `<coleção>_list` | Itens (id, nome, publicado, idiomas e idiomas que faltam); filtros `search`, `published`, `includeDeleted` |
| `<coleção>_get` | Item inteiro, por `id` (ou `slug`, em posts e projetos) |
| `<coleção>_create` | Cria o item (em `projects`, com o mesmo conferido de `brand`). **Sempre rascunho**, a menos que `published: true` (o backend publicaria serviços, FAQ… por padrão; o MCP não) |
| `<coleção>_update` | `patch` (mesclado por idioma), `unset` de opcionais. Em `projects`, o `brand` (a cara do cliente) é conferido antes: formato `#rrggbb` e contraste (texto sobre o fundo ≥ 4,5:1, destaque sobre o fundo ≥ 3:1, nos dois modos), com o caminho do problema (`brand.light.accent`). Com `brand.enabled: false`, só o formato |
| `<coleção>_publish` | Publica ou despublica (`published: false`). Em `posts`, `at` (ISO 8601 com fuso, como `2027-01-05T09:00:00-03:00`) agenda a publicação de um rascunho: na hora, o post vai ao ar com essa data e o site é publicado com o que estiver pendente (se quem agendou é root ou admin; senão o post fica pendente e o dono recebe aviso no Telegram). Falhou, tenta de novo depois de 1, 5 e 15 min e avisa. Agendar de novo troca a hora; `cancelSchedule: true` cancela; publicar agora desfaz. `posts_list` mostra `scheduledFor` |
| `collection_remove` | Manda um item de qualquer coleção para a lixeira |
| `collection_reorder` | Ordem dos itens |

**Propostas** — `proposals`: root, admin, comercial, proposal-editor; só com o plugin `proposals` ligado

| Ferramenta | O que faz |
|---|---|
| `proposals_list` | Propostas (cliente, título, situação `pending`/`accepted`/`expired`/`trash`, valor, versão, link público, validade, `hasPassword`); filtros `filter` (`all`, `accepted`, `pending`), `search`, `includeDeleted` |
| `proposals_get` | Proposta inteira, por `id` ou `slug`. Sem a senha (só `hasPassword`), sem o aceite (dados pessoais do cliente) e sem o contrato congelado |
| `proposals_create` | Cria a proposta (versão 1). Campos do `proposalContentFields` do backend (cliente, título, objetivo, escopo, cronograma, valores em reais, desconto e brindes, pagamento, condições, rescisão). `slug` opcional (sem ele sai do cliente + sufixo aleatório), `expiresAt` (`AAAA-MM-DD`, padrão 10 dias) e `password` |
| `proposals_update` | Só proposta não aceita e fora da lixeira. `patch` (mesclado por idioma), `unset` (`scopePrices`, `originalValue`, `giftIndexes`, `templateId`), `expiresAt`, `password` (troca a senha e derruba as sessões) ou `removePassword`. Mudança de conteúdo ou de validade sobe a versão e guarda a anterior; trocar só a senha não versiona (como no painel) |

A **senha da proposta** é argumento de `proposals_create` e `proposals_update`: segue para o backend, que guarda só o hash (PBKDF2). Ela nunca volta em resposta, prévia, aviso ou erro (a prévia mostra `(definida; oculta)`), mas passa pela conversa com o agente; quem não quer isso cria sem senha e define no painel. Sem senha, qualquer pessoa com o link vê a proposta, e a prévia avisa. Apagar, restaurar, aceite e contratos continuam só no painel. O desconto, os brindes e o preço por item são conferidos localmente com as mesmas regras do backend (`validateDiscount`), que confere de novo.

**Textos de interface** — `panel` (ler), `texts`: root, admin, content-editor (gravar)

| Ferramenta | O que faz |
|---|---|
| `texts_list` | Texto padrão do núcleo + o personalizado + o efetivo, por idioma do site; filtros `prefix`, `search`, `customOnly`, `missingLocale` |
| `texts_set` / `texts_reset` | Personaliza (mescla por idioma) ou volta ao padrão |

Textos de **seção** (título de um bloco) não estão aqui: são campos do bloco.

**Mídia** — `media`: root, admin, content-editor, blog-editor

| Ferramenta | O que faz |
|---|---|
| `media_list` | Biblioteca, com o objeto `image` pronto para campos de imagem |
| `media_upload` | Sobe uma imagem de um caminho local. O tipo é conferido pelo **conteúdo** (PNG, JPG, WebP, AVIF, GIF, SVG, até 20 MB); lê as dimensões; devolve `image` (`url`, `storageId`, largura, altura, `alt`) |

**Contatos** — `contacts`: root, admin, comercial; só com o plugin `contact-wizard` e **se o backend tiver `rubrica/contacts`**

| Ferramenta | O que faz |
|---|---|
| `contacts_list` / `contacts_get` | Pedidos de contato |
| `contacts_set_status` | Status e nota interna |

Depoimentos entram como a coleção `testimonials` (o que ainda não foi publicado é o pendente de aprovação).

Quando um módulo do backend (contatos, publicação) ainda não existe, o MCP descobre sozinho: ele chama a função com um argumento inválido de propósito (o Convex recusa antes de executar, e a mensagem diz se a função existe) e só registra as ferramentas se ela existir.

## Recursos e prompts

- Recursos: `rubrica://guia/escrita` (regras de escrita, inclusive links `whatsapp:` e a faixa de aviso), `rubrica://blocos/catalogo` (catálogo em texto, filtrado pelo site, com a orientação e as variações), `rubrica://blocos/<tipo>` (orientação, variações e JSON Schema de um bloco, inclusive os do projeto), `rubrica://receitas` (receitas do tema), `rubrica://site/estado` (papel, idiomas, tema, plugins, ferramentas).
- Prompts: `montar-pagina`, `traduzir-conteudo`, `revisar-antes-de-publicar`.
- As instruções do servidor repetem o essencial: ver o ambiente antes, prévia antes de gravar, escolher blocos pela orientação e partir da receita, variações só as do tema, um texto por idioma, h1 do hero, `whatsapp:` nos links, rascunho primeiro.
- `montar-pagina` chama `page_recipes` e `blocks_catalog`, parte da receita quando o caminho ou o tipo da página está nela e propõe a lista de blocos (com variação e função de cada um) antes de escrever.

## Regras de escrita (resumo)

- Todo texto traduzível é um mapa por idioma. **Conteúdo sem tradução num idioma não aparece nesse idioma** (decisão 28); a prévia avisa.
- O **h1 é do hero** (o primeiro bloco). Nada de `<h1>` no corpo.
- Variação (`variant`) só a que o tema declara para o bloco; uma que não existe é recusada com a lista das válidas.
- Links: `whatsapp:` abre a conversa com o WhatsApp do site (`site_update` → `whatsapp`); `whatsapp:<texto>`, com a mensagem própria. Aviso temporário vai na faixa (`announcement`), que entra e sai do ar no build.
- Imagens: `media_upload`, usar o `image` devolvido, `alt` por idioma.
- Rascunho primeiro; publicar e fazer o rebuild só a pedido.

## Variáveis de ambiente

| Variável | Para quê |
|---|---|
| `RUBRICA_CONVEX_URL` | Endereço do Convex (vence o `.env.local`) |
| `RUBRICA_AMBIENTE=producao` | Igual a `--producao` |
| `RUBRICA_PROJECT` | Pasta do projeto |
| `RUBRICA_CONFIG_DIR` | Onde guardar a sessão (padrão `~/.config/rubrica`) |
| `RUBRICA_MCP_DRYRUN=0` | Grava direto, sem prévia (padrão: prévia) |
| `RUBRICA_MCP_ALLOW_PASSWORD=1` | A ferramenta `login` aceita `password` (evite) |

## Exemplos

**Trocar o texto do botão do hero, nos dois idiomas**

1. `pages_get { "page": "/" }` → acha o bloco `hero-ab12` e o `primaryCta` atual.
2. `block_update_fields { "page": "/", "blockId": "hero-ab12", "fields": { "primaryCta": { "label": { "pt-BR": "Fale comigo", "en": "Talk to me" }, "href": "/contato" } } }` → prévia com o antes/depois.
3. Com o "ok": a mesma chamada com `"dryRun": false`.

**Escrever um post (rascunho) com capa**

1. `media_upload { "path": "./capa.png", "folder": "/blog", "alt": { "pt-BR": "...", "en": "..." } }` → prévia; depois `dryRun: false` devolve `result.image`.
2. `posts_create { "title": {...}, "content": {...}, "cover": <image>, "tags": ["..."] }` → prévia; depois `dryRun: false`. Nasce como rascunho.
3. Só quando a pessoa pedir: `posts_publish { "id": "..." }` e, depois, `site_publish`. Para uma data futura: `posts_publish { "id": "...", "at": "2027-01-05T09:00:00-03:00" }` (o site é publicado sozinho na hora).

**Completar a tradução para inglês**: prompt `traduzir-conteudo` com `idioma: en`.

## Segurança

- O servidor roda como processo da pessoa, com o login dela: tem o poder do papel dela. Prefira uma conta `content-editor` ou `blog-editor` para trabalho de conteúdo; `root` só quando preciso.
- Em produção, leia sempre a prévia: as gravações valem na hora no Convex.
- `media_upload` lê um arquivo local do caminho que o agente informar (só imagens, conferidas pelo conteúdo). Se isso for um problema, restrinja o acesso ao sistema de arquivos do agente.
- O MCP não usa `convex dev|deploy|run|import`: só as funções públicas do projeto, com o papel do usuário.

## Conector online

Com o plugin `ai-connector` (desligado por padrão), cada site responde em `https://<deployment>.convex.site/mcp`, com OAuth 2.1 (PKCE e registro dinâmico de cliente). Guia para quem usa: [Conectar apps de IA](../guia/conectar-ia.md).

**Peças**

| Parte | Onde | O que faz |
|---|---|---|
| Componente `@convex-dev/mcp` (versão fixa) | `convex/convex.config.ts` (`app.use(mcp)`) | OAuth, clientes, conexões e revogação. Só a API pública: `authenticate`, `registerRoutes`, `api` |
| Rotas | `convex/http.ts` → `registerMcpRoutes(http)` (`@rubrica/mcp/convex`) | As do componente (`/.well-known/*`, `/oauth/*`) e o nosso `/mcp` (POST, GET 405, DELETE, OPTIONS) |
| Endpoint `/mcp` | `@rubrica/mcp/convex` | JSON-RPC: protocolos 2025-03-26 a 2025-11-25 (`initialize`, lote só no 2025-03-26) e 2026-07-28 (`_meta`, cabeçalhos `MCP-Protocol-Version`/`Mcp-Method`/`Mcp-Name`, `server/discover`). Recusa pedido com `Origin` (só apps, nunca navegador) |
| Action Node | `convex/rubrica/mcpNode.ts` → `createRpcAction({ theme })` | Monta o mesmo `Runtime` do MCP local e responde `tools/*`, `resources/*`, `prompts/*`. Node porque o Ajv gera código (`new Function`), que o runtime padrão bloqueia |
| Autorização | `convex/rubrica/mcp.ts` → `rubricaMcpApi()`; tela `/admin/conectar` | `getAuthRequest`, `authorize` (exige o plugin), `listConnections`, `revokeConnection` |
| Tema | `convex/rubrica.theme.ts` | Variações, blocos desenhados e receitas do tema instalado. O CLI gera no `create`, no `update` e ao trocar de tema; o `verificar` confere |

**Identidade e permissões**

- A action assina um JWT RS256 de 5 minutos com o `JWT_PRIVATE_KEY` do Convex Auth (`sub = <userId>|mcp-<conexão>`, `iss = CONVEX_SITE_URL`, `aud = "convex"`, `via = "mcp"`) e chama as funções públicas do próprio deployment pela API HTTP. Papel, plugins, suspensão e troca de senha obrigatória valem como no painel. O token nunca sai do Convex.
- `rubrica:read` mostra só as ferramentas sem gravação; `rubrica:write` libera o resto, ainda limitado pelo papel. Ferramenta de gravação sem o escopo dá erro `scope`.
- A auditoria grava `metadata.via = "conector"` quando a identidade traz `via = "mcp"`.
- Suspender, remover ou reiniciar a senha de alguém revoga as conexões dela (`revokeSessions` chama `grants.list/revoke` do componente).

**Diferenças do local**

- Sem `login` e `logout` (o OAuth faz esse papel). O `whoami` mostra a conexão (`via`, `canWrite`) no lugar do projeto.
- `media_upload` aceita `url` (baixa em até 30 s, até 20 MB) ou `base64`; `path` só existe no local.
- `instructions` próprias (`REMOTE_INSTRUCTIONS`), sem o login pelo terminal.

**Testar em dev:** `npx convex env set MCP_CONSENT_URL http://localhost:4321/admin/conectar` no banco de desenvolvimento e `pnpm dev`. Testes em `packages/mcp/test/connector.test.ts`.

## Desenvolvimento

```bash
pnpm --filter @rubrica/mcp check
pnpm --filter @rubrica/mcp test    # inclui as ferramentas contra o backend real (convex-test) e a fumaça stdio
pnpm --filter @rubrica/mcp build   # dist/ para o binário
```

Os testes ligam as ferramentas ao backend do `apps/demo/convex` (convex-test) por um cliente falso (`test/backend.ts`), e a fumaça sobe o servidor stdio de verdade contra um Convex HTTP falso.

Para uma ferramenta nova de módulo opcional do backend: declare o módulo em `OPTIONAL_MODULES` (`src/state.ts`) com a função usada na checagem e ponha `access: { module: "<id>", permission, plugin }` na ferramenta.
