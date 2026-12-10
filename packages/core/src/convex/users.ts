/**
 * Usuários e papéis (port de `convex/users.ts` da v1, com o papel `comercial`).
 */
import { v } from "convex/values";
import { componentsGeneric } from "convex/server";
import { createAccount, getAuthUserId, modifyAccountCredentials } from "@convex-dev/auth/server";
import {
  actionUserId,
  activeRole,
  assertNotRevoked,
  assertPasswordMode,
  currentSession,
  gatekeyLinkOf,
  getRoleDoc,
  MUST_CHANGE_PASSWORD,
  normalizeEmail,
  requireRole,
} from "./auth";
import { emailOf, gatekeyConfig, isGateKeyIdentity, isGateKeyMode, nameOf, type IdentityLike } from "./lib/gatekey";
import { connectorAccess, gatekeyApi, listAll, roleOfRow, userPath, type ConnectorAccess, type GrantsRow, type InviteResult, type InviteRow } from "./lib/gatekeyApi";
import { logAudit, logUserAction } from "./audit";
import { action, internalAction, internalMutation, internalQuery, mutation, query, ref, type Id, type MutationCtx } from "./server";
import { vRole } from "./validators";
import { can, type Role } from "./lib/roles";
import type { ActionCtx } from "./server";

/** Regras de senha do painel (troca de senha e `npx create-rubrica senha`). */
export function assertStrongPassword(password: string): void {
  if (password.length < 12) throw new Error("A senha deve ter no mínimo 12 caracteres");
  if (!/[A-Z]/.test(password)) throw new Error("A senha deve conter ao menos uma letra maiúscula");
  if (!/[a-z]/.test(password)) throw new Error("A senha deve conter ao menos uma letra minúscula");
  if (!/[0-9]/.test(password)) throw new Error("A senha deve conter ao menos um número");
}

/** Senha temporária de 16 caracteres sem os ambíguos (0/O, 1/l/I), com as quatro classes. */
export function temporaryPassword(): string {
  const sets = ["ABCDEFGHJKLMNPQRSTUVWXYZ", "abcdefghjkmnpqrstuvwxyz", "23456789", "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789"];
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b, i) => {
    const set = sets[Math.min(i, 3)]!;
    return set[b % set.length]!;
  }).join("");
}

/** Papel que alguém pode receber pelo painel: root só existe pelo setup. */
const vAssignableRole = v.union(
  v.literal("admin"),
  v.literal("content-editor"),
  v.literal("blog-editor"),
  v.literal("proposal-editor"),
  v.literal("comercial"),
);

const roleDoc = getRoleDoc;

/** Roots que valem (suspenso não conta). */
async function countRoots(ctx: MutationCtx): Promise<number> {
  const roots = await ctx.db.query("userRoles").withIndex("by_role", (q) => q.eq("role", "root")).collect();
  return roots.filter((r) => r.suspendedAt === undefined).length;
}

/**
 * Desconecta os apps de IA do usuário (conector online, componente `mcp`). Projeto sem
 * o componente (antes do update que o instala): nada a fazer.
 */
async function revokeConnectorGrants(ctx: MutationCtx, userId: Id<"users">): Promise<number> {
  type Ref = Parameters<MutationCtx["runMutation"]>[0];
  const grants = (componentsGeneric() as unknown as { mcp?: { grants?: { list: Ref; revoke: Ref } } }).mcp?.grants;
  if (!grants) return 0;
  let list: { _id: string }[];
  try {
    list = (await ctx.runQuery(grants.list as never, { userId } as never)) as { _id: string }[];
  } catch {
    return 0;
  }
  for (const grant of list) await ctx.runMutation(grants.revoke as never, { userId, grantId: grant._id } as never);
  return list.length;
}

/** Derruba todas as sessões do usuário (quem estava logado sai na próxima chamada) e os apps de IA conectados. */
async function revokeSessions(ctx: MutationCtx, userId: Id<"users">): Promise<number> {
  await revokeConnectorGrants(ctx, userId);
  const sessions = await ctx.db
    .query("authSessions")
    .withIndex("userId", (q) => q.eq("userId", userId))
    .collect();
  for (const session of sessions) {
    const tokens = await ctx.db
      .query("authRefreshTokens")
      .withIndex("sessionId", (q) => q.eq("sessionId", session._id))
      .collect();
    for (const token of tokens) await ctx.db.delete(token._id);
    await ctx.db.delete(session._id);
  }
  return sessions.length;
}

/** Destrava o login de quem errou a senha demais (o Convex Auth bloqueia por conta). */
async function clearSignInLock(ctx: MutationCtx, accountId: string): Promise<void> {
  const limits = await ctx.db
    .query("authRateLimits")
    .withIndex("identifier", (q) => q.eq("identifier", accountId))
    .collect();
  for (const limit of limits) await ctx.db.delete(limit._id);
}

async function upsertRole(
  ctx: MutationCtx,
  userId: Id<"users">,
  role: Role,
  extra: { createdBy?: Id<"users">; mustChangePassword?: boolean } = {},
): Promise<void> {
  const existing = await roleDoc(ctx, userId);
  if (existing) await ctx.db.patch(existing._id, { role });
  else await ctx.db.insert("userRoles", { userId, role, createdAt: Date.now(), ...extra });
}

/** Usuário pelo e-mail sem diferenciar maiúsculas (os da v1 podem ter vindo sem normalizar). */
async function findUserByEmail(ctx: MutationCtx, email: string): Promise<Id<"users"> | null> {
  const exact = await ctx.db
    .query("users")
    .withIndex("email", (q) => q.eq("email", email))
    .first();
  if (exact) return exact._id;
  for await (const user of ctx.db.query("users")) {
    if (user.email?.trim().toLowerCase() === email) return user._id;
  }
  return null;
}

/** Nome e e-mail do perfil do GateKey no usuário do Rubrica. */
async function syncProfile(ctx: MutationCtx, userId: Id<"users">, email: string | null, name: string | undefined): Promise<void> {
  const user = await ctx.db.get(userId);
  if (!user) return;
  const patch: { email?: string; name?: string } = {};
  if (email && email !== user.email) patch.email = email;
  if (name && name !== user.name) patch.name = name;
  if (Object.keys(patch).length > 0) await ctx.db.patch(userId, patch);
}

const refs = {
  actor: ref<"query", Record<string, never>, { userId: Id<"users">; email: string | null; role: Role | null; mustChangePassword: boolean; gatekeySub?: string | null }>(
    "query",
    "users",
    "actor",
  ),
  gatekeySubOf: ref<"query", { userId: string }, string | null>("query", "users", "gatekeySubOf"),
  gatekeyLinks: ref<"query", { subs: string[] }, { sub: string; userId: Id<"users">; name: string | null }[]>("query", "users", "gatekeyLinks"),
  passwordAccountOf: ref<"query", { userId: Id<"users"> }, { accountId: string; email: string } | null>("query", "users", "passwordAccountOf"),
  afterAdminReset: ref<"mutation", { userId: Id<"users">; accountId: string; actorId: Id<"users">; email: string }, null>("mutation", "users", "afterAdminReset"),
  assignRoleInternal: ref<"mutation", { userId: Id<"users">; role: Role; createdBy?: Id<"users">; mustChangePassword?: boolean }, null>(
    "mutation",
    "users",
    "assignRoleInternal",
  ),
  isSetupRequired: ref<"query", Record<string, never>, boolean>("query", "users", "isSetupRequired"),
  findPasswordAccount: ref<"query", { email: string }, { accountId: string; userId: Id<"users"> } | null>("query", "users", "findPasswordAccount"),
  afterPasswordReset: ref<"mutation", { accountId: string; userId: Id<"users"> }, null>("mutation", "users", "afterPasswordReset"),
  clearMustChangePassword: ref<"mutation", { userId: Id<"users"> }, null>("mutation", "users", "clearMustChangePassword"),
  hitRateLimit: ref<"mutation", { type: string; identifier: string }, null>("mutation", "audit", "hitRateLimit"),
  logFromAction: ref<"mutation", Record<string, unknown>, null>("mutation", "audit", "logFromAction"),
};

/** Recusa das funções de gestão do modo senha quando os usuários vivem no GateKey. */
export const GATEKEY_MANAGED = "Neste site os usuários são geridos pelo GateKey: use a gestão do GateKey no painel";

function assertNotGateKeyManaged(): void {
  if (isGateKeyMode()) throw new Error(GATEKEY_MANAGED);
}

/** Root logado numa action do modo gatekey (gestão de usuários). */
async function gatekeyRoot(ctx: ActionCtx): Promise<{ userId: Id<"users">; sub: string | null }> {
  if (!isGateKeyMode()) throw new Error("O login pelo GateKey não está ligado neste site");
  const actor = await ctx.runQuery(refs.actor, {});
  if (!can(actor.role, "users")) throw new Error("Sem permissão para esta ação");
  return { userId: actor.userId, sub: actor.gatekeySub ?? null };
}

/** Alvo da auditoria: o usuário do Rubrica, ou `gatekey:<id>` para quem nunca entrou. */
async function auditTarget(ctx: ActionCtx, gatekeyUserId: string): Promise<string> {
  const [link] = await ctx.runQuery(refs.gatekeyLinks, { subs: [gatekeyUserId] });
  return link ? link.userId : `gatekey:${gatekeyUserId}`;
}

async function logGateKey(ctx: ActionCtx, actorId: Id<"users">, eventType: string, gatekeyUserId: string | null, metadata: Record<string, unknown>) {
  await ctx.runMutation(refs.logFromAction, {
    eventType,
    actorId,
    targetType: gatekeyUserId ? "user" : "invite",
    ...(gatekeyUserId ? { targetId: await auditTarget(ctx, gatekeyUserId) } : {}),
    metadata: { ...metadata, ...(gatekeyUserId ? { gatekeyUserId } : {}) },
    success: true,
  });
}

function assertNotSelf(sub: string | null, gatekeyUserId: string, message: string): void {
  if (sub && sub === gatekeyUserId) throw new Error(message);
}

export function usersFunctions() {
  return {
    /**
     * Como entrar neste site (pública: o painel e o `rubrica mcp login` leem antes do
     * login). No modo gatekey, só o que o navegador já vê: issuer, app e a página da conta.
     */
    authConfig: query({
      args: {},
      handler: async (): Promise<{ mode: "password" } | { mode: "gatekey"; issuer: string; clientId: string; accountUrl: string }> => {
        if (!isGateKeyMode()) return { mode: "password" };
        const { issuer, clientId } = gatekeyConfig();
        const accountUrl = process.env.GATEKEY_ACCOUNT_URL?.trim() || `${new URL(issuer).origin}/conta`;
        return { mode: "gatekey", issuer, clientId, accountUrl };
      },
    }),

    /** Sem nenhum root ainda: o painel mostra a tela de primeiro acesso (rodar o `setup`). */
    isSetupRequired: query({
      args: {},
      handler: async (ctx) => {
        // No modo gatekey o root é quem tem o perfil root no GateKey: não há setup.
        if (isGateKeyMode()) return false;
        const root = await ctx.db.query("userRoles").withIndex("by_role", (q) => q.eq("role", "root")).first();
        return root === null;
      },
    }),

    /**
     * Usuário logado, com papel e o modo de login (`authMode`, para o painel escolher o
     * fluxo). `null` se não logado; no modo gatekey, também antes do `ensureGateKeyAccount`.
     */
    me: query({
      args: {},
      handler: async (ctx) => {
        if (isGateKeyMode()) {
          const session = await currentSession(ctx);
          if (!session) return null;
          return {
            userId: session.userId,
            email: session.user.email ?? null,
            name: session.user.name ?? null,
            role: session.role ?? null,
            suspended: false,
            mustChangePassword: false,
            authMode: "gatekey" as const,
          };
        }
        const userId = await getAuthUserId(ctx);
        if (!userId) return null;
        const user = await ctx.db.get(userId);
        if (!user) return null;
        const doc = await getRoleDoc(ctx, userId);
        return {
          userId,
          email: user.email ?? null,
          name: user.name ?? null,
          role: activeRole(doc),
          suspended: doc?.suspendedAt !== undefined,
          mustChangePassword: doc?.mustChangePassword ?? false,
          authMode: "password" as const,
        };
      },
    }),

    /**
     * Modo gatekey: chamada pelo painel logo depois do login. Liga a conta do GateKey
     * (`sub`) ao usuário do Rubrica: o já ligado; senão o de mesmo e-mail verificado (sem
     * diferenciar maiúsculas), para quem veio do login por senha manter registros e
     * histórico; senão um usuário novo. Atualiza nome e e-mail. Idempotente.
     */
    ensureGateKeyAccount: mutation({
      args: {},
      handler: async (ctx): Promise<Id<"users">> => {
        if (!isGateKeyMode()) throw new Error("O login pelo GateKey não está ligado neste site");
        const identity = (await ctx.auth.getUserIdentity()) as IdentityLike | null;
        if (!identity || !isGateKeyIdentity(identity)) throw new Error("Não autenticado");
        await assertNotRevoked(ctx, identity);
        const email = emailOf(identity);
        const name = nameOf(identity);
        const link = await gatekeyLinkOf(ctx, identity.subject);
        if (link) {
          await syncProfile(ctx, link.userId, email, name);
          return link.userId;
        }
        if (!email) throw new Error("O GateKey não enviou o e-mail verificado da conta");
        const existing = await findUserByEmail(ctx, email);
        if (existing) {
          const other = await ctx.db
            .query("gatekeyAccounts")
            .withIndex("by_user", (q) => q.eq("userId", existing))
            .first();
          if (other) throw new Error("Este e-mail já está ligado a outra conta do GateKey");
        }
        const userId = existing ?? (await ctx.db.insert("users", { email, ...(name ? { name } : {}) }));
        await ctx.db.insert("gatekeyAccounts", { sub: identity.subject, userId, linkedAt: Date.now() });
        await syncProfile(ctx, userId, email, name);
        await logAudit(ctx, {
          eventType: existing ? "user.gatekey_linked" : "user.gatekey_created",
          actorType: "user",
          actorId: userId,
          targetType: "user",
          targetId: userId,
          metadata: { email },
          success: true,
        });
        return userId;
      },
    }),

    list: query({
      args: {},
      handler: async (ctx) => {
        assertNotGateKeyManaged();
        await requireRole(ctx, "users");
        const users = await ctx.db.query("users").take(200);
        return Promise.all(
          users.map(async (user) => {
            const doc = await getRoleDoc(ctx, user._id);
            return {
              userId: user._id,
              email: user.email ?? null,
              name: user.name ?? null,
              createdAt: user._creationTime,
              /** Papel guardado (também o do suspenso, que volta ao reativar). */
              role: doc?.role ?? null,
              suspended: doc?.suspendedAt !== undefined,
              mustChangePassword: doc?.mustChangePassword ?? false,
            };
          }),
        );
      },
    }),

    /** Cria um usuário com senha temporária (troca obrigatória no primeiro acesso). Só root. */
    create: action({
      args: { name: v.string(), email: v.string(), role: vAssignableRole },
      handler: async (ctx, args): Promise<{ userId: Id<"users">; tempPassword: string }> => {
        assertNotGateKeyManaged();
        await actionUserId(ctx);
        const actor = await ctx.runQuery(refs.actor, {});
        if (actor.role !== "root") throw new Error("Sem permissão para esta ação");
        if (actor.mustChangePassword) throw new Error(MUST_CHANGE_PASSWORD);
        await ctx.runMutation(refs.hitRateLimit, { type: "user_create", identifier: actor.userId });
        const email = normalizeEmail(args.email);
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("E-mail inválido");
        const existing = await ctx.runQuery(refs.findPasswordAccount, { email });
        if (existing) throw new Error("Já existe um usuário com esse e-mail");
        const tempPassword = temporaryPassword();
        const { user } = await createAccount(ctx, {
          provider: "password",
          account: { id: email, secret: tempPassword },
          profile: { email, name: args.name.trim() },
        });
        const userId = user._id as Id<"users">;
        await ctx.runMutation(refs.assignRoleInternal, { userId, role: args.role, createdBy: actor.userId, mustChangePassword: true });
        await ctx.runMutation(refs.logFromAction, {
          eventType: "user.created",
          actorId: actor.userId,
          targetType: "user",
          targetId: userId,
          metadata: { role: args.role, email, name: args.name },
          success: true,
        });
        return { userId, tempPassword };
      },
    }),

    /** Troca o papel de alguém. Só root; ninguém muda o próprio papel. */
    setRole: mutation({
      args: { userId: v.id("users"), role: vRole },
      handler: async (ctx, args) => {
        assertNotGateKeyManaged();
        const { userId: actorId } = await requireRole(ctx, "users");
        if (args.userId === actorId) throw new Error("Você não pode mudar o próprio papel");
        if (!(await ctx.db.get(args.userId))) throw new Error("Usuário não encontrado");
        const current = await roleDoc(ctx, args.userId);
        if (current?.role === "root" && current.suspendedAt === undefined && args.role !== "root" && (await countRoots(ctx)) <= 1) {
          throw new Error("O site precisa de pelo menos um root");
        }
        await upsertRole(ctx, args.userId, args.role, { createdBy: actorId });
        await logUserAction(ctx, actorId, "user.role_assigned", { type: "user", id: args.userId }, { role: args.role, previous: current?.role });
      },
    }),

    /** Tira o acesso: apaga papel, sessões, contas de login e o usuário. Só root. */
    remove: mutation({
      args: { userId: v.id("users") },
      handler: async (ctx, args) => {
        assertNotGateKeyManaged();
        const { userId: actorId } = await requireRole(ctx, "users");
        if (args.userId === actorId) throw new Error("Você não pode remover a si mesmo");
        const user = await ctx.db.get(args.userId);
        if (!user) throw new Error("Usuário não encontrado");
        const role = await roleDoc(ctx, args.userId);
        if (role?.role === "root" && role.suspendedAt === undefined && (await countRoots(ctx)) <= 1) throw new Error("O site precisa de pelo menos um root");
        if (role) await ctx.db.delete(role._id);
        await revokeSessions(ctx, args.userId);
        const accounts = await ctx.db
          .query("authAccounts")
          .withIndex("userIdAndProvider", (q) => q.eq("userId", args.userId))
          .collect();
        for (const account of accounts) await ctx.db.delete(account._id);
        await ctx.db.delete(args.userId);
        await logUserAction(ctx, actorId, "user.removed", { type: "user", id: args.userId }, { role: role?.role, email: user.email, name: user.name });
      },
    }),

    /**
     * Suspende: o papel fica guardado mas não vale, e as sessões caem. O histórico e os
     * registros da pessoa ficam. Só root; ninguém suspende a si mesmo nem o último root.
     */
    suspend: mutation({
      args: { userId: v.id("users") },
      handler: async (ctx, args) => {
        assertNotGateKeyManaged();
        const { userId: actorId } = await requireRole(ctx, "users");
        if (args.userId === actorId) throw new Error("Você não pode suspender a si mesmo");
        const user = await ctx.db.get(args.userId);
        if (!user) throw new Error("Usuário não encontrado");
        const doc = await roleDoc(ctx, args.userId);
        if (!doc) throw new Error("Este usuário não tem papel: não há o que suspender");
        if (doc.suspendedAt !== undefined) return;
        if (doc.role === "root" && (await countRoots(ctx)) <= 1) throw new Error("O site precisa de pelo menos um root");
        await ctx.db.patch(doc._id, { suspendedAt: Date.now(), suspendedBy: actorId });
        const sessions = await revokeSessions(ctx, args.userId);
        await logUserAction(ctx, actorId, "user.suspended", { type: "user", id: args.userId }, { role: doc.role, email: user.email, sessions });
      },
    }),

    /** Reativa um suspenso com o papel que ele tinha. Só root. */
    reactivate: mutation({
      args: { userId: v.id("users") },
      handler: async (ctx, args) => {
        assertNotGateKeyManaged();
        const { userId: actorId } = await requireRole(ctx, "users");
        const doc = await roleDoc(ctx, args.userId);
        if (!doc) throw new Error("Usuário não encontrado");
        if (doc.suspendedAt === undefined) return;
        await ctx.db.patch(doc._id, { suspendedAt: undefined, suspendedBy: undefined });
        const user = await ctx.db.get(args.userId);
        await logUserAction(ctx, actorId, "user.reactivated", { type: "user", id: args.userId }, { role: doc.role, email: user?.email });
      },
    }),

    /**
     * Reinicia a senha de outra pessoa, sem e-mail: gera uma senha temporária (mostrada
     * uma vez, para o root repassar), obriga a troca no próximo acesso, derruba as
     * sessões abertas e destrava o login. Só root; a própria senha se troca em "Minha conta".
     */
    resetPassword: action({
      args: { userId: v.id("users") },
      handler: async (ctx, args): Promise<{ tempPassword: string; email: string }> => {
        assertPasswordMode();
        await actionUserId(ctx);
        const actor = await ctx.runQuery(refs.actor, {});
        if (actor.role !== "root") throw new Error("Sem permissão para esta ação");
        if (actor.mustChangePassword) throw new Error(MUST_CHANGE_PASSWORD);
        if (args.userId === actor.userId) throw new Error("Para trocar a sua senha, use Minha conta");
        await ctx.runMutation(refs.hitRateLimit, { type: "password_reset_admin", identifier: actor.userId });
        const account = await ctx.runQuery(refs.passwordAccountOf, { userId: args.userId });
        if (!account) throw new Error("Este usuário não entra com senha");
        const tempPassword = temporaryPassword();
        await modifyAccountCredentials(ctx, { provider: "password", account: { id: account.email, secret: tempPassword } });
        await ctx.runMutation(refs.afterAdminReset, { userId: args.userId, accountId: account.accountId, actorId: actor.userId, email: account.email });
        return { tempPassword, email: account.email };
      },
    }),

    /** Troca a própria senha (e libera a troca obrigatória do primeiro acesso). */
    changePassword: action({
      args: { newPassword: v.string() },
      handler: async (ctx, args) => {
        assertPasswordMode();
        await actionUserId(ctx);
        const actor = await ctx.runQuery(refs.actor, {});
        if (!actor.email) throw new Error("Usuário sem e-mail");
        await ctx.runMutation(refs.hitRateLimit, { type: "password_change", identifier: actor.userId });
        assertStrongPassword(args.newPassword);
        await modifyAccountCredentials(ctx, { provider: "password", account: { id: actor.email, secret: args.newPassword } });
        await ctx.runMutation(refs.clearMustChangePassword, { userId: actor.userId });
        await ctx.runMutation(refs.logFromAction, { eventType: "auth.password_changed", actorId: actor.userId, targetType: "user", targetId: actor.userId, success: true });
      },
    }),

    // ── Modo gatekey: gestão pela Management API do GateKey (só root) ────
    // O papel de cada pessoa é o perfil dela no app do GateKey; o alvo é o id do GateKey
    // (`gatekeyUserId`), porque quem nunca entrou ainda não tem usuário no Rubrica.

    /** Quem tem acesso ao site no GateKey, com o usuário do Rubrica quando já entrou. */
    gatekeyList: action({
      args: {},
      handler: async (
        ctx,
      ): Promise<{ gatekeyUserId: string; userId: Id<"users"> | null; email: string | null; name: string | null; role: Role | null; suspended: boolean }[]> => {
        await gatekeyRoot(ctx);
        const rows = await listAll<GrantsRow>("/grants");
        const links = new Map((await ctx.runQuery(refs.gatekeyLinks, { subs: rows.map((r) => r.userId) })).map((l) => [l.sub, l]));
        return rows.map((row) => {
          const link = links.get(row.userId);
          return {
            gatekeyUserId: row.userId,
            userId: link?.userId ?? null,
            email: row.email ?? null,
            name: link?.name ?? null,
            role: roleOfRow(row),
            suspended: !!row.suspended,
          };
        });
      },
    }),

    /** Convida pelo GateKey. Quem já tem conta lá ganha o acesso na hora (`granted`). */
    gatekeyInvite: action({
      args: { email: v.string(), role: vAssignableRole, name: v.optional(v.string()) },
      handler: async (
        ctx,
        args,
      ): Promise<
        | { status: "granted"; gatekeyUserId: string }
        | { status: "pending"; inviteId: string; email: string; role: Role; expiresAt: number; emailSent: boolean }
      > => {
        const actor = await gatekeyRoot(ctx);
        await ctx.runMutation(refs.hitRateLimit, { type: "user_create", identifier: actor.userId });
        const email = normalizeEmail(args.email);
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("E-mail inválido");
        const name = args.name?.trim();
        const { data } = await gatekeyApi<{ data: InviteResult }>("POST", "/invites", { email, profile: args.role, ...(name ? { name } : {}) });
        await logGateKey(ctx, actor.userId, "user.invited", data.status === "granted" ? data.userId : null, { email, role: args.role, status: data.status });
        if (data.status === "granted") return { status: "granted", gatekeyUserId: data.userId };
        return { status: "pending", inviteId: data.id, email: data.email, role: args.role, expiresAt: data.expiresAt, emailSent: data.emailSent ?? true };
      },
    }),

    /** Convites pendentes do site no GateKey. */
    listInvites: action({
      args: {},
      handler: async (ctx): Promise<{ id: string; email: string; role: string; expiresAt: number }[]> => {
        await gatekeyRoot(ctx);
        return (await listAll<InviteRow>("/invites")).map((i) => ({ id: i.id, email: i.email, role: i.profile, expiresAt: i.expiresAt }));
      },
    }),

    revokeInvite: action({
      args: { inviteId: v.string() },
      handler: async (ctx, { inviteId }): Promise<null> => {
        const actor = await gatekeyRoot(ctx);
        await gatekeyApi("DELETE", `/invites/${encodeURIComponent(inviteId)}`);
        await logGateKey(ctx, actor.userId, "user.invite_revoked", null, { inviteId });
        return null;
      },
    }),

    /** Troca o papel (o grant da pessoa no app). Ninguém muda o próprio. */
    gatekeySetRole: action({
      args: { gatekeyUserId: v.string(), role: vRole },
      handler: async (ctx, args): Promise<null> => {
        const actor = await gatekeyRoot(ctx);
        assertNotSelf(actor.sub, args.gatekeyUserId, "Você não pode mudar o próprio papel");
        await gatekeyApi("PUT", `/grants/users/${userPath(args.gatekeyUserId)}`, { grants: [{ profile: args.role }] });
        await logGateKey(ctx, actor.userId, "user.role_assigned", args.gatekeyUserId, { role: args.role });
        return null;
      },
    }),

    /** Suspende no GateKey (o corte imediato dos tokens vem pelo back-channel logout). */
    gatekeySuspend: action({
      args: { gatekeyUserId: v.string(), reason: v.optional(v.string()) },
      handler: async (ctx, args): Promise<null> => {
        const actor = await gatekeyRoot(ctx);
        assertNotSelf(actor.sub, args.gatekeyUserId, "Você não pode suspender a si mesmo");
        await gatekeyApi("POST", `/users/${userPath(args.gatekeyUserId)}/suspend`, args.reason ? { reason: args.reason } : {});
        await logGateKey(ctx, actor.userId, "user.suspended", args.gatekeyUserId, {});
        return null;
      },
    }),

    gatekeyReactivate: action({
      args: { gatekeyUserId: v.string() },
      handler: async (ctx, args): Promise<null> => {
        const actor = await gatekeyRoot(ctx);
        await gatekeyApi("POST", `/users/${userPath(args.gatekeyUserId)}/reactivate`, {});
        await logGateKey(ctx, actor.userId, "user.reactivated", args.gatekeyUserId, {});
        return null;
      },
    }),

    /** Tira o acesso ao site no GateKey. O usuário do Rubrica fica, com registros e histórico. */
    gatekeyRemove: action({
      args: { gatekeyUserId: v.string() },
      handler: async (ctx, args): Promise<null> => {
        const actor = await gatekeyRoot(ctx);
        assertNotSelf(actor.sub, args.gatekeyUserId, "Você não pode remover a si mesmo");
        await gatekeyApi("PUT", `/grants/users/${userPath(args.gatekeyUserId)}`, { grants: [] });
        await logGateKey(ctx, actor.userId, "user.removed", args.gatekeyUserId, {});
        return null;
      },
    }),

    // ── Internas (CLI e actions) ─────────────────────────────────────────

    /** Quem está logado, para as actions (que não leem o banco direto). */
    actor: internalQuery({
      args: {},
      handler: async (ctx) => {
        if (isGateKeyMode()) {
          const session = await currentSession(ctx);
          if (!session) throw new Error("Não autenticado");
          const link = await ctx.db
            .query("gatekeyAccounts")
            .withIndex("by_user", (q) => q.eq("userId", session.userId))
            .first();
          return { userId: session.userId, email: session.user.email ?? null, role: session.role ?? null, mustChangePassword: false, gatekeySub: link?.sub ?? null };
        }
        const userId = await getAuthUserId(ctx);
        if (!userId) throw new Error("Não autenticado");
        const user = await ctx.db.get(userId);
        if (!user) throw new Error("Usuário não encontrado");
        const doc = await getRoleDoc(ctx, userId);
        return { userId, email: user.email ?? null, role: activeRole(doc), mustChangePassword: doc?.mustChangePassword ?? false };
      },
    }),

    assignRoleInternal: internalMutation({
      args: { userId: v.id("users"), role: vRole, createdBy: v.optional(v.id("users")), mustChangePassword: v.optional(v.boolean()) },
      handler: async (ctx, args) => {
        await upsertRole(ctx, args.userId, args.role, { createdBy: args.createdBy, mustChangePassword: args.mustChangePassword });
        return null;
      },
    }),

    clearMustChangePassword: internalMutation({
      args: { userId: v.id("users") },
      handler: async (ctx, args) => {
        const doc = await roleDoc(ctx, args.userId);
        if (doc) await ctx.db.patch(doc._id, { mustChangePassword: false });
        return null;
      },
    }),

    /** Primeiro root, criado pelo `setup` do CLI. Falha se já existir um. */
    setupRoot: internalAction({
      args: { email: v.string(), password: v.string(), name: v.optional(v.string()) },
      handler: async (ctx, args): Promise<{ userId: Id<"users"> }> => {
        assertPasswordMode();
        if (!(await ctx.runQuery(refs.isSetupRequired, {}))) throw new Error("Já existe um usuário root");
        assertStrongPassword(args.password);
        const email = normalizeEmail(args.email);
        const { user } = await createAccount(ctx, {
          provider: "password",
          account: { id: email, secret: args.password },
          profile: { email, ...(args.name ? { name: args.name } : {}) },
        });
        const userId = user._id as Id<"users">;
        await ctx.runMutation(refs.assignRoleInternal, { userId, role: "root" });
        await ctx.runMutation(refs.logFromAction, { eventType: "user.root_created", targetType: "user", targetId: userId, metadata: { via: "setup" }, success: true });
        return { userId };
      },
    }),

    /** Back-channel logout do GateKey (`POST /gatekey/logout`): guarda o maior `gv` avisado. */
    recordGateKeyRevocation: internalMutation({
      args: { sub: v.string(), gv: v.number() },
      handler: async (ctx, { sub, gv }) => {
        const row = await ctx.db
          .query("gatekeyRevocations")
          .withIndex("by_sub", (q) => q.eq("sub", sub))
          .unique();
        if (!row) await ctx.db.insert("gatekeyRevocations", { sub, gv, revokedAt: Date.now() });
        else if (gv > row.gv) await ctx.db.patch(row._id, { gv, revokedAt: Date.now() });
        // gv menor ou igual: aviso repetido ou fora de ordem, nada muda.
        return null;
      },
    }),

    /** Usuários do Rubrica ligados a contas do GateKey. */
    gatekeyLinks: internalQuery({
      args: { subs: v.array(v.string()) },
      handler: async (ctx, { subs }) => {
        const out: { sub: string; userId: Id<"users">; name: string | null }[] = [];
        for (const sub of new Set(subs)) {
          const link = await gatekeyLinkOf(ctx, sub);
          if (!link) continue;
          const user = await ctx.db.get(link.userId);
          out.push({ sub, userId: link.userId, name: user?.name ?? null });
        }
        return out;
      },
    }),

    /** Conta do GateKey ligada a um usuário do Rubrica, ou null. */
    gatekeySubOf: internalQuery({
      args: { userId: v.string() },
      handler: async (ctx, args) => {
        const userId = ctx.db.normalizeId("users", args.userId);
        if (!userId) return null;
        const link = await ctx.db
          .query("gatekeyAccounts")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .first();
        return link?.sub ?? null;
      },
    }),

    /**
     * Conector de IA (`@rubrica/mcp`): o token da conexão é do próprio Convex, sem o perfil
     * do GateKey. A cada chamada o conector confere aqui o papel atual da pessoa no GateKey
     * (cache de 30 s). `null` no modo senha (vale o papel guardado, como sempre).
     */
    connectorRole: internalAction({
      args: { userId: v.string() },
      handler: async (ctx, { userId }): Promise<ConnectorAccess | null> => {
        if (!isGateKeyMode()) return null;
        const sub = await ctx.runQuery(refs.gatekeySubOf, { userId });
        if (!sub) return { denied: "Entre no painel pelo GateKey e conecte a IA de novo" };
        return connectorAccess(sub);
      },
    }),

    findPasswordAccount: internalQuery({
      args: { email: v.string() },
      handler: async (ctx, { email }) => {
        const account = await ctx.db
          .query("authAccounts")
          .withIndex("providerAndAccountId", (q) => q.eq("provider", "password").eq("providerAccountId", normalizeEmail(email)))
          .unique();
        return account ? { accountId: account._id as string, userId: account.userId } : null;
      },
    }),

    afterPasswordReset: internalMutation({
      args: { accountId: v.string(), userId: v.id("users") },
      handler: async (ctx, { accountId, userId }) => {
        // Quem errou a senha demais fica bloqueado mesmo com a senha certa: destrava.
        await clearSignInLock(ctx, accountId);
        const doc = await roleDoc(ctx, userId);
        if (doc) await ctx.db.patch(doc._id, { mustChangePassword: false });
        await logAudit(ctx, { eventType: "auth.password_reset", actorType: "system", targetType: "user", targetId: userId, metadata: { via: "cli" }, success: true });
        return null;
      },
    }),

    passwordAccountOf: internalQuery({
      args: { userId: v.id("users") },
      handler: async (ctx, { userId }) => {
        const account = await ctx.db
          .query("authAccounts")
          .withIndex("userIdAndProvider", (q) => q.eq("userId", userId).eq("provider", "password"))
          .unique();
        return account ? { accountId: account._id as string, email: account.providerAccountId } : null;
      },
    }),

    afterAdminReset: internalMutation({
      args: { userId: v.id("users"), accountId: v.string(), actorId: v.id("users"), email: v.string() },
      handler: async (ctx, { userId, accountId, actorId, email }) => {
        await clearSignInLock(ctx, accountId);
        const doc = await roleDoc(ctx, userId);
        if (doc) await ctx.db.patch(doc._id, { mustChangePassword: true });
        const sessions = await revokeSessions(ctx, userId);
        await logUserAction(ctx, actorId, "auth.password_reset", { type: "user", id: userId }, { via: "painel", email, sessions });
        return null;
      },
    }),

    /** Troca de senha pelo terminal (`npx create-rubrica senha`): só quem tem acesso ao Convex. */
    resetPasswordInternal: internalAction({
      args: { email: v.string(), password: v.string() },
      handler: async (ctx, args): Promise<{ email: string }> => {
        assertPasswordMode();
        const email = normalizeEmail(args.email);
        assertStrongPassword(args.password);
        const account = await ctx.runQuery(refs.findPasswordAccount, { email });
        if (!account) throw new Error(`Nenhum usuário com o e-mail ${email}`);
        await modifyAccountCredentials(ctx, { provider: "password", account: { id: email, secret: args.password } });
        await ctx.runMutation(refs.afterPasswordReset, account);
        return { email };
      },
    }),
  };
}
