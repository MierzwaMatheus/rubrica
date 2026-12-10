/**
 * Login (`@convex-dev/auth` com senha, como na v1) e checagem de papéis.
 *
 * O cadastro público é bloqueado: só o root cria usuários (`users.create`), e o
 * primeiro root sai do `setup` do CLI (`users.setupRoot`, interna).
 *
 * Com `RUBRICA_AUTH=gatekey` (`lib/gatekey.ts`), o login é o do GateKey: a senha não
 * entra, a conta do GateKey fica ligada a um usuário do Rubrica (`gatekeyAccounts`) e o
 * papel é o perfil da pessoa no token, sem nada guardado em `userRoles`.
 */
import { convexAuth, getAuthUserId } from "@convex-dev/auth/server";
import { Password } from "@convex-dev/auth/providers/Password";
import { getAccessFromIdentity, isTokenRevoked } from "../vendor/gatekey/convex/server";
import { isGateKeyIdentity, isGateKeyMode, roleFromIdentity, type Env, type IdentityLike } from "./lib/gatekey";
import { isRole, PERMISSIONS, type Permission, type Role } from "./lib/roles";
import { ref, type ActionCtx, type Doc, type Id, type ReaderCtx } from "./server";

/**
 * Senhas erradas por conta, por hora. Depois disso, o Convex Auth bloqueia o login
 * (mesmo com a senha certa) e libera uma tentativa a cada 12 minutos. É o rate limit
 * do login: fica na tabela `authRateLimits` do próprio Convex Auth.
 */
export const MAX_FAILED_SIGN_INS_PER_HOUR = 5;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Recusa das funções de senha quando o login é o do GateKey. */
export const GATEKEY_NO_PASSWORD = "Este site entra pelo GateKey: senhas são trocadas lá, não no Rubrica";

export function assertPasswordMode(env: Env = process.env): void {
  if (isGateKeyMode(env)) throw new Error(GATEKEY_NO_PASSWORD);
}

/** Senha sem cadastro público (e sem login nenhum no modo gatekey). */
export const PasswordNoSignUp = Password({
  profile(params) {
    assertPasswordMode();
    if ((params as { flow?: string }).flow === "signUp") {
      throw new Error("Cadastro público desabilitado");
    }
    return { email: normalizeEmail(String(params.email)) };
  },
});

/** Provedores do Convex Auth: a senha, ou nenhum no modo gatekey (o login é no GateKey). */
export function authProviders(env: Env = process.env) {
  return isGateKeyMode(env) ? [] : [PasswordNoSignUp];
}

/** O que o `convex/auth.ts` do projeto reexporta (`auth`, `signIn`, `signOut`, `store`, `isAuthenticated`). */
export function createAuth(env: Env = process.env) {
  return convexAuth({
    providers: authProviders(env),
    signIn: { maxFailedAttempsPerHour: MAX_FAILED_SIGN_INS_PER_HOUR },
  });
}

export const GATEKEY_REVOKED = "Acesso revogado no GateKey: entre de novo";

/** Falha se o GateKey já avisou o corte deste token (back-channel logout, `gatekeyRevocations`). */
export async function assertNotRevoked(ctx: ReaderCtx, identity: IdentityLike): Promise<void> {
  const revocation = await ctx.db
    .query("gatekeyRevocations")
    .withIndex("by_sub", (q) => q.eq("sub", identity.subject))
    .unique();
  if (isTokenRevoked({ tokenGv: getAccessFromIdentity(identity).gv }, revocation)) throw new Error(GATEKEY_REVOKED);
}

/** Usuário do Rubrica ligado a uma conta do GateKey. */
export async function gatekeyLinkOf(ctx: ReaderCtx, sub: string): Promise<Doc<"gatekeyAccounts"> | null> {
  return ctx.db
    .query("gatekeyAccounts")
    .withIndex("by_sub", (q) => q.eq("sub", sub))
    .unique();
}

interface Session {
  userId: Id<"users">;
  user: Doc<"users">;
  /** Só no modo gatekey: o papel do token (ou o que o conector de IA conferiu no GateKey). */
  role?: Role | null;
}

/**
 * Sessão no modo gatekey. Vale o token do GateKey deste site (não revogado, conta ligada)
 * e o token que o conector de IA emite para o usuário da conexão (`via: "mcp"`), que traz
 * o papel conferido no GateKey na hora (`role`) e só serve para conta ligada.
 */
/** Token do conector: emitido por este Convex (`CONVEX_SITE_URL`), nunca por outro provedor. */
function isOwnConvexIssuer(issuer: string): boolean {
  const own = process.env.CONVEX_SITE_URL?.trim().replace(/\/+$/, "");
  return !!own && issuer.replace(/\/+$/, "") === own;
}

async function gatekeySession(ctx: ReaderCtx): Promise<Session | null> {
  const identity = (await ctx.auth.getUserIdentity()) as IdentityLike | null;
  if (!identity) return null;
  let userId: Id<"users"> | null = null;
  let role: Role | null = null;
  if (isGateKeyIdentity(identity)) {
    await assertNotRevoked(ctx, identity);
    userId = (await gatekeyLinkOf(ctx, identity.subject))?.userId ?? null;
    role = roleFromIdentity(identity);
  } else if (identity.via === "mcp" && isRole(identity.role) && isOwnConvexIssuer(identity.issuer)) {
    userId = ctx.db.normalizeId("users", identity.subject.split("|")[0] ?? "");
    const link = userId && (await ctx.db.query("gatekeyAccounts").withIndex("by_user", (q) => q.eq("userId", userId!)).first());
    if (!link) return null;
    role = identity.role;
  }
  if (!userId) return null;
  const user = await ctx.db.get(userId);
  return user ? { userId, user, role } : null;
}

/** Usuário da sessão nos dois modos, sem lançar: `null` sem login (ou conta do GateKey não ligada). */
export async function currentSession(ctx: ReaderCtx): Promise<Session | null> {
  if (isGateKeyMode()) return gatekeySession(ctx);
  const userId = await getAuthUserId(ctx);
  if (!userId) return null;
  const user = await ctx.db.get(userId);
  if (!user) throw new Error("Usuário não encontrado");
  return { userId, user };
}

export async function requireAuth(ctx: ReaderCtx): Promise<{ userId: Id<"users">; user: Doc<"users"> }> {
  const session = await currentSession(ctx);
  if (!session) throw new Error("Não autenticado");
  return { userId: session.userId, user: session.user };
}

/** Documento do papel (com suspensão e troca de senha pendente). */
export async function getRoleDoc(ctx: ReaderCtx, userId: Id<"users">): Promise<Doc<"userRoles"> | null> {
  return ctx.db
    .query("userRoles")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .unique();
}

/** Papel que vale agora: suspenso conta como sem papel. */
export function activeRole(doc: Doc<"userRoles"> | null): Role | null {
  return doc && doc.suspendedAt === undefined ? doc.role : null;
}

export async function getUserRole(ctx: ReaderCtx, userId: Id<"users">): Promise<Role | null> {
  return activeRole(await getRoleDoc(ctx, userId));
}

export interface Actor {
  userId: Id<"users">;
  user: Doc<"users">;
  role: Role;
}

export const MUST_CHANGE_PASSWORD = "Troque a senha temporária antes de continuar";

/**
 * Exige login e um dos papéis. Aceita a lista de papéis ou o nome de uma permissão
 * de `PERMISSIONS` (`requireRole(ctx, "blog")`). Usuário suspenso não tem papel; quem
 * está com senha temporária só troca a senha (a única função liberada é a da troca).
 */
export async function requireRole(ctx: ReaderCtx, allowed: readonly Role[] | Permission): Promise<Actor> {
  const roles: readonly Role[] = typeof allowed === "string" ? PERMISSIONS[allowed] : allowed;
  if (isGateKeyMode()) {
    // O GateKey cuida de suspensão (não emite token) e de senha: só o papel do token conta.
    const session = await currentSession(ctx);
    if (!session) throw new Error("Não autenticado");
    if (!session.role || !roles.includes(session.role)) throw new Error("Sem permissão para esta ação");
    return { userId: session.userId, user: session.user, role: session.role };
  }
  const { userId, user } = await requireAuth(ctx);
  const doc = await getRoleDoc(ctx, userId);
  const role = activeRole(doc);
  if (!role) throw new Error("Sem permissão para esta ação");
  if (doc?.mustChangePassword) throw new Error(MUST_CHANGE_PASSWORD);
  if (!roles.includes(role)) throw new Error("Sem permissão para esta ação");
  return { userId, user, role };
}

const actorRef = ref<"query", Record<string, never>, { userId: Id<"users"> }>("query", "users", "actor");

/** Usuário logado numa action (sem banco): só o id. O papel vem por uma query interna. */
export async function actionUserId(ctx: ActionCtx): Promise<Id<"users">> {
  // No modo gatekey o `sub` é o id do GateKey: a ligação está no banco, a query resolve.
  if (isGateKeyMode()) return (await ctx.runQuery(actorRef, {})).userId;
  const userId = await getAuthUserId(ctx);
  if (!userId) throw new Error("Não autenticado");
  return userId;
}
