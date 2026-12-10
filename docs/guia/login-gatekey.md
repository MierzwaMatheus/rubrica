# Login pelo GateKey

Por padrão, quem entra no painel usa **e-mail e senha**, guardados no próprio site. Com o **GateKey**, o login passa a ser um serviço à parte: a pessoa entra por ele (com a conta dela, 2º fator e recuperação de senha do GateKey), e **o papel dela no painel é o perfil dela no app do site dentro do GateKey**. O Rubrica não guarda senha nem papel nesse modo.

É uma escolha **opcional**. Sem fazer nada, o site continua entrando por senha, exatamente como antes.

## Quando usar

- Você cuida de **vários sites** ou de uma equipe e quer **uma conta só** para entrar em todos.
- A empresa já usa o GateKey para outros sistemas.
- Você quer **convidar, suspender e remover** pessoas num lugar central, com proteção para o site nunca ficar sem administrador.

Se o site é só seu, com um ou dois usuários, a **senha** é mais simples: não há nada para montar. Dá para trocar depois.

## As duas opções

**1. Usar um GateKey que já existe.** Peça a quem administra o GateKey (por exemplo, o GateKey hospedado pelo autor do Rubrica, ou o da sua empresa) para criar o app do seu site. Você não monta nada além do que está neste guia. É o caminho mais curto.

**2. Montar o seu próprio GateKey.** Você tem o controle total, mas também a conta. O que isso custa:

- **Mais um projeto no Convex** (o GateKey tem backend próprio) e a hospedagem do painel dele.
- **Um domínio** (ou subdomínio) para o endereço do login, como `auth.seusite.com`.
- **Resend** (ou outro serviço de e-mail) para os convites e a recuperação de senha, com domínio verificado.
- **Chaves e segredos** para guardar com cuidado: as chaves de assinatura do GateKey e o segredo de servidor de cada app.
- Atualizar e cuidar dele como de qualquer outro sistema.

O passo a passo de montar o GateKey está no repositório dele; este guia cobre o que muda no site.

## Ligar o login pelo GateKey

Você precisa de duas coisas de quem administra o GateKey: o **endereço** do GateKey (o *issuer*, como `https://auth.mmlo.app/t/mmlo`) e o **id do app** do site. O **segredo de servidor** do app vem depois.

1. **Rode o `setup`** (ou, num site que já existe, o `config`):

   ```bash
   npx create-rubrica setup             # escolha "GateKey" em "Login do painel"
   npx create-rubrica config            # "Login do painel"
   ```

   Ele pergunta o endereço, o id do app e o segredo (digitado oculto). Sem terminal, as opções fazem o mesmo, e o segredo vai pela entrada padrão para não ficar no histórico:

   ```bash
   echo "$SEGREDO" | npx create-rubrica setup --auth gatekey \
     --gatekey-issuer https://auth.mmlo.app/t/mmlo \
     --gatekey-client-id rubrica-meusite --gatekey-secret-stdin
   ```

   O segredo vai **só para o Convex**. Nunca é gravado em arquivo nem mostrado. O `rubrica.json` guarda apenas o modo, o endereço e o id do app.

2. **Peça a quem administra o GateKey** para cadastrar o app. O `setup` mostra a lista pronta; ela é esta:

   | O quê | Valor |
   |---|---|
   | Tipo do app | Cliente **público** (o painel é uma página no navegador) |
   | Endereço de retorno do login | `https://<seu-site>/admin/callback` |
   | Endereço de retorno do logout | `https://<seu-site>/admin` |
   | Retorno do login do MCP no terminal | `http://127.0.0.1/callback` |
   | Logout em segundo plano (*back-channel*) | `<endereço .convex.site do site>/gatekey/logout` |
   | Segredo de servidor, com os escopos | `grants:read grants:write invites:read invites:write` |

   Para testar no computador, acrescente também `http://localhost:4321/admin/callback` e `http://localhost:4321/admin`.

3. **Cole o esquema de acesso** no app (o `setup` imprime o JSON pronto). São os 6 perfis, todos **exclusivos** (cada pessoa tem um só), e o `root` com `atLeastOne: true`, que impede o site de ficar sem ninguém no comando.

4. **Dê o perfil `root` a quem instala o site.** É o primeiro acesso ao painel: sem root, ninguém entra para convidar os outros.

5. **Publique o backend** no Convex de desenvolvimento (`npx convex dev --once`; o `setup` já faz) e, quando for ao ar, rode `npx create-rubrica publicar`: ele leva as variáveis do GateKey para a produção. O segredo de servidor da produção só entra se faltar lá.

Em **projetos que já existem**, o arquivo `convex/auth.config.ts` é do projeto e precisa chamar `rubricaAuthProviders()`. O `update` troca sozinho o arquivo que está idêntico ao modelo antigo e, se você personalizou, mostra o que fazer. As variáveis estão em [Variáveis de ambiente](./variaveis.md#login-pelo-gatekey).

## Papéis = perfis do GateKey

Cada papel do painel é um **perfil** no app do GateKey, com o mesmo nome. Os papéis estão descritos em [Conteúdo](./conteudo.md).

| Perfil no GateKey | Nome no painel |
|---|---|
| `root` | Agência (root) |
| `admin` | Administrador |
| `content-editor` | Editor de conteúdo |
| `blog-editor` | Editor do blog |
| `proposal-editor` | Editor de propostas |
| `comercial` | Comercial |

Quem entra sem nenhum desses perfis vê "Sem acesso a este painel". Quem tem mais de um é tratado como sem acesso (por isso os perfis são exclusivos).

## Gerenciar a equipe pelo painel

Com o GateKey ligado, a tela **Usuários** do painel (só `root`) conversa com o GateKey:

- **Convidar:** e-mail e papel (menos `root`). Se a pessoa já tem conta no GateKey, o acesso é liberado na hora; senão, ela recebe um convite por e-mail. Os convites pendentes aparecem numa lista, onde dá para revogá-los.
- **Trocar o papel:** pelo seletor da linha.
- **Suspender e reativar:** a pessoa deixa de entrar em todos os apps do GateKey, não só neste.
- **Remover o acesso:** tira o perfil dela deste app. O usuário e o histórico dele continuam no Rubrica.

Regras: ninguém muda o **próprio** papel, nem suspende ou remove a si mesmo, e o site **nunca fica sem `root`** (o GateKey recusa tirar o último). Não existe "reiniciar senha" no painel: senha, 2º fator e recuperação são da conta no GateKey (o painel tem um link "Gerenciar minha conta no GateKey"). O comando `npx create-rubrica senha` só explica isso.

Suspender ou remover alguém corta o acesso ao painel e aos apps de IA em até 30 segundos, e o logout em segundo plano encerra as sessões abertas.

## Login do MCP pelo navegador

No modo senha, `npx rubrica mcp login` pergunta e-mail e senha. No GateKey, o mesmo comando **abre o navegador** na página do GateKey, e a pessoa entra com a conta dela (por isso o retorno `http://127.0.0.1/callback` do app). A senha nunca passa pelo terminal nem pelo agente. O papel do agente é o perfil da pessoa no GateKey, como no painel. Mais em [Agentes de IA](./agentes.md) e em [Conectar apps de IA](./conectar-ia.md).

## Migrar os usuários existentes

Ao trocar de senha para GateKey, **nada é apagado**: as contas, o conteúdo e o histórico de quem já usava o painel continuam no Rubrica. No primeiro login pelo GateKey, a conta do GateKey é **ligada à conta antiga de mesmo e-mail** (o e-mail precisa estar verificado no GateKey), e a pessoa mantém o que criou.

O que falta é **criar essas pessoas no GateKey, com o perfil certo**. Isso é a **importação de usuários**:

1. Liste os usuários do site (tela **Usuários**, ainda no modo senha) com e-mail e papel de cada um.
2. Importe a lista no GateKey, no app do site, cada pessoa com o perfil que tinha. O script de importação fica no repositório do GateKey, não neste.
3. Só então rode `npx create-rubrica config --auth gatekey ...`, e avise a equipe que o login mudou: ninguém precisa da senha antiga.

Quem não for importado simplesmente não entra: o painel mostra "Sem acesso" até receber um perfil.

## Voltar para a senha

`npx create-rubrica config --auth senha` volta o site ao login por senha. Quem só existia no GateKey não tem senha: crie ou troque com `npx create-rubrica senha`. As variáveis do GateKey ficam no Convex, sem efeito.
