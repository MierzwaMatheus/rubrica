/**
 * Login pelo GateKey (modo opcional). Com `RUBRICA_AUTH=gatekey`, o painel entra pelo
 * GateKey (OIDC) e o papel de cada pessoa é o perfil dela no app do GateKey: o Rubrica
 * não guarda papel. Sem a variável, vale o login por senha de sempre.
 *
 * Variáveis do Convex no modo gatekey:
 *   GATEKEY_ISSUER         claim `iss` dos tokens (ex.: https://auth.mmlo.app/t/mmlo)
 *   GATEKEY_CLIENT_ID      app do site no GateKey (o `aud` do token)
 *   GATEKEY_JWKS_URL       opcional: JWKS alcançável pelo Convex (padrão <issuer>/jwks)
 *   GATEKEY_SERVER_BASE    opcional: base de /token e /api/v1 (padrão: o issuer)
 *   GATEKEY_SERVER_SECRET  credencial de servidor do app (gestão de usuários e conector de IA)
 *
 * Arquivo sem Convex no caminho de execução: o `auth.config.ts` do projeto importa daqui.
 */
import { gateKeyAuthProvider, getAccessFromIdentity, type GateKeyCustomJwtProvider } from "../../vendor/gatekey/convex/server";
import { isRole, type Role } from "./roles";

export type Env = Record<string, string | undefined>;
export type AuthMode = "password" | "gatekey";

export function authMode(env: Env = process.env): AuthMode {
  return env.RUBRICA_AUTH?.trim().toLowerCase() === "gatekey" ? "gatekey" : "password";
}

export function isGateKeyMode(env: Env = process.env): boolean {
  return authMode(env) === "gatekey";
}

const trimSlash = (url: string) => url.trim().replace(/\/+$/, "");

export interface GateKeyConfig {
  issuer: string;
  clientId: string;
  jwksUrl: string;
  serverBase: string;
  serverSecret: string | undefined;
}

export function gatekeyConfig(env: Env = process.env): GateKeyConfig {
  if (!env.GATEKEY_ISSUER?.trim()) throw new Error("Falta a variável GATEKEY_ISSUER no Convex (login pelo GateKey).");
  if (!env.GATEKEY_CLIENT_ID?.trim()) throw new Error("Falta a variável GATEKEY_CLIENT_ID no Convex (login pelo GateKey).");
  const issuer = trimSlash(env.GATEKEY_ISSUER);
  return {
    issuer,
    clientId: env.GATEKEY_CLIENT_ID.trim(),
    jwksUrl: env.GATEKEY_JWKS_URL?.trim() || `${issuer}/jwks`,
    serverBase: env.GATEKEY_SERVER_BASE?.trim() ? trimSlash(env.GATEKEY_SERVER_BASE) : issuer,
    serverSecret: env.GATEKEY_SERVER_SECRET || undefined,
  };
}

export type ConvexAuthProvider = { domain: string | undefined; applicationID: "convex" };

/**
 * Provedores do `convex/auth.config.ts` do projeto. O do Convex Auth fica nos dois modos:
 * no gatekey ele só valida os tokens que o conector de IA emite para o usuário da conexão.
 */
export function rubricaAuthProviders(env: Env = process.env): Array<ConvexAuthProvider | GateKeyCustomJwtProvider> {
  const convexAuth: ConvexAuthProvider = { domain: env.CONVEX_SITE_URL, applicationID: "convex" };
  if (!isGateKeyMode(env)) return [convexAuth];
  const { issuer, clientId, jwksUrl } = gatekeyConfig(env);
  return [convexAuth, gateKeyAuthProvider({ issuer, clientId, jwksUrl })];
}

/** O que o Convex devolve em `ctx.auth.getUserIdentity()` (com as claims extras). */
export type IdentityLike = { subject: string; issuer: string; tokenIdentifier?: string } & Record<string, unknown>;

/** Token emitido pelo GateKey deste site (o `aud` o Convex já conferiu pelo provedor). */
export function isGateKeyIdentity(identity: IdentityLike, env: Env = process.env): boolean {
  if (!isGateKeyMode(env) || !env.GATEKEY_ISSUER) return false;
  return trimSlash(identity.issuer) === trimSlash(env.GATEKEY_ISSUER);
}

/** Papel = o perfil do token que é um papel do Rubrica. Nenhum, ou mais de um, dá `null`. */
export function roleFromIdentity(identity: IdentityLike): Role | null {
  const { access } = getAccessFromIdentity(identity);
  return singleRole(access.profiles);
}

export function singleRole(profiles: readonly string[]): Role | null {
  const roles = [...new Set(profiles.filter(isRole))];
  return roles.length === 1 ? roles[0]! : null;
}

function parse(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function profileClaim(identity: IdentityLike, key: string): unknown {
  const profile = parse(identity.profile);
  if (profile && typeof profile === "object" && key in profile) return (profile as Record<string, unknown>)[key];
  return identity[`profile.${key}`];
}

/** E-mail verificado do perfil do GateKey, em minúsculas. */
export function emailOf(identity: IdentityLike): string | null {
  const email = profileClaim(identity, "email");
  if (typeof email !== "string" || !email.trim()) return null;
  if (profileClaim(identity, "email_verified") === false) return null;
  return email.trim().toLowerCase();
}

export function nameOf(identity: IdentityLike): string | undefined {
  const name = profileClaim(identity, "name");
  return typeof name === "string" && name.trim() ? name.trim() : undefined;
}
