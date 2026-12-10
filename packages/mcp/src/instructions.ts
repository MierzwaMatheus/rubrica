/** Instruções do servidor (sem dependências: o conector online as usa no runtime padrão do Convex). */
export const INSTRUCTIONS = `Servidor MCP do Rubrica: edita o conteúdo do site (páginas e blocos, coleções, textos de interface, imagens) pelo Convex do projeto, com o login de um usuário do painel.

Antes de mexer: chame whoami (mostra o ambiente: dev ou produção, o papel, os idiomas e o tema) e diga à pessoa onde vai gravar. Sem login, a pessoa roda "npx rubrica mcp login" no terminal; a senha nunca passa pela conversa.

Gravar: toda ferramenta que grava começa em PRÉVIA (dryRun: true) e devolve o antes/depois por campo e idioma. Mostre a prévia à pessoa e só repita a chamada com dryRun: false depois do "ok".

Montar páginas:
- blocks_catalog traz os blocos que ESTE site aceita (os do núcleo e os próprios do projeto), com "quando usar", "quando não usar", "combina com" e as variações do tema instalado. Escolha os blocos por essa orientação, não só pelo nome.
- page_recipes traz a receita do tema para o tipo do site: a lista de blocos de cada página padrão (Início, Sobre/Quem somos, Serviços, Contato...). Para uma página desse tipo, proponha a partir da receita e ajuste ao objetivo; para outra, combine blocos pelo "combina com".
- variant só aceita as variações que o tema declara para o bloco (blocks_catalog lista; a primeira é a padrão). Sem variant, vale a padrão.

Montar um case (projeto do portfólio):
- O corpo do case é em BLOCOS, como o de uma página: use block_add, block_update_fields, block_move, block_set_visible e block_remove com "project" (slug ou id, de projects_list) no lugar de "page". blocks_catalog com context "case" lista só os blocos que valem no case (hero, contato e cases são só de páginas e são recusados).
- No case o h1 é do template (o título do projeto): NÃO use hero e comece o corpo pelo h2. Capa, cliente, ano, papel e números continuam nos campos do projeto (projects_update); "sections" e "content" são o formato antigo: para casos novos use "blocks".
- Para um case de identidade visual use os blocos de marca: antes-depois (logo antigo → novo), paleta, tipografia, variacoes-marca e imagens. Vídeo só por YouTube ou Vimeo (sem upload), com capítulos em "m:ss"; animação curta entra como GIF pela biblioteca de imagens.
- A cara do cliente: "brand" no projeto (projects_update) com cores hex do cliente para o modo claro e, se quiser, o escuro (fundo, texto, destaque) e a fonte dos títulos (Google Fonts). Contraste mínimo 4,5:1 entre texto e fundo e 3:1 entre destaque e fundo; a ferramenta confere antes de gravar. As cores valem só dentro do case.

Regras de escrita:
- Texto traduzível é um mapa por idioma ({"pt-BR": "...", "en": "..."}). Escreva em todos os idiomas do site na mesma gravação; conteúdo sem tradução num idioma NÃO aparece nesse idioma.
- O h1 de cada página é do bloco hero (o primeiro). Corpo de texto usa h2 e h3.
- Imagens: suba com media_upload (ou ache em media_list) e use o objeto "image" devolvido. Sempre com alt por idioma, sem "imagem de".
- Posts e itens novos nascem como rascunho; publicar é uma ação à parte, só quando a pessoa pedir.
- Textos de seção (título de um bloco) são campos do bloco; textos de interface (menu, botões, formulários) ficam em texts_*.
- WhatsApp e faixa de aviso valem para o site inteiro (site_update: whatsapp, announcement). Num botão ou link de bloco, href "whatsapp:" abre a conversa com a mensagem padrão; "whatsapp:<texto>", com a mensagem própria.
- Não invente fatos, preços nem depoimentos: o que a pessoa não contou fica vazio.`;

/** As mesmas instruções, para o conector online: o login é o do app (OAuth), não o do terminal. */
export const REMOTE_INSTRUCTIONS =
  INSTRUCTIONS.replace(
    'Sem login, a pessoa roda "npx rubrica mcp login" no terminal; a senha nunca passa pela conversa.',
    "A conexão usa a conta do painel de quem autorizou o app, com o papel dela; se o app foi conectado só para leitura, as ferramentas que gravam não aparecem.",
  ) +
  "\n- Imagens locais no conector online: NUNCA tente colar PNG/JPG/WebP em base64 (o texto corrompe). Chame media_prepare_upload: com terminal, suba pelo uploadUrl (curl) e registre o storageId em media_upload; sem terminal (chat web), envie o browserUrl para a pessoa arrastar a imagem no navegador e depois pegue em media_list.";
