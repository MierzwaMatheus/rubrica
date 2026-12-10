/**
 * Backend do Rubrica no pacote (RFC v2, revisão da decisão 13).
 *
 * O projeto cria a instância uma vez, em `convex/rubrica.config.ts` (o Convex não
 * trata arquivos com dois pontos no nome como módulo de funções):
 *
 * ```ts
 * import { createRubrica } from "@rubrica/core/convex";
 * export const rubrica = createRubrica({ blocks: [], plugins: [] });
 * ```
 *
 * e cada módulo do `convex/` é uma linha que reexporta (gerada pelo CLI, não se edita):
 *
 * ```ts
 * // convex/rubrica/posts.ts
 * import { rubrica } from "../rubrica.config";
 * export const { list, get, create, update, publish, unpublish, reorder, remove, restore, removePermanently } = rubrica.posts;
 * ```
 *
 * As funções do núcleo que chamam outras usam o caminho `rubrica/<módulo>:<função>`
 * (`MODULE_DIR`), então os arquivos precisam ficar em `convex/rubrica/`. Os nomes de
 * cada módulo estão em `RUBRICA_MODULES` (o CLI gera os arquivos a partir dele).
 */
import { cronJobs, httpRouter } from "convex/server";
import { auditFunctions } from "./audit";
import { createAuth } from "./auth";
import {
  collectionsFunctions,
  faqFunctions,
  plansFunctions,
  postsFunctions,
  projectsFunctions,
  resumeFunctions,
  routineFunctions,
  servicesFunctions,
  teamFunctions,
  testimonialsFunctions,
} from "./collections";
import { contactsFunctions } from "./contacts";
import { addGateKeyRoutes } from "./gatekeyRoutes";
import { addBusinessRoutes } from "./httpRoutes";
import { mediaFunctions } from "./media";
import { pagesFunctions } from "./pages";
import { privacyFunctions } from "./privacy";
import { publishFunctions } from "./publish";
import { panelFunctions } from "./panel";
import { resolveRuntime, type RubricaConfig } from "./runtime";
import { seedFunctions } from "./seed";
import { ref } from "./server";
import { settingsFunctions, textsFunctions } from "./settings";
import { siteFunctions } from "./site";
import { testimonialIntakeFunctions } from "./testimonialIntake";
import { translationFunctions } from "./translation";
import { usersFunctions } from "./users";
import { aiResumesFunctions } from "./commerce/aiResumes";
import { asaasFunctions } from "./commerce/asaas";
import { checkoutsFunctions } from "./commerce/checkouts";
import { commerceFunctions } from "./commerce/commerce";
import { contractTemplatesFunctions } from "./commerce/contractTemplates";
import { addCommerceRoutes } from "./commerce/http";
import { proposalsFunctions } from "./commerce/proposals";

export function createRubrica(config: RubricaConfig = {}) {
  const rt = resolveRuntime(config);
  const once = <T>(build: () => T): (() => T) => {
    let value: T | undefined;
    return () => (value ??= build());
  };

  const auth = once(createAuth);
  const modules = {
    users: once(usersFunctions),
    audit: once(() => auditFunctions(rt)),
    site: once(() => siteFunctions(rt)),
    settings: once(() => settingsFunctions(rt)),
    texts: once(textsFunctions),
    media: once(mediaFunctions),
    pages: once(() => pagesFunctions(rt)),
    posts: once(() => postsFunctions(rt)),
    projects: once(() => projectsFunctions(rt)),
    collections: once(() => collectionsFunctions(rt)),
    services: once(() => servicesFunctions(rt)),
    testimonials: once(() => testimonialsFunctions(rt)),
    faq: once(() => faqFunctions(rt)),
    resume: once(() => resumeFunctions(rt)),
    routine: once(() => routineFunctions(rt)),
    plans: once(() => plansFunctions(rt)),
    team: once(() => teamFunctions(rt)),
    contacts: once(() => contactsFunctions(rt)),
    testimonialIntake: once(() => testimonialIntakeFunctions(rt)),
    privacy: once(() => privacyFunctions(rt)),
    publish: once(publishFunctions),
    translation: once(() => translationFunctions(rt)),
    // Comercial (commerce/): propostas, contratos, pagamentos, currículos com IA.
    commerce: once(() => commerceFunctions(rt)),
    proposals: once(() => proposalsFunctions(rt)),
    contractTemplates: once(() => contractTemplatesFunctions(rt)),
    checkouts: once(() => checkoutsFunctions(rt)),
    asaas: once(() => asaasFunctions(rt)),
    aiResumes: once(() => aiResumesFunctions(rt)),
    panel: once(() => panelFunctions(rt)),
    seed: once(() => seedFunctions(rt)),
  };

  return {
    /** Blocos e plugins efetivos (núcleo + projeto). */
    runtime: rt,
    /** Para `convex/auth.ts`: `export const { auth, signIn, signOut, store, isAuthenticated } = rubrica.auth;` */
    get auth() {
      return auth();
    },
    /** Para `convex/http.ts`: `export default rubrica.http;` (rotas do login; os webhooks entram aqui). */
    get http() {
      const http = httpRouter();
      auth().auth.addHttpRoutes(http);
      addBusinessRoutes(http);
      addCommerceRoutes(http);
      addGateKeyRoutes(http);
      return http;
    },
    /** Para `convex/crons.ts`: `export default rubrica.crons;` */
    get crons() {
      const crons = cronJobs();
      crons.daily("rubrica: limpar registros e limites vencidos", { hourUTC: 6, minuteUTC: 0 }, ref("mutation", "audit", "cleanup"), {});
      crons.daily("rubrica: apagar contatos fora da retencao", { hourUTC: 6, minuteUTC: 10 }, ref("mutation", "contacts", "cleanup"), {});
      crons.hourly("rubrica: vencer checkouts", { minuteUTC: 30 }, ref("mutation", "checkouts", "expireOldCheckouts"), {});
      crons.daily("rubrica: limpar sessoes de proposta", { hourUTC: 3, minuteUTC: 0 }, ref("mutation", "proposals", "cleanupExpiredSessions"), {});
      crons.daily("rubrica: limpar eventos de pagamento", { hourUTC: 3, minuteUTC: 15 }, ref("mutation", "checkouts", "cleanupPaymentEvents"), {});
      return crons;
    },
    get users() {
      return modules.users();
    },
    get audit() {
      return modules.audit();
    },
    get site() {
      return modules.site();
    },
    get settings() {
      return modules.settings();
    },
    get texts() {
      return modules.texts();
    },
    get media() {
      return modules.media();
    },
    get pages() {
      return modules.pages();
    },
    get posts() {
      return modules.posts();
    },
    get projects() {
      return modules.projects();
    },
    get collections() {
      return modules.collections();
    },
    get services() {
      return modules.services();
    },
    get testimonials() {
      return modules.testimonials();
    },
    get faq() {
      return modules.faq();
    },
    get resume() {
      return modules.resume();
    },
    get routine() {
      return modules.routine();
    },
    get plans() {
      return modules.plans();
    },
    get team() {
      return modules.team();
    },
    get contacts() {
      return modules.contacts();
    },
    get testimonialIntake() {
      return modules.testimonialIntake();
    },
    get privacy() {
      return modules.privacy();
    },
    get publish() {
      return modules.publish();
    },
    get translation() {
      return modules.translation();
    },
    get commerce() {
      return modules.commerce();
    },
    get proposals() {
      return modules.proposals();
    },
    get contractTemplates() {
      return modules.contractTemplates();
    },
    get checkouts() {
      return modules.checkouts();
    },
    get asaas() {
      return modules.asaas();
    },
    get aiResumes() {
      return modules.aiResumes();
    },
    /** Só do painel: validar página sem gravar, uso e substituição de imagens. */
    get panel() {
      return modules.panel();
    },
    /** Conteúdo inicial e configurações pelo CLI (`setup`, `config`): funções internas. */
    get seed() {
      return modules.seed();
    },
  };
}

export type Rubrica = ReturnType<typeof createRubrica>;

/** Módulos de funções e o arquivo de cada um em `convex/rubrica/`. */
export const RUBRICA_MODULES = [
  "users",
  "audit",
  "site",
  "settings",
  "texts",
  "media",
  "pages",
  "posts",
  "projects",
  "collections",
  "services",
  "testimonials",
  "faq",
  "resume",
  "routine",
  "plans",
  "team",
  "contacts",
  "testimonialIntake",
  "privacy",
  "publish",
  "translation",
  "commerce",
  "proposals",
  "contractTemplates",
  "checkouts",
  "asaas",
  "aiResumes",
  "panel",
  "seed",
] as const satisfies readonly (keyof Rubrica)[];

/**
 * Migrações de dados do núcleo. O `update` do CLI lista as que vieram depois da versão
 * do projeto e roda cada uma com `npx convex run <fn>` (desenvolvimento; produção à mão).
 */
export const RUBRICA_DATA_MIGRATIONS = [
  {
    id: "media-folder-slash",
    since: "2.1.2",
    description: "Normaliza a pasta das imagens migradas da v1 (\"portfolio/toca\" → \"/portfolio/toca\"), que não abriam no filtro de pastas",
    fn: "rubrica/media:normalizeFolders",
  },
  {
    id: "projects-sections-to-blocks",
    since: "2.3.0",
    description: "Converte o corpo dos cases (texto longo e seções) em blocos, o formato da 2.3.0 que aceita vídeo, imagens, antes e depois e paleta dentro do case",
    fn: "rubrica/collections:migrateSectionsToBlocks",
  },
] as const;

export type { RubricaConfig } from "./runtime";
export { rubricaTables, COLLECTION_TABLES } from "./schema";
export { requireAuth, requireRole, getUserRole, MAX_FAILED_SIGN_INS_PER_HOUR } from "./auth";
export { authMode, isGateKeyMode, gatekeyConfig, rubricaAuthProviders, type AuthMode } from "./lib/gatekey";
export { GATEKEY_LOGOUT_PATH } from "./gatekeyRoutes";
export { logAudit, logUserAction, checkRateLimit, recordRateLimitAttempt, hitRateLimit, resetRateLimit, RATE_LIMITS } from "./audit";
export { ROLES, PERMISSIONS, ROLE_LABELS, can, isRole, type Role, type Permission } from "./lib/roles";
export { buildSnapshot } from "./site";
export { CORE_PERSONAL_DATA_SOURCES, type PersonalDataSource } from "./personalData";
export { MODULE_DIR } from "./server";
export { commerceTables } from "./commerce/schema";
export {
  proposalsPersonalData,
  checkoutsPersonalData,
  COMMERCE_PERSONAL_DATA,
  exportCommercePersonalData,
  eraseCommercePersonalData,
  type CommercePersonalDataHandlers,
} from "./commerce/personalData";
export type { DataModel, Doc, Id, QueryCtx, MutationCtx, ActionCtx } from "./server";

export type RubricaModule = (typeof RUBRICA_MODULES)[number];

/**
 * Conteúdo do arquivo `convex/rubrica/<módulo>.ts` do projeto: uma linha que
 * reexporta todas as funções do módulo. O CLI gera os arquivos com isto, e o teste do
 * projeto de referência confere que estão em dia.
 */
export function reexportSource(rubrica: Rubrica, module: RubricaModule): string {
  const names = Object.keys(rubrica[module]);
  return [
    "// Gerado pelo Rubrica (@rubrica/core). Não edite: atualize o pacote.",
    'import { rubrica } from "../rubrica.config";',
    "",
    `export const { ${names.join(", ")} } = rubrica.${module};`,
    "",
  ].join("\n");
}
