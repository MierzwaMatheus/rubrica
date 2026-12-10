# SDKs do GateKey embutidos

`react/` = `@gatekey/react` e `convex/` = `@gatekey/convex`, versão **0.2.1**, compilados (`dist/`),
copiados da Release `sdk-v0.2.1` de https://github.com/MierzwaMatheus/gatekey-v2/releases.

Ficam aqui porque os SDKs não estão no npm e o npm 12 recusa dependência por endereço vinda de dentro
de outro pacote: quem instala o `@rubrica/core` precisa receber tudo pelo npm.

Para atualizar: baixar `gatekey-react-<v>.tgz` e `gatekey-convex-<v>.tgz` da Release nova, copiar os
`.js` e `.d.ts` de `package/dist/` para cada pasta e, em `convex/react.js`, trocar `"@gatekey/react"`
por `"../react/index"`. Não edite os arquivos à mão.
