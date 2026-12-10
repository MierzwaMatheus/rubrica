/**
 * Login do painel: senha (padrão) ou GateKey. Aqui ficam as partes puras: o
 * `convex/auth.config.ts` (modelo novo e o antigo, para o `update` reconhecer), as
 * variáveis do Convex, o esquema de acesso que a pessoa que administra o GateKey cola e
 * o roteiro do que ela precisa cadastrar. Nada daqui escreve o segredo em arquivo ou tela.
 */
import { ROLES, ROLE_LABELS } from "@rubrica/core/convex/roles";
import { convexEnvSet, type ConvexContext } from "../utils/convex.js";

/** `convex/auth.config.ts` dos projetos novos: os provedores saem das variáveis do Convex (os dois modos). */
export const AUTH_CONFIG_SOURCE = `import { rubricaAuthProviders } from "@rubrica/core/convex/auth-config";

export default { providers: rubricaAuthProviders() };
`;

/** O arquivo que o CLI criava antes do modo GateKey (o `update` troca só se estiver idêntico). */
export const LEGACY_AUTH_CONFIG = `export default {
  providers: [
    {
      domain: process.env.CONVEX_SITE_URL,
      applicationID: "convex",
    },
  ],
};
`;

const normalize = (source: string) => `${source.replace(/\r\n/g, "\n").trimEnd()}\n`;

export type AuthConfigStatus = "ausente" | "novo" | "antigo" | "personalizado";

/** `novo`: já chama `rubricaAuthProviders`; `antigo`: idêntico ao modelo anterior; `personalizado`: o resto. */
export function classifyAuthConfig(source: string | undefined): AuthConfigStatus {
  if (source === undefined) return "ausente";
  if (source.includes("rubricaAuthProviders")) return "novo";
  return normalize(source) === normalize(LEGACY_AUTH_CONFIG) ? "antigo" : "personalizado";
}

/** O que fazer à mão quando o `auth.config.ts` foi personalizado. */
export const AUTH_CONFIG_TODO =
  'troque os provedores por rubricaAuthProviders() (import { rubricaAuthProviders } from "@rubrica/core/convex/auth-config"; export default { providers: [...rubricaAuthProviders(), /* os seus */] };). Sem isso o login pelo GateKey não funciona.';

export const normalizeIssuer = (issuer: string) => issuer.trim().replace(/\/+$/, "");

export interface GatekeyChoice {
  issuer: string;
  clientId: string;
  /** Segredo de servidor do app (só vai para o Convex). */
  secret?: string;
  jwksUrl?: string;
  serverBase?: string;
}

/** Variáveis do Convex do modo GateKey (as opcionais só entram quando informadas). */
export function gatekeyEnv(choice: GatekeyChoice): Record<string, string> {
  return {
    RUBRICA_AUTH: "gatekey",
    GATEKEY_ISSUER: normalizeIssuer(choice.issuer),
    GATEKEY_CLIENT_ID: choice.clientId.trim(),
    ...(choice.secret && { GATEKEY_SERVER_SECRET: choice.secret }),
    ...(choice.jwksUrl && { GATEKEY_JWKS_URL: choice.jwksUrl.trim() }),
    ...(choice.serverBase && { GATEKEY_SERVER_BASE: normalizeIssuer(choice.serverBase) }),
  };
}

export function applyGatekeyEnv(ctx: ConvexContext, choice: GatekeyChoice): string[] {
  const env = gatekeyEnv(choice);
  for (const [key, value] of Object.entries(env)) convexEnvSet(ctx, key, value);
  return Object.keys(env);
}

/** Volta o site ao login por senha (as variáveis do GateKey ficam, inertes). */
export function applyPasswordEnv(ctx: ConvexContext): void {
  convexEnvSet(ctx, "RUBRICA_AUTH", "password");
}

/** Escopos que o app do site pede para gerir as pessoas (`/grants` e `/invites`). */
export const MANAGEMENT_SCOPES = "grants:read grants:write invites:read invites:write";

/** Esquema de acesso do app no GateKey: um perfil exclusivo por papel; o root nunca fica vazio. */
export function gatekeyAccessSchema() {
  return {
    profiles: ROLES.map((key) => ({
      key,
      name: ROLE_LABELS[key],
      dimensions: [] as string[],
      exclusive: true,
      ...(key === "root" && { atLeastOne: true }),
    })),
    scopes: [] as { key: string }[],
    modifiers: [] as { key: string }[],
    dimensions: [] as { key: string }[],
  };
}

export const MCP_LOOPBACK_REDIRECT = "http://127.0.0.1/callback";

const trimSlash = (url: string) => url.trim().replace(/\/+$/, "");

/** Roteiro para quem administra o GateKey (não leva segredo). */
export function gatekeyAdminGuide(input: { siteUrl: string; convexSiteUrl?: string; issuer: string; clientId: string }): string {
  const site = trimSlash(input.siteUrl);
  const convexSite = input.convexSiteUrl ? trimSlash(input.convexSiteUrl) : "<CONVEX_SITE_URL>";
  return [
    `No GateKey (${normalizeIssuer(input.issuer)}), quem administra precisa:`,
    "",
    `1. Criar o app do site (cliente público) com o id "${input.clientId}" e estes endereços:`,
    `   Redirect (login):        ${site}/admin/callback`,
    `   Redirect pós-logout:     ${site}/admin`,
    `   Redirect do MCP local:   ${MCP_LOOPBACK_REDIRECT}  (login do "rubrica mcp login" pelo navegador)`,
    `   Logout em segundo plano: ${convexSite}/gatekey/logout`,
    "   (Para testar no computador, acrescente também http://localhost:4321/admin/callback e http://localhost:4321/admin.)",
    "2. Gerar o segredo de servidor do app, com os escopos de gestão:",
    `   ${MANAGEMENT_SCOPES}`,
    "   O segredo é digitado no setup (ou vai por --gatekey-secret-stdin) e só vai para o Convex.",
    "3. Colar o esquema de acesso abaixo no app (6 perfis exclusivos; o root nunca pode ficar sem ninguém):",
    "",
    JSON.stringify(gatekeyAccessSchema(), null, 2),
    "",
    `4. Dar o perfil root a quem instala o site (${ROLES[0]}): é o primeiro acesso ao painel.`,
    "",
    "Guia completo: https://userubrica.vercel.app/docs/guia/login-gatekey",
  ].join("\n");
}

/** Variáveis do GateKey que o `publicar` leva do computador para a produção. */
export const GATEKEY_ENV_KEYS = ["RUBRICA_AUTH", "GATEKEY_ISSUER", "GATEKEY_CLIENT_ID", "GATEKEY_SERVER_SECRET", "GATEKEY_JWKS_URL", "GATEKEY_SERVER_BASE"] as const;
