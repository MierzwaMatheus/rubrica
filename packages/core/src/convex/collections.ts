/**
 * CRUD das coleções (posts, projetos, serviços, depoimentos, FAQ, currículo, dia a
 * dia, planos, equipe), com permissão por papel, plugin, lixeira e auditoria.
 *
 * Cada coleção recebe as mesmas funções: `list`, `get`, `create`, `update`,
 * `publish`, `unpublish`, `reorder`, `remove` (lixeira), `restore` e
 * `removePermanently` (as duas últimas só root). Posts e projetos têm slug estável.
 */
import { v, type GenericId, type GenericValidator, type PropertyValidators } from "convex/values";
import type { BlockInstance, CaseBrand, CollectionName } from "../content/types";
import { validateBrand } from "../theme/brand";
import type { Localized } from "../i18n";
import { requireRole } from "./auth";
import { logAudit, logUserAction } from "./audit";
import { cleanFields, optionalKeys } from "./lib/clean";
import { sanitizeLocalizedHtml } from "./lib/sanitize";
import { anyText, filledLocales } from "./lib/text";
import { assertValidSlug, uniqueSlug } from "./lib/slug";
import type { Permission } from "./lib/roles";
import { catalogFor } from "./pages";
import { insertionIndex, preparePageBlocks } from "./lib/blocks";
import { sectionsToBlocks } from "../content/legacy";
import { getSettingsDoc, pluginForCollection, requirePlugin } from "./plugins";
import type { RubricaRuntime } from "./runtime";
import { internalMutation, mutation, query, ref, type Doc, type Id, type MutationCtx } from "./server";
import { COLLECTION_TABLES, type CollectionTable } from "./schema";
import {
  faqFields,
  planFields,
  postFields,
  projectFields,
  resumeItemFields,
  routineFields,
  serviceFields,
  teamMemberFields,
  testimonialFields,
  vBlock,
} from "./validators";

type Data = Record<string, unknown>;

export interface CollectionSpec<F extends PropertyValidators, E extends PropertyValidators> {
  name: CollectionName;
  fields: F;
  /** Argumentos a mais na criação (o `slug` opcional de posts e projetos). */
  extra: E;
  permission: Permission;
  /** Tem slug estável (posts, projetos). */
  slug?: boolean;
  /** Publicado ao criar, se o painel não disser. Posts e projetos nascem como rascunho. */
  defaultPublished: boolean;
  /** Textos que precisam de pelo menos um idioma preenchido. */
  requiredText: string[];
  /** Rótulo para a auditoria e para o slug. */
  label: (doc: Data) => Localized<string> | string | undefined;
  /** Sanitiza o HTML dos campos ricos. */
  sanitize?: (data: Data) => Data;
  /**
   * Passo assíncrono depois do `sanitize`, com acesso ao banco (projetos: confere os
   * blocos do case contra o catálogo do site). Roda na criação e na edição.
   */
  prepareAsync?: (ctx: MutationCtx, data: Data) => Promise<Data>;
  /** Campos a mais ao publicar (posts: data da primeira publicação). */
  onPublish?: (doc: Data, now: number) => Data;
  /**
   * Aceita publicação agendada (`schedule`, `unschedule` e a interna `runScheduled`).
   * A tabela precisa dos `scheduleFields` do schema.
   */
  schedulable?: boolean;
}

/** Antecedência mínima e máxima de um agendamento. */
export const SCHEDULE_MIN_AHEAD_MS = 60_000;
export const SCHEDULE_MAX_AHEAD_MS = 366 * 24 * 60 * 60_000;

type ScheduleArgs = { id: Id<CollectionTable>; at: number };

function labelText(label: Localized<string> | string | undefined): string {
  return typeof label === "string" ? label : anyText(label);
}

async function defaultLocale(ctx: MutationCtx): Promise<string | undefined> {
  return (await getSettingsDoc(ctx))?.locales.default;
}

export function collectionFunctions<F extends PropertyValidators, E extends PropertyValidators>(rt: RubricaRuntime, spec: CollectionSpec<F, E>) {
  const table: CollectionTable = COLLECTION_TABLES[spec.name];
  const plugin = pluginForCollection(rt, spec.name);
  const allFields: Record<string, GenericValidator> = { ...spec.fields, ...spec.extra };
  const removable = optionalKeys(spec.fields);
  const target = (id: string, doc?: Data | null) => ({ type: spec.name, id, label: doc ? labelText(spec.label(doc)) : undefined });

  // Os documentos são de tabelas diferentes; os tipos exatos ficam nos argumentos.
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const db = (ctx: MutationCtx) => ctx.db as any;
  const vId = v.id(table) as unknown as GenericValidator & { type: Id<CollectionTable> };

  async function guardWrite(ctx: MutationCtx) {
    const actor = await requireRole(ctx, spec.permission);
    if (plugin) await requirePlugin(ctx, rt, plugin);
    return actor;
  }

  async function load(ctx: MutationCtx, id: string): Promise<Data> {
    const doc = await db(ctx).get(id);
    if (!doc) throw new Error("Item não encontrado");
    return doc;
  }

  /** Cancela o agendamento do item, se houver, e devolve os campos a limpar. */
  async function clearSchedule(ctx: MutationCtx, doc: Data): Promise<Data> {
    if (!spec.schedulable || doc.scheduledFor === undefined) return {};
    if (typeof doc.scheduledJobId === "string") await ctx.scheduler.cancel(doc.scheduledJobId as GenericId<"_scheduled_functions">);
    return { scheduledFor: undefined, scheduledBy: undefined, scheduledJobId: undefined };
  }

  function prepare(data: Data, creating: boolean): Data {
    let out = cleanFields(allFields, data);
    if (spec.sanitize) out = spec.sanitize(out);
    for (const key of spec.requiredText) {
      if ((creating || key in out) && filledLocales(out[key] as Localized<string>).length === 0) {
        throw new Error(`${key}: preencha em pelo menos um idioma`);
      }
    }
    return out;
  }

  async function prepareWith(ctx: MutationCtx, data: Data): Promise<Data> {
    return spec.prepareAsync ? spec.prepareAsync(ctx, data) : data;
  }

  async function slugTaken(ctx: MutationCtx, slug: string, except?: string): Promise<boolean> {
    const found = await db(ctx)
      .query(table)
      .withIndex("by_slug", (q: any) => q.eq("slug", slug))
      .first();
    return !!found && found._id !== except;
  }

  async function nextOrder(ctx: MutationCtx): Promise<number> {
    const last = await db(ctx).query(table).withIndex("by_order").order("desc").first();
    return typeof last?.order === "number" ? last.order + 1 : 0;
  }

  const list = query({
    args: { includeDeleted: v.optional(v.boolean()) },
    handler: async (ctx, args) => {
      await requireRole(ctx, spec.permission);
      const docs: Data[] = await (ctx.db as any).query(table).withIndex("by_order").collect();
      return docs.filter((d) => args.includeDeleted || d.deletedAt === undefined) as (Data & { _id: string })[];
    },
  });

  const get = query({
    args: { id: vId },
    handler: async (ctx, args) => {
      await requireRole(ctx, spec.permission);
      return ((await (ctx.db as any).get(args.id)) ?? null) as (Data & { _id: string }) | null;
    },
  });

  const create = mutation({
    args: { ...spec.fields, ...spec.extra, published: v.optional(v.boolean()) } as F & E & { published: ReturnType<typeof v.optional<ReturnType<typeof v.boolean>>> },
    handler: async (ctx, rawArgs): Promise<Id<CollectionTable>> => {
      const { userId } = await guardWrite(ctx);
      const { published, ...input } = rawArgs as Data & { published?: boolean };
      const data = await prepareWith(ctx, prepare(input, true));
      if (spec.slug) {
        const given = typeof data.slug === "string" ? data.slug : undefined;
        if (given) {
          assertValidSlug(given);
          if (await slugTaken(ctx, given)) throw new Error(`O slug "${given}" já está em uso`);
        } else {
          const locale = await defaultLocale(ctx);
          const source = spec.label(data);
          const base = typeof source === "string" ? source : anyText(source, locale);
          data.slug = await uniqueSlug(base, (s) => slugTaken(ctx, s));
        }
      }
      if (data.order === undefined) data.order = await nextOrder(ctx);
      const now = Date.now();
      const isPublished = published ?? spec.defaultPublished;
      const doc: Data = { ...data, published: isPublished, createdAt: now, createdBy: userId };
      if (isPublished && spec.onPublish) Object.assign(doc, spec.onPublish(doc, now));
      if (spec.name === "posts") doc.authorId = userId;
      const id = await db(ctx).insert(table, doc);
      await logUserAction(ctx, userId, "admin.create", target(id, doc));
      return id;
    },
  });

  const update = mutation({
    args: {
      id: vId,
      patch: v.object({ ...spec.fields, ...spec.extra } as F & E).partial(),
      /** Campos opcionais a apagar (o cliente do Convex não envia `undefined`). */
      unset: v.optional(v.array(v.string())),
    },
    handler: async (ctx, args) => {
      const { userId } = await guardWrite(ctx);
      const current = await load(ctx, args.id);
      const patch = await prepareWith(ctx, prepare(args.patch as Data, false));
      for (const key of args.unset ?? []) {
        if (!removable.has(key)) throw new Error(`O campo "${key}" não pode ser apagado`);
        if (key in patch) throw new Error(`O campo "${key}" está no patch e no unset`);
        patch[key] = undefined;
      }
      // O slug só muda quando pedido; o título nunca mexe nele (correção da v1.10).
      if (spec.slug && typeof patch.slug === "string" && patch.slug !== current.slug) {
        assertValidSlug(patch.slug);
        if (await slugTaken(ctx, patch.slug, args.id)) throw new Error(`O slug "${patch.slug}" já está em uso`);
      }
      await db(ctx).patch(args.id, { ...patch, updatedAt: Date.now(), updatedBy: userId });
      await logUserAction(ctx, userId, "admin.update", target(args.id, current), {
        fields: Object.keys(patch),
        ...(patch.slug !== undefined && patch.slug !== current.slug ? { previousSlug: current.slug } : {}),
      });
      return null;
    },
  });

  const setPublished = (published: boolean) =>
    mutation({
      args: { id: vId },
      handler: async (ctx, args) => {
        const { userId } = await guardWrite(ctx);
        const doc = await load(ctx, args.id);
        if (doc.deletedAt !== undefined) throw new Error("O item está na lixeira");
        const now = Date.now();
        const extra = published && spec.onPublish ? spec.onPublish(doc, now) : {};
        // Publicar agora ou despublicar desfaz o agendamento.
        const unscheduled = await clearSchedule(ctx, doc);
        await db(ctx).patch(args.id, { published, ...extra, ...unscheduled, updatedAt: now, updatedBy: userId });
        await logUserAction(ctx, userId, published ? "admin.publish" : "admin.unpublish", target(args.id, doc));
        return null;
      },
    });

  const reorder = mutation({
    args: { ids: v.array(vId) },
    handler: async (ctx, args) => {
      const { userId } = await guardWrite(ctx);
      for (const [order, id] of args.ids.entries()) {
        await load(ctx, id);
        await db(ctx).patch(id, { order });
      }
      await logUserAction(ctx, userId, "admin.reorder", { type: spec.name }, { count: args.ids.length });
      return null;
    },
  });

  const remove = mutation({
    args: { id: vId },
    handler: async (ctx, args) => {
      const { userId } = await guardWrite(ctx);
      const doc = await load(ctx, args.id);
      const unscheduled = await clearSchedule(ctx, doc);
      await db(ctx).patch(args.id, { deletedAt: Date.now(), deletedBy: userId, ...unscheduled });
      await logUserAction(ctx, userId, "admin.delete", target(args.id, doc), { softDelete: true });
      return null;
    },
  });

  const restore = mutation({
    args: { id: vId },
    handler: async (ctx, args) => {
      const { userId } = await requireRole(ctx, "purge");
      const doc = await load(ctx, args.id);
      await db(ctx).patch(args.id, { deletedAt: undefined, deletedBy: undefined });
      await logUserAction(ctx, userId, "admin.restore", target(args.id, doc));
      return null;
    },
  });

  const removePermanently = mutation({
    args: { id: vId },
    handler: async (ctx, args) => {
      const { userId } = await requireRole(ctx, "purge");
      const doc = await load(ctx, args.id);
      await db(ctx).delete(args.id);
      await logUserAction(ctx, userId, "admin.permanent_delete", target(args.id, doc));
      return null;
    },
  });
  /** Agenda (ou muda a hora de) a publicação de um rascunho. */
  const schedule = mutation({
    args: { id: vId, at: v.number() },
    handler: async (ctx, args) => {
      if (!spec.schedulable) throw new Error("Esta coleção não aceita agendamento");
      const { userId } = await guardWrite(ctx);
      const doc = await load(ctx, args.id);
      if (doc.deletedAt !== undefined) throw new Error("O item está na lixeira");
      if (doc.published) throw new Error("O item já está publicado");
      const now = Date.now();
      if (!Number.isFinite(args.at) || args.at < now + SCHEDULE_MIN_AHEAD_MS) throw new Error("Escolha um horário pelo menos 1 minuto à frente");
      if (args.at > now + SCHEDULE_MAX_AHEAD_MS) throw new Error("Agende para no máximo um ano à frente");
      await clearSchedule(ctx, doc);
      const jobId = await ctx.scheduler.runAt(args.at, ref<"mutation", ScheduleArgs, null>("mutation", spec.name, "runScheduled"), { id: args.id as Id<CollectionTable>, at: args.at });
      await db(ctx).patch(args.id, { scheduledFor: args.at, scheduledBy: userId, scheduledJobId: jobId, updatedAt: now, updatedBy: userId });
      await logUserAction(ctx, userId, "admin.schedule", target(args.id, doc), { at: args.at, ...(doc.scheduledFor !== undefined ? { previous: doc.scheduledFor } : {}) });
      return null;
    },
  });

  /** Cancela o agendamento; o item continua rascunho. */
  const unschedule = mutation({
    args: { id: vId },
    handler: async (ctx, args) => {
      const { userId } = await guardWrite(ctx);
      const doc = await load(ctx, args.id);
      if (doc.scheduledFor === undefined) return null;
      const unscheduled = await clearSchedule(ctx, doc);
      await db(ctx).patch(args.id, { ...unscheduled, updatedAt: Date.now(), updatedBy: userId });
      await logUserAction(ctx, userId, "admin.unschedule", target(args.id, doc), { at: doc.scheduledFor });
      return null;
    },
  });

  /**
   * A hora chegou: publica o item (com a data marcada) e pede a publicação do site em
   * nome de quem agendou. Agendamento trocado, cancelado ou item já publicado: nada.
   */
  const runScheduled = internalMutation({
    args: { id: vId, at: v.number() },
    handler: async (ctx, args) => {
      const doc = (await db(ctx).get(args.id)) as Data | null;
      if (!doc || doc.deletedAt !== undefined || doc.published || doc.scheduledFor !== args.at) return null;
      const extra = spec.onPublish ? spec.onPublish(doc, args.at) : {};
      await db(ctx).patch(args.id, {
        published: true,
        ...extra,
        scheduledFor: undefined,
        scheduledBy: undefined,
        scheduledJobId: undefined,
        updatedAt: Date.now(),
      });
      const label = labelText(spec.label(doc));
      await logAudit(ctx, {
        eventType: "admin.publish",
        actorType: "system",
        targetType: spec.name,
        targetId: args.id,
        metadata: { scheduled: true, scheduledBy: doc.scheduledBy, label },
        success: true,
      });
      await ctx.scheduler.runAfter(
        0,
        ref<"action", { userId?: Id<"users">; attempt: number; label: string }, null>("action", "publish", "scheduledTrigger"),
        { ...(doc.scheduledBy ? { userId: doc.scheduledBy as Id<"users"> } : {}), attempt: 0, label },
      );
      return null;
    },
  });
  /* eslint-enable @typescript-eslint/no-explicit-any */

  const scheduling = { schedule, unschedule, runScheduled };

  return {
    list,
    get,
    create,
    update,
    publish: setPublished(true),
    unpublish: setPublished(false),
    reorder,
    remove,
    restore,
    removePermanently,
    ...(spec.schedulable ? scheduling : ({} as Partial<typeof scheduling>)),
  };
}

// ── Coleções do núcleo ──────────────────────────────────────────────────────

const slugArg = { slug: v.optional(v.string()) };

const sanitizePost = (data: Data): Data =>
  data.content ? { ...data, content: sanitizeLocalizedHtml(data.content as Localized<string>) } : data;

/** Hex em minúsculas e contraste conferido nos dois modos; recusa com a lista dos problemas. */
function prepareBrand(brand: CaseBrand): CaseBrand {
  const lower = (c: CaseBrand["light"]) => ({
    background: c.background.trim().toLowerCase(),
    foreground: c.foreground.trim().toLowerCase(),
    accent: c.accent.trim().toLowerCase(),
  });
  const out: CaseBrand = { ...brand, light: lower(brand.light) };
  if (brand.dark) out.dark = lower(brand.dark);
  if (brand.fontDisplay !== undefined) out.fontDisplay = brand.fontDisplay.trim();
  const issues = validateBrand(out);
  if (issues.length) {
    const where = (mode: string) => (mode === "dark" ? "modo escuro" : "modo claro");
    throw new Error(`Cores do cliente inválidas: ${issues.map((i) => `${where(i.mode)}, ${i.message}`).join("; ")}`);
  }
  return out;
}

const sanitizeProject = (data: Data): Data => {
  const out = { ...data };
  if (out.content) out.content = sanitizeLocalizedHtml(out.content as Localized<string>);
  if (out.brand) out.brand = prepareBrand(out.brand as CaseBrand);
  if (Array.isArray(out.sections)) {
    out.sections = (out.sections as Data[]).map((s) => ({ ...s, body: sanitizeLocalizedHtml(s.body as Localized<string>) }));
  }
  return out;
};

export function postsFunctions(rt: RubricaRuntime) {
  const fns = collectionFunctions(rt, {
    name: "posts",
    fields: postFields,
    extra: slugArg,
    permission: "blog",
    slug: true,
    defaultPublished: false,
    requiredText: ["title"],
    label: (d) => d.title as Localized<string>,
    sanitize: sanitizePost,
    // A data da primeira publicação fica: republicar não muda a data do post.
    onPublish: (doc, now) => (typeof doc.publishedAt === "number" ? {} : { publishedAt: now }),
    schedulable: true,
  });
  return fns as typeof fns & Required<Pick<typeof fns, "schedule" | "unschedule" | "runScheduled">>;
}

export function projectsFunctions(rt: RubricaRuntime) {
  return collectionFunctions(rt, {
    name: "projects",
    fields: projectFields,
    extra: slugArg,
    permission: "content",
    slug: true,
    defaultPublished: false,
    requiredText: ["title"],
    label: (d) => d.title as Localized<string>,
    sanitize: sanitizeProject,
    // O corpo do case usa o catálogo das páginas, no contexto "case" (sem hero, contato e cases).
    prepareAsync: async (ctx, data) => {
      if (!data.blocks) return data;
      const { catalog } = await catalogFor(ctx, rt);
      // Corpo em blocos gravado: o formato antigo sai do documento (não fica duplicado).
      return { ...data, blocks: preparePageBlocks(data.blocks as BlockInstance[], catalog, "case"), content: undefined, sections: undefined };
    },
  });
}

/**
 * Módulo `collections`: mutations finas de blocos do case (`upsertProjectBlock`,
 * `reorderProjectBlocks`, `setProjectBlockVisible`, `removeProjectBlock`, papel
 * `content`) e a migração de dados da 2.3.0.
 */
export function collectionsFunctions(rt: RubricaRuntime) {
  const plugin = pluginForCollection(rt, "projects");
  const guardWrite = async (ctx: MutationCtx) => {
    const actor = await requireRole(ctx, "content");
    if (plugin) await requirePlugin(ctx, rt, plugin);
    return actor;
  };

  async function loadProject(ctx: MutationCtx, id: Id<"projects">): Promise<Doc<"projects">> {
    const doc = await ctx.db.get(id);
    if (!doc) throw new Error("Projeto não encontrado");
    if (doc.deletedAt !== undefined) throw new Error("O projeto está na lixeira");
    return doc;
  }
  const label = (doc: Doc<"projects">) => ({ type: "projects" as const, id: String(doc._id), label: anyText(doc.title) });
  /** Corpo atual do case; projeto ainda no formato antigo chega convertido (a gravação apaga os campos antigos). */
  const blocksOf = (doc: Doc<"projects">) => sectionsToBlocks(doc as never) as BlockInstance[];
  /** Campos do formato antigo, apagados sempre que o corpo em blocos é gravado. */
  const LEGACY_UNSET = { sections: undefined, content: undefined } as const;

  /** Valida o corpo resultante (contexto case), sanitiza e grava. */
  async function saveBlocks(ctx: MutationCtx, doc: Doc<"projects">, blocks: BlockInstance[], userId: Id<"users">, event: string, extra?: Data) {
    const { catalog } = await catalogFor(ctx, rt);
    const prepared = preparePageBlocks(blocks, catalog, "case");
    await ctx.db.patch(doc._id, { ...LEGACY_UNSET, blocks: prepared as Doc<"projects">["blocks"], updatedAt: Date.now(), updatedBy: userId });
    await logUserAction(ctx, userId, event, label(doc), extra);
  }

  return {
    /** Acrescenta ou substitui um bloco do case (pelo id), validando só o corpo resultante. */
    upsertProjectBlock: mutation({
      args: { projectId: v.id("projects"), block: vBlock, index: v.optional(v.number()) },
      handler: async (ctx, args) => {
        const { userId } = await guardWrite(ctx);
        const doc = await loadProject(ctx, args.projectId);
        const blocks = [...blocksOf(doc)];
        const at = blocks.findIndex((b) => b.id === args.block.id);
        if (at >= 0) blocks[at] = args.block as BlockInstance;
        else blocks.splice(insertionIndex(args.index, blocks.length), 0, args.block as BlockInstance);
        await saveBlocks(ctx, doc, blocks, userId, at >= 0 ? "project.block_updated" : "project.block_added", { blockId: args.block.id });
        return null;
      },
    }),

    /** Nova ordem dos blocos: a lista precisa ter exatamente os ids atuais. */
    reorderProjectBlocks: mutation({
      args: { projectId: v.id("projects"), blockIds: v.array(v.string()) },
      handler: async (ctx, args) => {
        const { userId } = await guardWrite(ctx);
        const doc = await loadProject(ctx, args.projectId);
        const blocks = blocksOf(doc);
        const byId = new Map(blocks.map((b) => [b.id, b]));
        if (args.blockIds.length !== blocks.length || new Set(args.blockIds).size !== args.blockIds.length || args.blockIds.some((id) => !byId.has(id))) {
          throw new Error("A nova ordem precisa ter todos os blocos do case, uma vez cada");
        }
        await ctx.db.patch(doc._id, { ...LEGACY_UNSET, blocks: args.blockIds.map((id) => byId.get(id)!) as Doc<"projects">["blocks"], updatedAt: Date.now(), updatedBy: userId });
        await logUserAction(ctx, userId, "project.blocks_reordered", label(doc));
        return null;
      },
    }),

    /** Liga ou desliga um bloco sem apagar. */
    setProjectBlockVisible: mutation({
      args: { projectId: v.id("projects"), blockId: v.string(), visible: v.boolean() },
      handler: async (ctx, args) => {
        const { userId } = await guardWrite(ctx);
        const doc = await loadProject(ctx, args.projectId);
        const blocks = blocksOf(doc);
        if (!blocks.some((b) => b.id === args.blockId)) throw new Error(`Bloco não encontrado: ${args.blockId}`);
        await ctx.db.patch(doc._id, { ...LEGACY_UNSET, blocks: blocks.map((b) => (b.id === args.blockId ? { ...b, visible: args.visible } : b)) as Doc<"projects">["blocks"], updatedAt: Date.now(), updatedBy: userId });
        await logUserAction(ctx, userId, args.visible ? "project.block_shown" : "project.block_hidden", label(doc), { blockId: args.blockId });
        return null;
      },
    }),

    removeProjectBlock: mutation({
      args: { projectId: v.id("projects"), blockId: v.string() },
      handler: async (ctx, args) => {
        const { userId } = await guardWrite(ctx);
        const doc = await loadProject(ctx, args.projectId);
        const blocks = blocksOf(doc);
        if (!blocks.some((b) => b.id === args.blockId)) throw new Error(`Bloco não encontrado: ${args.blockId}`);
        await ctx.db.patch(doc._id, { ...LEGACY_UNSET, blocks: blocks.filter((b) => b.id !== args.blockId) as Doc<"projects">["blocks"], updatedAt: Date.now(), updatedBy: userId });
        await logUserAction(ctx, userId, "project.block_removed", label(doc), { blockId: args.blockId });
        return null;
      },
    }),

    /**
     * Migração de dados (2.3.0): `content` + `sections` dos cases viram `blocks` e os campos
     * antigos são apagados. Idempotente; roda pelo `update` do CLI.
     */
    migrateSectionsToBlocks: internalMutation({
      args: {},
      handler: async (ctx) => {
        const { catalog } = await catalogFor(ctx, rt);
        let migrated = 0;
        const failed: { id: string; title: string; errors: string }[] = [];
        for (const doc of await ctx.db.query("projects").collect()) {
          const legacy = doc.content !== undefined || doc.sections !== undefined;
          if (!legacy) continue;
          // Já tem blocos (salvo pelo painel antes da migração): só tira o formato antigo.
          if (doc.blocks) {
            await ctx.db.patch(doc._id, LEGACY_UNSET);
            migrated++;
            continue;
          }
          try {
            const blocks = preparePageBlocks(sectionsToBlocks(doc as never) as BlockInstance[], catalog, "case");
            await ctx.db.patch(doc._id, { ...LEGACY_UNSET, blocks: blocks as Doc<"projects">["blocks"] });
            migrated++;
          } catch (e) {
            // Não grava o que não valida: o projeto fica como estava (o site segue convertendo no render).
            failed.push({ id: String(doc._id), title: anyText(doc.title) ?? "", errors: e instanceof Error ? e.message : String(e) });
          }
        }
        return { migrated, failed };
      },
    }),
  };
}

const simple = <F extends PropertyValidators>(
  rt: RubricaRuntime,
  name: CollectionName,
  fields: F,
  requiredText: string[],
  label: (d: Data) => Localized<string> | string | undefined,
  permission: Permission = "content",
) => collectionFunctions(rt, { name, fields, extra: {}, permission, defaultPublished: true, requiredText, label });

export const servicesFunctions = (rt: RubricaRuntime) => simple(rt, "services", serviceFields, ["title"], (d) => d.title as Localized<string>);
export const testimonialsFunctions = (rt: RubricaRuntime) => simple(rt, "testimonials", testimonialFields, ["quote"], (d) => d.author as string);
export const faqFunctions = (rt: RubricaRuntime) => simple(rt, "faq", faqFields, ["question", "answer"], (d) => d.question as Localized<string>);
/** A descrição do currículo é texto rico (HTML, como na v1): sanitizada ao gravar. */
const sanitizeResume = (data: Data): Data =>
  data.description ? { ...data, description: sanitizeLocalizedHtml(data.description as Localized<string>) } : data;

export const resumeFunctions = (rt: RubricaRuntime) =>
  collectionFunctions(rt, { name: "resume", fields: resumeItemFields, extra: {}, permission: "content", defaultPublished: true, requiredText: ["title"], label: (d) => d.title as Localized<string>, sanitize: sanitizeResume });
export const routineFunctions = (rt: RubricaRuntime) => simple(rt, "routine", routineFields, ["title"], (d) => d.title as Localized<string>);
export const plansFunctions = (rt: RubricaRuntime) => simple(rt, "plans", planFields, ["name"], (d) => d.name as Localized<string>, "plans");
export const teamFunctions = (rt: RubricaRuntime) => simple(rt, "team", teamMemberFields, ["role"], (d) => d.name as string);
