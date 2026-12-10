# Login do MCP local pelo GateKey (entrega)

Branch `feat/gatekey-mcp-login` (sobre `feat/gatekey-auth`). Com o site no modo gatekey, `npx rubrica mcp login` entra pelo navegador (OIDC, authorization code + PKCE S256, redirect loopback). No modo senha nada muda: mesmo fluxo, mesmas mensagens, mesma sessão (a suíte antiga passa sem alteração).

## Feito

- **`users.authConfig`** (query pública, `packages/core/src/convex/users.ts`): `{mode:"password"}` ou `{mode:"gatekey", issuer, clientId, accountUrl}`. `accountUrl` = `GATEKEY_ACCOUNT_URL` ou `<origem do issuer>/conta`. Sem segredo. Mínima de propósito, para o merge com o painel (mesmo nome e formato combinados). Teste em `test/convex/gatekey-authconfig.test.ts`; reexportação da demo atualizada.
- **`src/gatekey.ts`** (novo): PKCE S256, `state`/`nonce` aleatórios, discovery com conferência do `issuer` (endpoints `https` ou `http` em loopback), URL de autorização (`scope=openid email profile offline_access`), servidor de callback em `127.0.0.1:0` (`/callback`; `state` ausente ou errado é ignorado com 400 e o servidor segue esperando; `error` vira mensagem; página HTML de sucesso/falha; tempo limite de 5 min), troca do code como cliente público (sem segredo) com conferência do `nonce` do `id_token`, refresh, revogação (RFC 7009) e abertura do navegador por plataforma (`open`, `xdg-open`, `rundll32`). A URL é sempre impressa.
- **Sessão** (`session.ts`): mesmo arquivo, 600, temporário + rename. Tipo novo `GateKeySession {authMode:"gatekey", convexUrl, email, issuer, clientId, token, refreshToken, savedAt}`; o `id_token` não é guardado. Sessão antiga sem `authMode` = senha. `SessionStore.withLock`: trava entre processos (`<arquivo>.lock`, exclusiva, vence em 30 s).
- **`AuthManager`** (`client.ts`): `authConfig()` (query sem token; backend sem a função = senha), `saveGateKey()`, `authMode()`. Renovação no GateKey com o single-flight de antes **mais** a trava entre processos: dentro dela relê o arquivo e usa o token de outro processo se ele for diferente do recusado e ainda bom (o refresh é de uso único e o reuso revoga a família). `invalid_grant` apaga a sessão e pede o login de novo; erro de rede mantém a sessão. `signOut` no modo gatekey revoga o refresh (melhor esforço) e não chama o Convex Auth. O caminho do modo senha é o mesmo de antes.
- **CLI** (`cli.ts`): no modo gatekey, `login` faz o fluxo do navegador, grava a sessão, chama `users.ensureGateKeyAccount` (se falhar, desfaz a sessão) e depois `users.me`, exige papel e mostra conta e papel. `--senha-stdin` é recusado nesse modo; `--email` é ignorado com aviso; `--sem-navegador` só imprime o endereço. `whoami` acrescenta "login pelo GateKey" (a linha do modo senha não mudou). `logout` revoga e apaga.
- **Ferramentas**: `login` num site com GateKey devolve só a instrução do terminal (`npx rubrica mcp login`, navegador) e nunca usa `password`, nem com `RUBRICA_MCP_ALLOW_PASSWORD=1`. `whoami` mostra `authMode`. A visibilidade das ferramentas continua pelo papel do `users.me` (que no modo gatekey vem do perfil do token).
- `RubricaError` foi para `src/errors.ts` (reexportado por `client.ts`), para o `gatekey.ts` não criar ciclo de importação.
- **Testes**: GateKey falso por HTTP (`test/gatekeyStub.ts`: discovery, `/authorize` que redireciona, `/token` com PKCE e refresh rotativo com detecção de reuso, `/revoke`). `gatekey.test.ts` (14), `client-gatekey.test.ts` (11), `cli-gatekey.test.ts` (4, CLI em processo com o "navegador" trocado por um `fetch`), `tools-auth-gatekey.test.ts` (3). Nenhum navegador de verdade.
- **Docs**: `docs/v2/mcp.md` (seção "Login pelo GateKey"), `docs/guia/agentes.md` e `.en.md`, `docs/guia/conectar-ia.md` e `.en.md`.

## Configuração no GateKey

- No app do site (o mesmo `GATEKEY_CLIENT_ID` do Convex: o `aud` do token precisa bater com o provedor do `auth.config.ts`), cadastrar a redirect URI **`http://127.0.0.1/callback`**. Vale para qualquer porta; `localhost` é recusado.
- O app precisa aceitar a troca sem segredo (cliente público, `none` no `/token`). Se o app do site for confidencial, o `/token` responde `invalid_client` e o CLI diz isso.

## Fora

- `accountUrl` não é usado pelo CLI (fica para o painel).
- O conector online não muda (já tratado na entrega do backend).
- Sem changeset, pelo mesmo motivo da entrega do backend (`@gatekey/convex` fora do npm).
- O `vendor/gatekey-convex-0.2.0.tgz` é ignorado pelo git (`*.tgz`); para o `pnpm install` desta worktree foi copiado da worktree do backend. Quem clonar a branch precisa fazer o mesmo até o pacote ir para o npm.

## Dúvidas

- Escopo: o GateKey emite refresh token mesmo sem `offline_access` (confirmado no `tokenHandler`), mas o discovery o anuncia e pedi assim mesmo. Se o consentimento do GateKey tratar `offline_access` como escopo novo, a pessoa vê a tela de consentimento uma vez.
- O app do site no GateKey é público ou confidencial? A entrega do backend fala em "app confidencial" com `GATEKEY_SERVER_SECRET`. Se o tipo for `confidential`, o login do CLI (cliente público) é recusado: aí é preciso deixar o app público com credencial de servidor à parte (como o GateKey permite) ou criar um app público para o CLI com o mesmo `aud`, o que hoje o backend não aceita.
- Login remoto (SSH): o redirect volta para `127.0.0.1` da máquina do navegador. Sem encaminhar a porta, não funciona; não há fluxo de device code no GateKey.
