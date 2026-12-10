# Login pelo GateKey (opcional) — integração

Junta `gatekey-backend.md` (núcleo), `gatekey-painel.md` (painel), `gatekey-mcp-login.md` (CLI do
MCP) e `gatekey-cli.md` (create-rubrica). Senha continua o padrão; `RUBRICA_AUTH=gatekey` liga o
modo GateKey, em que papel, suspensão e senha moram no GateKey e o root gerencia a equipe pelo
painel do Rubrica (a API de gestão do GateKey faz o resto).

## Ajuste na integração
- Papel do conector de IA só vale em token emitido pelo próprio Convex do site (`CONVEX_SITE_URL`);
  antes, qualquer identidade `via: "mcp"` podia trazer um papel.

## Ensaio em dev
Portfólio (`calculating-hornet-420`) contra o GateKey de dev: login no painel, troca de papel,
suspender/reativar, convite com e sem conta, revogar convite, remover acesso e `rubrica mcp login`
pelo navegador: ok.

## Fora / pendente
- Os SDKs do GateKey entram por `vendor/*.tgz` + `pnpm.overrides` até `@gatekey/react` e
  `@gatekey/convex` 0.2.1 estarem no npm; tirar os overrides antes do release.
- e2e do create-rubrica "os tipos do projeto passam (pnpm check)" falha; segundo o agente, já falhava
  na base.
- O root não recebe `managesUsers` no GateKey: o painel do Rubrica já cobre a gestão da equipe.
