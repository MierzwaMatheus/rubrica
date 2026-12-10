# Login pelo GateKey: CLI e documentação (entrega)

Branch `feat/gatekey-cli` (sobre `feat/gatekey-painel`). O dono do site escolhe o login do painel: senha (padrão, nada muda) ou GateKey.

> **Não publicar antes de o `@gatekey/convex` e o `@gatekey/react` estarem no npm e de os overrides (`pnpm.overrides` na raiz) e a pasta `vendor/` serem removidos.** Os três changesets desta branch (`@rubrica/core`, `@rubrica/mcp` e `create-rubrica`, minor) puxam o `@rubrica/core` com essa dependência: soltar a versão antes quebra a instalação dos projetos. O changeset do `@rubrica/mcp` também presume o `rubrica mcp login` pelo navegador (outra branch) já integrado.

## Feito

- **`rubrica.json`**: chave opcional `auth` = `{mode:"senha"}` (padrão, ausente) ou `{mode:"gatekey", issuer, clientId}`. `validateAuth` recusa modo desconhecido, endereço que não seja https (http só em localhost), campos faltando e **qualquer chave extra, em especial segredo**. O `verificar` confere a chave e, no modo gatekey, exige que o `convex/auth.config.ts` use `rubricaAuthProviders`.
- **`setup`** (`--auth senha|gatekey`, `--gatekey-issuer`, `--gatekey-client-id`, `--gatekey-secret-stdin`, `--gatekey-jwks-url`, `--gatekey-server-base`): interativo pergunta "Login do painel" na primeira vez (só se o painel ainda não tem root). No GateKey: grava `RUBRICA_AUTH`, `GATEKEY_ISSUER`, `GATEKEY_CLIENT_ID`, `GATEKEY_SERVER_SECRET` (e JWKS/base só se passados) pelo helper de env existente, guarda só modo/issuer/clientId no `rubrica.json`, reescreve o `auth.config.ts` se for o modelo antigo, publica o dev de novo (`convex dev --once`, o `auth.config.ts` é lido na publicação), **não cria root com senha** e imprime o roteiro (app público, redirects `/admin/callback`, `/admin`, `http://127.0.0.1/callback`, back-channel `<CONVEX_SITE_URL>/gatekey/logout`, segredo com `grants:read grants:write invites:read invites:write`, perfil `root` para quem instala) mais o JSON do esquema de acesso (6 perfis exclusivos de `ROLES`/`ROLE_LABELS`, `root` com `atLeastOne: true`; campos conferidos em `convex/schema/access.ts` do GateKey: `key`, `name`, `dimensions`, `exclusive`, `atLeastOne`). Rodar de novo num projeto já em GateKey completa o que falta sem perguntar de novo.
- **`config`**: opção "Login do painel" e as mesmas flags. Senha → GateKey não apaga nada, avisa que os usuários existentes precisam ser migrados (link do guia) e que a conta do GateKey se liga à de mesmo e-mail; GateKey → senha avisa que quem só existia no GateKey não tem senha. Variáveis só no Convex de dev; produção com `--producao` e confirmação (uma só para tudo).
- **`convex/auth.config.ts`**: projetos novos geram `import { rubricaAuthProviders } ...; export default { providers: rubricaAuthProviders() }` (idem `apps/demo/convex`, comparado por teste). O `update` reescreve o arquivo **idêntico** ao modelo antigo (ignora CRLF e quebra final) e, se foi personalizado, lista "à mão: troque os provedores por rubricaAuthProviders()..." sem mexer. Só troca se o `@rubrica/core` instalado exporta `./convex/auth-config` (senão não mexe).
- **`senha`**: no modo GateKey explica (com o link `<origem do issuer>/conta`) e sai, sem perguntar nem chamar o Convex.
- **`publicar`**: no modo GateKey leva `RUBRICA_AUTH`, issuer, client id (seguem o computador) e o segredo (só se faltar na produção) para o Convex de produção e não cria root com senha. Não estava no pedido, mas sem isso o modo não funcionaria no site no ar.
- **Documentação**: `docs/guia/login-gatekey.md` e `.en.md` (o que é, quando usar, as duas opções com os custos de montar o próprio, passo a passo, papéis = perfis, equipe pelo painel, login do MCP pelo navegador, migração de usuários, voltar para senha), registrado em `apps/docs/src/lib/docsContent.ts`; `variaveis` (+en e `docs/v2/variaveis.md`, que um teste confere) e `cli` (+en) atualizados.
- **Changesets**: `gatekey-login-core.md`, `gatekey-login-mcp.md`, `gatekey-login-cli.md` (minor).

## Fora

- Teste manual contra um GateKey real (redirect, callback, logout em segundo plano) e navegador: não feito aqui.
- O script de importação de usuários (mora no repo do GateKey; o guia só descreve o fluxo).
- `AGENTS.md` (raiz e o gerado nos projetos) não ganhou a menção ao login pelo GateKey.
- `create` não ganhou `--auth`: o `setup` que ele oferece no fim já pergunta.

## Dúvidas / pontos de atenção

- **`create-rubrica test`: 1 falha que já existe fora desta branch**: `test/e2e/create.e2e.test.ts > os tipos do projeto passam (pnpm check)` (erro de tipos duplicados do `convex` em `convex/schema.ts` do projeto gerado). Reproduzido no `feat/gatekey-painel` e no merge-base com a `main`, sem nenhuma mudança minha. Os outros 442 testes passam.
- O segredo vai ao Convex por `npx convex env set -- NOME valor`, o mesmo helper de todas as variáveis secretas do CLI (Telegram, Resend...): o valor aparece na lista de processos por um instante. Não há outro caminho no helper atual.
- `managesUsers` no perfil `root` do esquema de acesso **não** foi incluído (existe no GateKey: "gerencia as pessoas deste app"). O pedido não o citava e ele dá poder de administração no GateKey; confirmar se o `root` deve levá-lo.
- Na primeira publicação, as variáveis do GateKey entram na produção depois do primeiro `convex deploy` do CLI; o build da Vercel publica o backend de novo e aí o `auth.config.ts` já as vê. Se quiser o GateKey valendo antes do primeiro deploy, é preciso mover a gravação.
- O app do GateKey é um só para dev e produção: os redirects de `localhost:4321` precisam estar cadastrados junto com os do site (o roteiro avisa).
