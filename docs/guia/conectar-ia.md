# Conectar apps de IA

Com o plugin **Conector de IA**, o site ganha um endereço que o Claude, o ChatGPT e outros apps de IA aceitam como "conector". A partir daí você pede, numa conversa, coisas como "escreve um post sobre o projeto X e deixa em rascunho" ou "troca o título da home", no computador ou no celular, sem instalar nada.

É o mesmo conjunto de ferramentas do [MCP local](./agentes.md), com as mesmas regras: o app usa **a sua conta do painel**, só faz o que **o seu papel** permite e toda gravação começa como **prévia**.

## Ligar

Na tela **Plugins** do painel, ligue **Conector de IA** (só `root` e `admin`). Ele vem desligado em todo site. Depois de ligado, aparece no menu, em **Administração**, a tela **Conector de IA** para todos os papéis do painel.

Com o plugin desligado, o endereço continua respondendo, mas sem nenhuma ferramenta, e a página de autorização explica o que falta.

## Conectar

1. No painel, abra **Conector de IA** e copie o **endereço do conector**. Ele é `https://<seu-deployment>.convex.site/mcp`.
2. No app de IA, adicione um conector personalizado com esse endereço. A tela do painel tem o passo a passo do Claude, do ChatGPT, do Claude Code, do VS Code e do Cursor.
3. O app abre uma página do painel. Entre com o seu e-mail e senha (se ainda não estiver logado) e clique em **Autorizar**.

Sua senha nunca passa para o app. Ele recebe uma autorização que vale só para ele e que você pode cortar a qualquer momento.

### Site com login pelo GateKey

Num site que entra pelo GateKey, o passo 3 leva você à página do GateKey em vez de pedir e-mail e senha no painel. O papel do app é o **perfil da sua conta no app do site no GateKey**, conferido a cada chamada: se o seu acesso for suspenso ou removido lá, o app para de funcionar em até 30 segundos.

Para o agente no seu computador (Claude Code, Codex), o login também é pelo navegador: `npx rubrica mcp login` abre a página do GateKey e guarda a sessão neste computador. Veja [Agentes de IA](./agentes.md#site-com-login-pelo-gatekey).

### Só leitura

O app pode pedir duas permissões: **ver** (`rubrica:read`) e **editar** (`rubrica:write`). A página de autorização mostra o que ele pediu. Se ele pedir só ver, as ferramentas que gravam nem aparecem.

## O que o app pode fazer

- **O que o seu papel permite, e nada além.** Uma conta `blog-editor` conectada cria e edita posts, mas não mexe em páginas. Uma conta `comercial` vê contatos e propostas. Os papéis estão em [Conteúdo](./conteudo.md).
- **Prévia antes de gravar.** O app mostra o antes e o depois de cada mudança e só grava depois do seu "ok".
- **Rascunho primeiro.** Post e item novo nascem como rascunho. Publicar o site continua sendo uma ação à parte.
- **Imagens por link.** No conector, a imagem entra por um endereço (`url`) ou pelo conteúdo do arquivo, não por um caminho do seu computador.

Tudo o que o app grava aparece em **Atividades**, no nome de quem conectou e marcado como vindo do conector.

## Desconectar

Na tela **Conector de IA**, em **Apps conectados**, clique em **Desconectar**. O app perde o acesso na hora. Para usar de novo, conecte outra vez pelo app.

Também perdem o acesso na hora todos os apps de uma pessoa quando ela é **suspensa**, **removida** ou tem a **senha reiniciada** pelo `root`.

## Segurança

- A página de autorização não abre dentro de outro site (iframe), para ninguém esconder o botão **Autorizar** atrás de outra coisa.
- O nome do app é o que ele mesmo informa. Antes de autorizar, confira se foi você quem pediu a conexão e para onde ele volta (aparece embaixo do nome).
- O app nunca recebe a chave do Convex nem o seu login. As ferramentas chamam o backend com um acesso de 5 minutos no seu nome, criado dentro do próprio Convex.

## Para quem desenvolve

O conector roda dentro do Convex do site, com o componente `@convex-dev/mcp` (OAuth e conexões) e as ferramentas do `@rubrica/mcp` numa action Node. O CLI gera os arquivos no `create` e no `update`. Detalhes em `docs/v2/mcp.md`, seção "Conector online". A página de autorização pode apontar para outro endereço com a variável `MCP_CONSENT_URL` (veja [Variáveis](./variaveis.md)).
