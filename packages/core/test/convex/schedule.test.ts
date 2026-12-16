// @vitest-environment edge-runtime
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SCHEDULED_RETRY_DELAYS_MS } from "../../src/convex/publish";
import { api, as, seedSettings, setup, type T } from "./_setup";

const HOOK = "https://api.vercel.com/v1/integrations/deploy/prj_x/abc";
const MIN = 60_000;

let t: T;
let calls: string[];
let hookStatus: number;
beforeEach(async () => {
  vi.useFakeTimers();
  t = setup();
  await seedSettings(t);
  calls = [];
  hookStatus = 201;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      calls.push(String(url));
      return new Response("{}", { status: String(url).includes("telegram") ? 200 : hookStatus });
    }),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const post = (title: string) => ({ title: { "pt-BR": title, en: title }, content: { "pt-BR": "<p>Oi</p>" } });
const hookCalls = () => calls.filter((u) => u === HOOK).length;
const telegramCalls = () => calls.filter((u) => u.includes("api.telegram.org"));

/** Avança o relógio e roda o que o Convex tinha agendado até lá. */
async function advance(ms: number) {
  vi.advanceTimersByTime(ms);
  // Uma função agendada pode agendar outra para já (post → publicação → aviso).
  for (let i = 0; i < 5; i++) {
    await t.finishInProgressScheduledFunctions();
    vi.advanceTimersByTime(1_000);
  }
}

describe("agendar post", () => {
  it("na hora marcada, publica o post com a data marcada e o site", async () => {
    vi.stubEnv("RUBRICA_DEPLOY_HOOK_URL", HOOK);
    const admin = await as(t, "admin");
    const id = await admin.mutation(api.rubrica.posts.create, post("Agendado"));
    const at = Date.now() + 10 * MIN;
    await admin.mutation(api.rubrica.posts.schedule, { id, at });

    let doc = await admin.query(api.rubrica.posts.get, { id });
    expect(doc).toMatchObject({ published: false, scheduledFor: at, scheduledBy: admin.userId });

    await advance(10 * MIN);
    await advance(0);
    doc = await admin.query(api.rubrica.posts.get, { id });
    expect(doc).toMatchObject({ published: true, publishedAt: at });
    expect(doc?.scheduledFor).toBeUndefined();
    expect(doc?.scheduledJobId).toBeUndefined();
    expect(hookCalls()).toBe(1);
    expect((await admin.query(api.rubrica.publish.status, {})).status).toBe("publishing");
  });

  it("recusa horário no passado, longe demais, post publicado ou na lixeira", async () => {
    const editor = await as(t, "blog-editor");
    const id = await editor.mutation(api.rubrica.posts.create, post("P"));
    await expect(editor.mutation(api.rubrica.posts.schedule, { id, at: Date.now() - 1 })).rejects.toThrow(/1 minuto à frente/);
    await expect(editor.mutation(api.rubrica.posts.schedule, { id, at: Date.now() + 400 * 24 * 60 * MIN })).rejects.toThrow(/um ano/);
    await editor.mutation(api.rubrica.posts.publish, { id });
    await expect(editor.mutation(api.rubrica.posts.schedule, { id, at: Date.now() + 10 * MIN })).rejects.toThrow(/já está publicado/);
    const other = await editor.mutation(api.rubrica.posts.create, post("Q"));
    await editor.mutation(api.rubrica.posts.remove, { id: other });
    await expect(editor.mutation(api.rubrica.posts.schedule, { id: other, at: Date.now() + 10 * MIN })).rejects.toThrow(/lixeira/);
  });

  it("mudar a hora vale só a nova; cancelar, publicar agora ou apagar desfazem", async () => {
    vi.stubEnv("RUBRICA_DEPLOY_HOOK_URL", HOOK);
    const admin = await as(t, "admin");
    const a = await admin.mutation(api.rubrica.posts.create, post("A"));
    await admin.mutation(api.rubrica.posts.schedule, { id: a, at: Date.now() + 5 * MIN });
    const later = Date.now() + 20 * MIN;
    await admin.mutation(api.rubrica.posts.schedule, { id: a, at: later });
    await advance(6 * MIN);
    expect((await admin.query(api.rubrica.posts.get, { id: a }))?.published).toBe(false);

    const b = await admin.mutation(api.rubrica.posts.create, post("B"));
    await admin.mutation(api.rubrica.posts.schedule, { id: b, at: Date.now() + 5 * MIN });
    await admin.mutation(api.rubrica.posts.unschedule, { id: b });
    const c = await admin.mutation(api.rubrica.posts.create, post("C"));
    await admin.mutation(api.rubrica.posts.schedule, { id: c, at: Date.now() + 5 * MIN });
    await admin.mutation(api.rubrica.posts.remove, { id: c });
    const d = await admin.mutation(api.rubrica.posts.create, post("D"));
    await admin.mutation(api.rubrica.posts.schedule, { id: d, at: Date.now() + 5 * MIN });
    await admin.mutation(api.rubrica.posts.publish, { id: d });
    const publishedAt = (await admin.query(api.rubrica.posts.get, { id: d }))?.publishedAt;

    await advance(30 * MIN);
    await advance(0);
    expect((await admin.query(api.rubrica.posts.get, { id: a }))).toMatchObject({ published: true, publishedAt: later });
    expect((await admin.query(api.rubrica.posts.get, { id: b }))).toMatchObject({ published: false });
    expect((await admin.query(api.rubrica.posts.get, { id: b }))?.scheduledFor).toBeUndefined();
    expect((await admin.query(api.rubrica.posts.get, { id: c }))?.published).toBe(false);
    expect((await admin.query(api.rubrica.posts.get, { id: d }))?.publishedAt).toBe(publishedAt);
    expect(hookCalls()).toBe(1);
  });

  it("agendar não conta como mudança pendente do site", async () => {
    vi.stubEnv("RUBRICA_DEPLOY_HOOK_URL", HOOK);
    const admin = await as(t, "admin");
    const id = await admin.mutation(api.rubrica.posts.create, post("P"));
    const before = (await admin.query(api.rubrica.publish.status, {})).pendingChanges;
    await admin.mutation(api.rubrica.posts.schedule, { id, at: Date.now() + 5 * MIN });
    await admin.mutation(api.rubrica.posts.unschedule, { id });
    expect((await admin.query(api.rubrica.publish.status, {})).pendingChanges).toBe(before);
  });

  it("hook falhando: tenta depois de 1, 5 e 15 min e avisa o dono no Telegram", async () => {
    vi.stubEnv("RUBRICA_DEPLOY_HOOK_URL", HOOK);
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "tok");
    vi.stubEnv("TELEGRAM_CHAT_ID", "123");
    hookStatus = 500;
    const admin = await as(t, "admin");
    const id = await admin.mutation(api.rubrica.posts.create, post("Falha"));
    await admin.mutation(api.rubrica.posts.schedule, { id, at: Date.now() + 2 * MIN });
    await advance(2 * MIN);
    await advance(0);
    expect(hookCalls()).toBe(1);
    for (const [i, delay] of SCHEDULED_RETRY_DELAYS_MS.entries()) {
      await advance(delay + 1_000);
      await advance(0);
      expect(hookCalls()).toBe(i + 2);
    }
    expect(telegramCalls()).toHaveLength(1);
    expect((await admin.query(api.rubrica.posts.get, { id }))?.published).toBe(true);
    expect((await admin.query(api.rubrica.publish.status, {})).status).toBe("failed");
  });

  it("hook voltando na segunda tentativa: publica sem avisar", async () => {
    vi.stubEnv("RUBRICA_DEPLOY_HOOK_URL", HOOK);
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "tok");
    vi.stubEnv("TELEGRAM_CHAT_ID", "123");
    hookStatus = 500;
    const admin = await as(t, "admin");
    const id = await admin.mutation(api.rubrica.posts.create, post("Volta"));
    await admin.mutation(api.rubrica.posts.schedule, { id, at: Date.now() + 2 * MIN });
    await advance(2 * MIN);
    await advance(0);
    hookStatus = 201;
    await advance(SCHEDULED_RETRY_DELAYS_MS[0]! + 1_000);
    await advance(0);
    await advance(30 * MIN);
    expect(hookCalls()).toBe(2);
    expect(telegramCalls()).toHaveLength(0);
  });

  it("editor do blog não publica o site: o post vai ao ar como pendente e o dono é avisado", async () => {
    vi.stubEnv("RUBRICA_DEPLOY_HOOK_URL", HOOK);
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "tok");
    vi.stubEnv("TELEGRAM_CHAT_ID", "123");
    const editor = await as(t, "blog-editor");
    const admin = await as(t, "admin");
    const id = await editor.mutation(api.rubrica.posts.create, post("Do editor"));
    await editor.mutation(api.rubrica.posts.schedule, { id, at: Date.now() + 2 * MIN });
    await advance(2 * MIN);
    await advance(0);
    expect((await editor.query(api.rubrica.posts.get, { id }))?.published).toBe(true);
    expect(hookCalls()).toBe(0);
    expect(telegramCalls()).toHaveLength(1);
    expect((await admin.query(api.rubrica.publish.status, {})).status).toBe("pending");
  });

  it("sem publicação configurada: o post vai ao ar e o site fica pendente, sem aviso", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "tok");
    vi.stubEnv("TELEGRAM_CHAT_ID", "123");
    const admin = await as(t, "admin");
    const id = await admin.mutation(api.rubrica.posts.create, post("Sem hook"));
    await admin.mutation(api.rubrica.posts.schedule, { id, at: Date.now() + 2 * MIN });
    await advance(2 * MIN);
    await advance(0);
    expect((await admin.query(api.rubrica.posts.get, { id }))?.published).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it("publicação recente: espera e tenta de novo em 1 min", async () => {
    vi.stubEnv("RUBRICA_DEPLOY_HOOK_URL", HOOK);
    const admin = await as(t, "admin");
    const id = await admin.mutation(api.rubrica.posts.create, post("Fila"));
    await admin.mutation(api.rubrica.posts.schedule, { id, at: Date.now() + 2 * MIN });
    await advance(2 * MIN - 10_000);
    expect(await admin.action(api.rubrica.publish.trigger, { force: true })).toEqual({ ok: true });
    await advance(10_000);
    await advance(0);
    expect(hookCalls()).toBe(1);
    await advance(SCHEDULED_RETRY_DELAYS_MS[0]! + 1_000);
    await advance(0);
    expect(hookCalls()).toBe(2);
  });
});
