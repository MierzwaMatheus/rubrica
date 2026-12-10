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
import { emailOf, isGateKeyIdentity, isGateKeyMode, nameOf, type IdentityLike } from "./lib/gatekey";
import { logAudit, logUserAction } from "./audit";
import { action, internalAction, internalMutation, internalQuery, mutation, query, ref, type Id, type MutationCtx } from "./server";
import { vRole } from "./validators";
import type { Role } from "./lib/roles";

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
  actor: ref<"query", Record<string, never>, { userId: Id<"users">; email: string | null; role: Role | null; mustChangePassword: boolean }>("query", "users", "actor"),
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

export function usersFunctions() {
  return {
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

    // ── Internas (CLI e actions) ─────────────────────────────────────────

    /** Quem está logado, para as actions (que não leem o banco direto). */
    actor: internalQuery({
      args: {},
      handler: async (ctx) => {
        if (isGateKeyMode()) {
          const session = await currentSession(ctx);
          if (!session) throw new Error("Não autenticado");
          return { userId: session.userId, email: session.user.email ?? null, role: session.role ?? null, mustChangePassword: false };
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
