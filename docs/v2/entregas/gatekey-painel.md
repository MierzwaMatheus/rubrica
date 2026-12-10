# Login pelo GateKey: painel (entrega)

Branch `feat/gatekey-painel` (sobre `feat/gatekey-auth`). O painel entra pelo GateKey quando o site está no modo gatekey; no modo senha nada muda (suíte antiga de pé, mais testes de regressão do modo senha).

## Feito

- **Modo em tempo de execução**: query pública `users.authConfig` → `{mode:"password"}` ou `{mode:"gatekey", issuer, clientId, accountUrl}` (`accountUrl` = `<origem do issuer>/conta`; nunca expõe segredo). Reexportada em `apps/demo/convex/rubrica/users.ts`. O painel pergunta ao abrir; backend sem a função (versão antiga) cai no modo senha; erro de rede mostra aviso em vez de cair na senha.
- **`admin/data/convex.tsx`**: modo gatekey = `GateKeyProvider` (`redirectUri` `${origin}/admin/callback`, `postLogoutRedirectUri` `${origin}/admin`, refresh em `createSessionStorageRefreshStore("rubrica:gk:<clientId>")`) + `ConvexProviderWithAuth` com `useConvexAuthFromGateKey` + `GateKeyAccessBoundary`. Modo senha: `ConvexAuthProvider` como antes. `AuthState` ganhou `mode`, `login`, `accountUrl`, `loginError`, `sdkStatus` (opcionais).
- **Gate (`App.tsx`)**: gatekey sem login = tela com um botão "Entrar com GateKey" (sem e-mail/senha/primeiro acesso, erro do SDK em pt-BR); com login chama `users.ensureGateKeyAccount` uma vez e só então `users.me`; sem papel = "Sem acesso a este painel. Peça a quem administra o site." + Sair; sem troca de senha forçada. Falha do `ensure` mostra a mensagem do backend + Sair.
- **`/admin/callback`**: página estática nova (`routes.ts`, oculta do menu) tratada no Gate como no Códice: só decide depois que o SDK tira `code`/`error` da URL (corrige o "Entrando…" preso do login silencioso sem sessão). Volta à tela de origem guardada em `sessionStorage` (`rubrica:returnTo`, só caminhos `/admin…`). No modo senha, `/admin/callback` redireciona para `/admin`.
- **Logout**: `signOut` no modo gatekey = logout do SDK, volta a `/admin`.
- **Minha conta**: no gatekey, em vez de trocar senha, link "Gerenciar minha conta no GateKey" (`accountUrl`).
- **Usuários no gatekey** (`screens/UsersGateKey.tsx`; `Users.tsx` escolhe pelo modo): lista de `gatekeyList` (nome/e-mail, papel, "suspenso", "nunca entrou", "(você)"); convite (e-mail + papel sem root) → "Convite enviado por e-mail para x." (pendente) ou "Acesso liberado para x."; seção "Convites pendentes" com revogar; por linha: trocar papel, suspender (confirma), reativar, remover acesso (confirma). Sem reiniciar senha. Erros da API (último root, conflito, convite duplicado) aparecem como a mensagem pt-BR que a action lança (toast). Ninguém age em si mesmo (select, suspender e remover desabilitados). A lista recarrega depois de cada ação (são actions, não queries reativas).
- **Demo em memória** (`demo.ts`): opção `gatekey: true` (padrão continua senha). Lista com quem nunca entrou e um convite de exemplo, mesmas mensagens e regras (self, último root, convite duplicado), funções do modo senha recusadas como no backend. Flag no `/admin`: `?auth=gatekey` liga (a aba lembra), `?auth=senha` desliga (`data/demo-flag.ts`). O "Entrar com GateKey" da demo entra como o root.
- **Dependência**: `@gatekey/react` 0.2.0 vendorizado (`vendor/gatekey-react-0.2.0.tgz`), `pnpm.overrides` na raiz, `^0.2.0` em `packages/core`, e incluído nas dependências de pré-bundle do dev (`astro/dev-deps.ts`, exigido por teste existente). **Remover override e `vendor/` quando o SDK estiver no npm.**
- **Testes novos** (core): `gatekey-authconfig` (2, convex), `demo-gatekey` (7), `demo-gatekey-backend` (2), `gatekey-gate` (12), `users-gatekey` (12), `convex-backend` (6), `return-to` (3), `demo-flag` (2), mais 1 em `routes`. Core: 92 arquivos, 950 testes verdes; `pnpm -r check` verde; `astro build` do demo gera `/admin/callback` e inclui o SDK.

## Fora

- **Playwright e2e não estendido nem executado**: precisa de Chromium e a regra do projeto é testar telas pelo Claude in Chrome. A variante gatekey da demo (`/admin?auth=gatekey`) está pronta para isso.
- Teste manual contra um GateKey real (redirect, callback, logout, back-channel): não feito aqui.
- Guia público de variáveis/doc de uso, `create-rubrica` (gerar `auth.config.ts`, variáveis) e changeset: outras ondas (o changeset depende do `@gatekey/*` no npm).
- Textos do painel são pt-BR fixos no código (convenção atual do painel), sem i18n.

## Dúvidas / pontos de atenção

- **O GateKey precisa cadastrar** para o app do site: redirect URI `https://<site>/admin/callback` e post-logout `https://<site>/admin`.
- O `vendor/gatekey-convex-0.2.0.tgz` da onda de backend **não estava versionado** (o `.gitignore` ignora `*.tgz`), então a branch do backend não instala em máquina limpa. Adicionei `!vendor/*.tgz` ao `.gitignore` e versionei os dois tarballs aqui.
- No modo senha o painel agora faz uma consulta (`authConfig`) antes de mostrar o login (um spinner a mais, uma ida ao servidor). Alternativa se incomodar: guardar o último modo no `localStorage`.
- Quem tem papel `null` mas conta no GateKey aparece na lista como "sem papel" (o select oferece atribuir um).
- Reativar suspenso não pede confirmação (igual ao modo senha); suspender e remover pedem (`window.confirm`, convenção do painel).
