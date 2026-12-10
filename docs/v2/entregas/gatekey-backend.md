# Login pelo GateKey: backend (entrega)

Branch `feat/gatekey-auth`. Modo opcional: com `RUBRICA_AUTH=gatekey` o painel entra pelo GateKey (OIDC) e o papel de cada pessoa é o **perfil dela no app do GateKey** (um dos 6 papéis de `lib/roles.ts`, exclusivo). O Rubrica não guarda papel nesse modo. Sem a variável, vale o login por senha de sempre (suíte antiga inteira verde, sem mudança de comportamento).

## Feito

- **Dependência**: `@gatekey/convex` 0.2.0 em `packages/core` (`^0.2.0`), servido por `vendor/gatekey-convex-0.2.0.tgz` via `pnpm.overrides` na raiz. **Remover o override (e o `vendor/`) depois de publicar o pacote no npm.** O SDK funcionou importado no núcleo (sem problema de ESM/bundle no convex-test nem no `tsc`).
- **Modo e configuração** (`src/convex/lib/gatekey.ts`, exportado também como `@rubrica/core/convex/auth-config`): `authMode`, `isGateKeyMode`, `gatekeyConfig`, `rubricaAuthProviders`, leitura do token (`roleFromIdentity`, `emailOf`, `nameOf`, `isGateKeyIdentity`). Tudo com `env = process.env` como parâmetro.
- **`createAuth()`**: `providers: []` no modo gatekey. Como o `convex/auth.ts` é avaliado uma vez, o `PasswordNoSignUp` também recusa em tempo de execução no modo gatekey (login por senha impossível mesmo com a senha certa).
- **Tabelas** (aditivas): `gatekeyAccounts {sub, userId, linkedAt}` (`by_sub`, `by_user`) e `gatekeyRevocations {sub, gv, revokedAt}` (`by_sub`).
- **`users.ensureGateKeyAccount`** (mutation pública): o painel chama logo depois do login. Liga pelo `sub`; senão pelo e-mail verificado, sem diferenciar maiúsculas, ao `users` que já existe (quem veio da senha mantém conteúdo e auditoria); senão cria. Sincroniza nome e e-mail. Idempotente. Recusa e-mail já ligado a outra conta do GateKey.
- **`requireAuth` / `requireRole` / `actionUserId`** (mesma assinatura, 74 chamadas intocadas): no modo gatekey vale só o token do GateKey deste site (issuer), não revogado, com conta ligada; papel = o único perfil do token que é papel do Rubrica (nenhum ou mais de um → "Sem permissão para esta ação"). Suspensão e troca de senha não se aplicam (o GateKey não emite token para suspenso). Token de senha não vale no modo gatekey. `users.actor` resolve igual (e devolve `gatekeySub`).
- **`users.me`**: acrescenta `authMode` (`"password"` ou `"gatekey"`) nos dois modos. No gatekey devolve `{userId, email, name, role, suspended: false, mustChangePassword: false, authMode: "gatekey"}`, ou `null` sem login ou antes do `ensureGateKeyAccount`. `users.isSetupRequired` é `false` no modo gatekey.
- **Gestão de usuários pelo GateKey** (actions novas, só root, `lib/gatekeyApi.ts`): token `client_credentials` em cache (`POST <serverBase>/token`, Basic `<GATEKEY_CLIENT_ID>:<GATEKEY_SERVER_SECRET>`, escopo `grants:read grants:write invites:read invites:write`; 401 renova e tenta uma vez). O alvo é o id do GateKey (`gatekeyUserId`), porque quem nunca entrou ainda não tem usuário no Rubrica.

  | Modo senha | Modo gatekey | API |
  |---|---|---|
  | `list` (query) | `gatekeyList` → `[{gatekeyUserId, userId \| null, email, name, role, suspended}]` | `GET /grants` (todas as páginas) |
  | `create` | `gatekeyInvite {email, role, name?}` → `{status: "granted", gatekeyUserId}` ou `{status: "pending", inviteId, email, role, expiresAt, emailSent}` | `POST /invites` |
  | `setRole` | `gatekeySetRole {gatekeyUserId, role}` | `PUT /grants/users/:id` |
  | `suspend` | `gatekeySuspend {gatekeyUserId, reason?}` | `POST /users/:id/suspend` |
  | `reactivate` | `gatekeyReactivate {gatekeyUserId}` | `POST /users/:id/reactivate` |
  | `remove` | `gatekeyRemove {gatekeyUserId}` (o usuário do Rubrica fica, com o histórico) | `PUT /grants/users/:id` com `[]` |
  | — | `listInvites` → `[{id, email, role, expiresAt}]` | `GET /invites` |
  | — | `revokeInvite {inviteId}` | `DELETE /invites/:id` |

  Mantidos: só root (`PERMISSIONS.users`), ninguém muda o próprio papel nem se suspende ou remove (recusado antes de chamar o GateKey), rate limit `user_create` no convite, auditoria por `logFromAction` com ator = userId do Convex e alvo = userId do Rubrica (ou `gatekey:<id>` para quem nunca entrou). `409 last_holder` vira "O site precisa de pelo menos um root" (a mesma do painel); demais códigos têm mensagem pt-BR (`exclusive_conflict`, `duplicate_invite`, `not_found`, `unknown_profile`, `insufficient_scope`, `unauthorized`, `rate_limited`...). Lê o erro nos dois formatos (`{error:{code,message}}` do contrato combinado e `{error:"code",message}` do `management-api.md`).
- **Funções do modo senha no modo gatekey**: `list`, `create`, `setRole`, `suspend`, `reactivate`, `remove` recusam com "Neste site os usuários são geridos pelo GateKey..."; `resetPassword`, `changePassword`, `setupRoot`, `resetPasswordInternal` recusam com "Este site entra pelo GateKey: senhas são trocadas lá, não no Rubrica".
- **Back-channel logout**: `POST /gatekey/logout` (`gatekeyRoutes.ts`, registrado em `rubrica.http`) valida o `logout_token` pelo JWKS (`verifyLogoutToken`) e grava o maior `gv` por `sub` (`users.recordGateKeyRevocation`, interna). Semântica do SDK (`isTokenRevoked`): recusa token com `gv` **menor** que o gravado (o mesmo `gv` passa, porque é o token novo emitido depois do corte); token sem `gv` com aviso gravado é recusado. 204 com `Cache-Control: no-store`; token inválido 400; modo senha 404.
- **Conector de IA** (`packages/mcp/src/convex/node.ts`): o token da conexão é do próprio Convex. No modo gatekey, a action do `/mcp` chama `rubrica/users:connectorRole` (interna do núcleo) a cada mensagem: pega o `sub` em `gatekeyAccounts`, consulta `GET /grants?userId=<sub>` (cache de 30 s por `sub`) e recusa suspenso, sem acesso, sem papel ou sem conta ligada (lista vazia; ferramenta com o motivo). Com acesso, o papel conferido vai na claim `role` do token de 5 min que as ferramentas usam; o núcleo só aceita essa claim em token `via: "mcp"` de conta do GateKey ligada. No modo senha nada muda (nem chama o núcleo).
- **Testes**: GateKey falso em `test/convex/gatekeyFake.ts` (chaves RS256 com `jose`, JWKS, `/token`, Management API e `logout_token` assinados). Arquivos `gatekey-lib`, `gatekey-auth`, `gatekey-logout`, `gatekey-users`, `gatekey-connector` no núcleo e casos novos em `packages/mcp/test/connector.test.ts`.

## Variáveis de ambiente (Convex)

| Variável | Obrigatória | Padrão | Para quê |
|---|---|---|---|
| `RUBRICA_AUTH` | não | `password` | `gatekey` liga o modo |
| `GATEKEY_ISSUER` | sim no modo gatekey | — | claim `iss` (ex.: `https://auth.mmlo.app/t/mmlo`) |
| `GATEKEY_CLIENT_ID` | sim no modo gatekey | — | app do site no GateKey (`aud`) |
| `GATEKEY_JWKS_URL` | não | `<issuer>/jwks` | JWKS alcançável pelo Convex |
| `GATEKEY_SERVER_BASE` | não | o issuer | base de `/token` e `/api/v1` (chamadas servidor a servidor) |
| `GATEKEY_SERVER_SECRET` | sim para gestão de usuários e conector | — | credencial de servidor do app |

No GateKey: app confidencial com os 6 perfis (`root`, `admin`, `content-editor`, `blog-editor`, `proposal-editor`, `comercial`) exclusivos, `managementScopes` com `grants:read grants:write invites:read invites:write`, e a URL de back-channel logout `https://<deployment>.convex.site/gatekey/logout`.

## `convex/auth.config.ts` esperado (a onda do CLI gera)

```ts
import { rubricaAuthProviders } from "@rubrica/core/convex/auth-config";

export default { providers: rubricaAuthProviders() };
```

Modo senha: `[{ domain: CONVEX_SITE_URL, applicationID: "convex" }]` (o mesmo de hoje). Modo gatekey: esse mais `{ type: "customJwt", applicationID: GATEKEY_CLIENT_ID, issuer, jwks, algorithm: "RS256" }`. O do Convex Auth fica no modo gatekey porque valida os tokens do conector de IA. Trocar `RUBRICA_AUTH` ou as variáveis do GateKey exige publicar o Convex de novo (o `auth.config.ts` é lido na publicação).

## Fora

- Painel (login pelo GateKey, chamar `ensureGateKeyAccount`, tela de usuários com as funções `gatekey*`, ramificar por `me.authMode`), login do MCP local pelo CLI e mudanças do `create-rubrica` (gerar o `auth.config.ts`, `setup` das variáveis): outras ondas.
- **Changeset não incluído de propósito**: o `@rubrica/core` passa a depender de `@gatekey/convex`, que ainda não está no npm. Publicar o núcleo antes disso quebra a instalação dos projetos. Criar o changeset (`minor` em `@rubrica/core` e `@rubrica/mcp`) quando o SDK estiver publicado e o override sair.
- Guia público de variáveis (`docs/guia/variaveis.md` e `.en.md`) sem as variáveis novas: entra com o painel.
- No modo gatekey, remover ou suspender alguém não desconecta os apps de IA da pessoa no componente `mcp` (como o modo senha faz); o corte vale assim mesmo, porque cada chamada do conector confere o acesso no GateKey (até 30 s de cache).
- `gatekeyAccounts` não entrou nas fontes de dado pessoal (`personalData.ts`): guarda só o id do GateKey ligado ao usuário.

## Dúvidas

- Tabela de revogação com `revokedAt` (não `at`, como no pedido): é o nome que o `isTokenRevoked` do SDK espera, então a linha vai direto para ele.
- Papel exclusivo: se o token trouxer dois papéis do Rubrica, trato como sem papel ("Sem permissão"). Confirmar se é o desejado.
- `gatekeyInvite` aceita só os papéis atribuíveis de hoje (sem `root`, como o `create`); `gatekeySetRole` aceita `root` (como o `setRole`). O primeiro root vem do admin do GateKey.
- `me` devolve `null` para quem entrou no GateKey mas ainda não chamou `ensureGateKeyAccount`; o painel deve chamar o `ensure` antes do `me`.
- O contrato da Management API foi seguido como combinado (`PUT /grants/users/:id`, `/users/:id/suspend|reactivate`, `email` e `suspended` no `GET /grants`), que ainda não está no `management-api.md` do GateKey.
