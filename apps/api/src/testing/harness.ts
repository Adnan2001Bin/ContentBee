/* API integration harness: a fresh migrated database per test file, the real app with fakes for email and the clock,
   and an Agent that behaves like the browser (session cookie, Origin, the CSRF header, X-Workspace). */
import { fakeAi, TEST_CAPS, type FakeLlm } from "@contentbee/ai/testing";
import type { Caps, ImageEngine, LlmProvider, PageFetcher, VideoEngine } from "@contentbee/ai";
import { inject } from "vitest";
import type { LightMyRequestResponse } from "fastify";
import { FakeClock, type BrowserRouteConfig, type Config } from "@contentbee/config";
import { DEFAULT_BROWSER_CONFIG } from "../services/browser";
import { membersRepo, seedPlans, settingsReader, withSystem, withWorkspace, type Db, type SettingsReader } from "@contentbee/db";
import { createTestDatabase, makeMember, makeWorkspace, type TestDb } from "@contentbee/db/testing";
import { createMediaLinks, MemoryObjectStore, type ObjectStore, type Scanner } from "@contentbee/media";
import { buildApp, type App, type CoreDeps } from "../app";
import { MemoryEmailSender } from "../email";
import { makeTestEngine, type TestEngine } from "@contentbee/engine/testing";
import { Bot, FakeTelegram } from "@contentbee/telegram";
import { MemoryTelegramQueue } from "../telegram/queue";
import { FakeBillingProvider } from "@contentbee/billing";
import { followSwitch } from "@contentbee/shared/rules/system-settings";

export const ORIGIN = "http://app.test";
export const SECRET = "test-only-session-signing-secret-0123456789";
export const PASSWORD = "correct horse battery";

/** `engine`: the publishing engine with an in-memory queue and event bus; its clock is the app's clock, and
 *  `engine.runAll()` plays the worker. */
/** `settings` (AD2): the staff settings, read from the database each time; the browser route follows their switch. */
export type Harness<S extends ObjectStore = ObjectStore> = { app: App; db: TestDb; settings: SettingsReader; email: MemoryEmailSender; clock: FakeClock; store: S; engine: TestEngine; tg: FakeTelegram; bot: Bot | null; ai: TestAi | null; tgQueue: MemoryTelegramQueue | null; billing: FakeBillingProvider | null; close: () => Promise<void> };

/** (B11a) The fake payment provider's webhook secret in tests. */
export const BILLING_SECRET = "test-fake-billing-webhook-secret-0123";
export type TestAi = ReturnType<typeof fakeAi>;

/** The fake bot's webhook secret and username (B9). */
export const TG_SECRET = "test-telegram-webhook-secret-0123456789";
export const TG_BOT = "ContentBeeTestBot";

/** Storage is in memory unless a test passes a real store (media tests use RustFS from the test infra). */
/** `videoMaker` (V1): the A8 video maker's routes and Telegram buttons, off unless a test turns them on (like
 *  VIDEO_MAKER_ENABLED in production). `imageEngine` (I1): the A7 image engine, ON by default here so the tests
 *  written before I1 keep its rules; I1's tests pass false (like IMAGE_ENGINE_ENABLED's default in production): no
 *  image engine in the AI runtime, its routes gone, photos as uploaded, the engine's links byte for byte. */
export async function makeHarness<S extends ObjectStore = MemoryObjectStore>(
  opts: { extra?: CoreDeps["extra"]; redis?: CoreDeps["redis"]; store?: S; scanner?: Scanner; config?: Partial<Pick<Config, "meta" | "publicMediaStream" | "google">>; telegram?: boolean | { queue: "memory" }; videoMaker?: boolean; imageEngine?: boolean; billing?: boolean | { requireCard?: boolean; devTools?: boolean }; browser?: Partial<BrowserRouteConfig> & { pollMs?: number; dispatchMs?: number; pickupMs?: number; pairLimitMax?: number }; system?: Pick<NonNullable<CoreDeps["system"]>, "bounds" | "flags" | "queues">; ai?: boolean | { caps?: Caps; fake?: FakeLlm; fetchPage?: PageFetcher; provider?: LlmProvider; images?: ImageEngine | null; videos?: VideoEngine | null } } = {},
): Promise<Harness<S>> {
  const store = (opts.store ?? new MemoryObjectStore()) as S;
  const db = await createTestDatabase(inject("dbTemplate"));
  await withSystem(db.db, (s) => seedPlans(s));
  const settings = settingsReader(db.db, { ttlMs: 0 });
  const email = new MemoryEmailSender();
  const imageEngine = opts.imageEngine ?? true;
  const engine = makeTestEngine(db.db, { now: "2026-04-06T15:00:00Z" });
  const clock = engine.clock;
  // (I1) the engine sends the stored file itself (as uploaded) when the image engine is off
  if (!imageEngine) engine.e.media = createMediaLinks({ db: db.db, store, clock, appOrigin: ORIGIN }, { asUploaded: true });
  // Telegram (B9): a fake Bot API that records every message; the bot is also the engine's notifier.
  const tg = new FakeTelegram();
  const bot = opts.telegram ? new Bot({ db: db.db, clock, client: tg, appOrigin: ORIGIN, files: store, videoMaker: !!opts.videoMaker }) : null;
  if (bot) engine.e.notifier = bot;
  // (X1) the browser route (its socket gateway runs in the app; the test's fake extension connects to a listening app)
  if (opts.browser) {
    const { pollMs, dispatchMs: _d, pickupMs, pairLimitMax: _p, ...cfg } = opts.browser;
    engine.e.browser = { config: followSwitch({ ...DEFAULT_BROWSER_CONFIG, ...cfg }, "browser_posting", settings.current), pollMs: pollMs ?? 50, pickupMs: pickupMs ?? 3_000 };
  }
  // AI (A1): off unless asked for; on, it is FakeLlm with an in-memory `ai` queue (`runQueued(h.ai, h.ai.memQueue.drain())`
  // plays the worker). Never a paid API in tests.
  const aiOpts = opts.ai === true ? {} : opts.ai || null;
  // (A6 fix) Without a queue the webhook runs each update inside the request; `{ queue: "memory" }` keeps them for the
  // test to run (`h.tgQueue.runNext()`), like the `telegram` queue's worker.
  const tgQueue = typeof opts.telegram === "object" ? new MemoryTelegramQueue() : null;
  // (A7) The image engine on the fake cut-out and the scene library, with the harness's storage.
  const ai = aiOpts ? fakeAi({ db: db.db, clock, events: engine.events, notifier: bot, store, ...(imageEngine ? {} : { images: null }), ...aiOpts }) : null;
  // (B11a) Billing: off unless asked for (workspaces are then unbilled: no limits, every feature, as before B11a). On, the
  // fake provider; sign-up asks for a card (requireCard) unless a test says otherwise.
  const bOpts = opts.billing === true ? {} : opts.billing || null;
  const billing = bOpts ? new FakeBillingProvider({ db: db.db, clock, secret: BILLING_SECRET, appOrigin: ORIGIN }) : null;
  const app = await buildApp({
    config: { env: "test", logLevel: "silent", appOrigin: ORIGIN, authSecret: SECRET, ...(opts.config ?? {}) },
    clock,
    checks: {},
    core: { db: db.db, email, store, engine: engine.e, ...(opts.scanner ? { scanner: opts.scanner } : {}), ...(opts.extra ? { extra: opts.extra } : {}), ...(opts.redis ? { redis: opts.redis } : {}), ...(bot ? { telegram: { bot, username: TG_BOT, webhookSecret: TG_SECRET, ...(tgQueue ? { queue: tgQueue } : {}) } } : {}), ai, aiCaps: aiOpts?.caps ?? TEST_CAPS, system: { ...opts.system, settings }, videoMaker: !!opts.videoMaker, imageEngine, ...(billing ? { billing: { provider: billing, requireCard: bOpts?.requireCard ?? true, devTools: !!bOpts?.devTools } } : {}), ...(opts.browser ? { browser: { dispatchMs: opts.browser.dispatchMs ?? 100, ...(opts.browser.pairLimitMax ? { pairLimitMax: opts.browser.pairLimitMax } : {}) } } : {}) },
  });
  return {
    app,
    db,
    settings,
    email,
    clock,
    store,
    engine,
    tg,
    bot,
    ai,
    tgQueue,
    billing,
    close: async () => {
      await app.close();
      await db.drop();
    },
  };
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
type Opts = { workspace?: string | null; headers?: Record<string, string>; noCsrf?: boolean; ip?: string };

/** A browser: keeps the session cookie between calls and sends what the web client sends. */
export class Agent {
  cookies = new Map<string, string>();
  workspace: string | null = null;
  constructor(readonly app: App) {}

  get cookieHeader() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }

  async call(method: Method, url: string, body?: unknown, o: Opts = {}): Promise<LightMyRequestResponse> {
    const headers: Record<string, string> = { origin: ORIGIN, ...(o.noCsrf ? {} : { "x-cb-csrf": "1" }), ...(o.headers ?? {}) };
    if (this.cookies.size) headers.cookie = this.cookieHeader;
    const ws = o.workspace === undefined ? this.workspace : o.workspace;
    if (ws) headers["x-workspace"] = ws;
    const res = await this.app.inject({ method, url, headers, ...(body !== undefined ? { payload: body as object } : {}), ...(o.ip ? { remoteAddress: o.ip } : {}) });
    const set = res.headers["set-cookie"];
    for (const c of Array.isArray(set) ? set : set ? [set] : []) {
      const [pair, ...attrs] = c.split(";");
      const i = pair.indexOf("=");
      const name = pair.slice(0, i).trim();
      const value = pair.slice(i + 1).trim();
      const expired = attrs.some((a) => /max-age=0/i.test(a)) || value === "";
      if (expired) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return res;
  }
  get(url: string, o?: Opts) {
    return this.call("GET", url, undefined, o);
  }
  post(url: string, body?: unknown, o?: Opts) {
    return this.call("POST", url, body ?? {}, o);
  }
  put(url: string, body?: unknown, o?: Opts) {
    return this.call("PUT", url, body ?? {}, o);
  }
  patch(url: string, body?: unknown, o?: Opts) {
    return this.call("PATCH", url, body ?? {}, o);
  }
  del(url: string, o?: Opts) {
    return this.call("DELETE", url, undefined, o);
  }
}

let n = 0;
export const uniqueEmail = (tag = "user") => `${tag}-${++n}-${Math.random().toString(36).slice(2, 8)}@shop.test`;

/** Signs a new person up (they get their own setup workspace) and returns their browser, signed in. */
export async function signUp(app: App, o: { email?: string; name?: string; password?: string; timezone?: string; locale?: string; invite?: string } = {}) {
  const agent = new Agent(app);
  const email = o.email ?? uniqueEmail();
  const res = await agent.post("/v1/auth/sign-up/email", { name: o.name ?? "Test Person", email, password: o.password ?? PASSWORD, timezone: o.timezone, locale: o.locale, invite: o.invite });
  if (res.statusCode !== 200) throw new Error(`sign-up failed ${res.statusCode}: ${res.body}`);
  const me = await agent.get("/v1/session");
  const body = me.json();
  agent.workspace = body.workspace.id;
  return { agent, email, userId: body.user.id as string, ownWorkspace: body.workspace.id as string, memberId: body.member.id as string };
}

export type Role = "owner" | "editor" | "approver" | "viewer";

/** A fresh active workspace with one signed-in person per role (users are reused; memberships are new). */
export async function teamWorkspace(db: Db, users: Record<Role, { userId: string; email: string }>, over: Parameters<typeof makeWorkspace>[1] = {}) {
  const ws = await makeWorkspace(db, over);
  const ids = {} as Record<Role, string>;
  for (const role of ["owner", "editor", "approver", "viewer"] as Role[]) {
    const m = await makeMember(db, ws.id, role, { userId: users[role].userId, email: users[role].email, name: role[0].toUpperCase() + role.slice(1) });
    ids[role] = m.id;
  }
  return { ws, members: ids };
}

/** Reads the members of a workspace directly (assertions). */
export const membersOf = (db: Db, ws: string) => withWorkspace(db, ws, (s) => membersRepo.list(s));

/** The token inside an emailed link (`?invite=` or `?token=` or `/reset-password/<token>`). */
export function tokenFrom(link: string | undefined, param: string): string {
  if (!link) throw new Error("no link in the email");
  const u = new URL(link);
  const q = u.searchParams.get(param);
  if (q) return q;
  const m = u.pathname.match(/\/([^/]+)$/);
  if (!m) throw new Error(`no ${param} in ${link}`);
  return m[1];
}

/** A complete onboarding draft (the onboarding routes refuse anything less). */
export function onboardingDraft(over: Record<string, unknown> = {}) {
  return {
    step: 6, starterId: "fashion", name: "Test Shop", city: "Leeds", country: "United Kingdom", captions: ["en"], special: [], who: "Everyone",
    ages: [], buyers: [], palette: [{ hex: "#C2477A", role: "primary" }], suggested: [], logoAuto: false, tone: "Friendly", products: [], accounts: {}, telegram: false, modes: {},
    ...over,
  };
}
