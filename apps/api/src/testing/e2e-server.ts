/* The API for the real-API e2e tests (apps/web/playwright.real.config.ts). Never used in production.
   - A fresh database on the test Postgres (infra/docker-compose.test.yml), migrated and seeded with the demo; dropped on exit.
   - The clock pinned to the demo's "now", like the mock.
   - Emails kept in memory; GET /v1/test/emails?to=…&kind=… returns the last link, so a test can follow an invite or
     reset link. That route exists only in this script.
   - Media in the test RustFS (bucket contentbee-media-e2e, made with CORS for the web origin at start).
   - The publishing engine runs in this process (the worker's BullMQ queues on the test Redis, under a prefix of its own;
     live events in memory), with short retry waits and a visible pause between steps. Token health is off (the demo's
     login ends stay as they are). POST /v1/test/platform/fail-next {platform, class} makes the mock platform's next
     publish there fail; it exists only in this script.
   - Telegram (B9): a fake Bot API in memory with the bot @ContentBeeE2eBot; tests post updates to the real webhook
     (/v1/webhooks/telegram with the secret below) and read what the bot sent with GET /v1/test/telegram/sent?chat=…
     (only in this script). (A6 fix) The webhook answers at once and the `telegram` queue's worker (this process, the
     test Redis) runs the update; GET /v1/test/telegram/update?id=… says when it is done.
   - (AWP) The clock knob: POST /v1/test/clock {wall?: "YYYY-MM-DDTHH:mm" (the demo workspace's zone), iso?, tick?: "1d",
     reset?: true} moves the pinned clock (reset: back to the demo's "now"); POST /v1/test/weekly runs the worker's
     weekly tick here (the research on each region's week-start day, then next week's automatic plan). Only in this
     script. FakeLlm answers, so nothing is spent.
   - (R3) POST /v1/test/trends/signals {strong?: false, clear?: true} gives the demo workspace fresh Instagram signals (two pages where
     Reels lead, or one mixed page) and clears its trend checks and extra posts, so "Check now" can run again (clear: only that).
   - (R4) POST /v1/test/comments {clear?: true} puts three comments (praise, a question, spam) on one of the demo's own
     published Facebook posts as the extension's read would, with their suggestions (FakeLlm), or clears the demo's
     comments and reply jobs (clear: only that). No browser is online, so an approved reply waits ("posting").
     (LI1) {postId}: on that post instead, in its own workspace, at the link and on the platform it was published on.
   - (B11a) Billing on the fake provider: sign-up asks for a test card (the free trial) before onboarding; the Billing
     page's test tools are on; POST /v1/test/billing/sweep runs the worker's billing sweep (only in this script).
   - (I1) The image engine is off like production's default (own photos as uploaded, no "New image"); E2E_IMAGE_ENGINE=1
     turns it on (the fake cut-out and the scene library).
   - (G1) Google sign-in on the fake Google (testing/fake-google.ts): the API's calls to Google's token endpoint go to the
     fake in this process; the browser's visit to Google's sign-in page is answered by the test (fakeGoogleConsent).
     No real Google call.
   - (AD1) POST /v1/test/admin/grant {email, role} makes an existing account staff with a role, like the CLI
     (`pnpm --filter @contentbee/db admin:grant`); only in this script. The admin area's two-step codes are real TOTP
     codes the test computes from the key the setup screen shows.
   - (AD2) The admin's System page reads this script's own queues. POST /v1/test/admin/failed-job leaves a job in the
     "Hourly work" queue that failed once and works when it runs again; POST /v1/test/admin/reset undoes what staff
     changed for everyone (settings, announcements, plan edits). Only in this script.
   Env: E2E_API_PORT (4100), E2E_APP_ORIGIN (http://localhost:3200), TEST_DATABASE_URL, E2E_S3_ENDPOINT (http://localhost:9100). */
import { autoPlanSweep, fakeHandlers, runJob, startJob, suggestReplies, weeklyTick } from "@contentbee/ai";
import { commentsRepo, DEMO, postsRepo, publishingRepo, schema, trendsRepo, withWorkspace } from "@contentbee/db";
import { and, eq, sql } from "drizzle-orm";
import { waitText } from "@contentbee/shared/rules/browser-route";
import { resetChatLimits } from "../telegram/chat";
import { fakeAi, TEST_CAPS, type FakeFailure } from "@contentbee/ai/testing";
import { Redis } from "ioredis";
import { FakeClock } from "@contentbee/config";
import { BullJobQueue, createAdapters, engine, MemoryEventBus, QUEUE, startWorkers } from "@contentbee/engine";
import { mockControls } from "@contentbee/shared/platforms/mock/adapter";
import { createDb, demoFiles, grantStaff, migrateUp, runSeed, settingsReader, syncPlans, systemRepo, withSystem } from "@contentbee/db";
import { Queue, Worker } from "bullmq";
import { followSwitch } from "@contentbee/shared/rules/system-settings";
import { BullQueueAdmin } from "../admin/queues";
import { createEmptyDatabase } from "@contentbee/db/testing";
import * as F from "@contentbee/shared/fixtures";
import { wallTimeToInstant } from "@contentbee/shared/rules/format";
import { S3ObjectStore } from "@contentbee/media";
import { Bot, FakeTelegram } from "@contentbee/telegram";
import { buildApp } from "../app";
import { FakeBillingProvider, sweep as billingSweep } from "@contentbee/billing";
import { DEFAULT_BROWSER_CONFIG } from "../services/browser";
import { MemoryEmailSender, type EmailMessage } from "../email";
import { FAKE_GOOGLE_CLIENT, FakeGoogle } from "./fake-google";

const port = Number(process.env.E2E_API_PORT ?? 4100);
const appOrigin = process.env.E2E_APP_ORIGIN ?? "http://localhost:3200";

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("The e2e server never runs in production.");
  const database = await createEmptyDatabase("cb_e2e");
  await migrateUp(database.url);
  const db = createDb(database.url, { applicationName: "contentbee-e2e" });
  const clock = new FakeClock(wallTimeToInstant(F.DEMO_NOW, F.workspace.region.timezone));
  await runSeed(db.db, "demo", "test");
  // (AD2) the settings staff change: read here at once, like in production
  const settings = settingsReader(db.db);
  await settings.start();

  const email = new MemoryEmailSender();
  const store = new S3ObjectStore({
    endpoint: process.env.E2E_S3_ENDPOINT ?? "http://localhost:9100",
    region: "us-east-1",
    bucket: "contentbee-media-e2e",
    accessKeyId: "devaccess",
    secretAccessKey: "devsecret-change-me", // the local test store's own password (infra/docker-compose.test.yml)
    forcePathStyle: true,
  });
  await store.ensureBucket([appOrigin]);
  // (V1 fix round 1) the demo's sample Reel and its cover, so the seeded Reels play and publish
  for (const f of demoFiles()) await store.put(f.key, f.body, f.mime);
  const connection = new Redis(process.env.E2E_REDIS_URL ?? "redis://localhost:6380", { maxRetriesPerRequest: null });
  const bull = { connection, prefix: `cb-e2e-${process.pid}` };
  const tg = new FakeTelegram();
  const bot = new Bot({ db: db.db, clock, client: tg, appOrigin, files: store });
  const liveEvents = new MemoryEventBus();
  const publishing = engine({
    notifier: bot,
    db: db.db,
    clock,
    adapters: createAdapters({ now: () => clock.now().getTime() }),
    events: liveEvents,
    queue: new BullJobQueue(bull),
    tokenKeys: [{ id: "e2e", key: Buffer.alloc(32, 7) }],
    options: { retryDelaysMs: [1_000, 2_000, 3_000], stepDelayMs: 350, busyDelayMs: 1_000 },
    // (X1) the browser route, so the real-API e2e can pair a fake extension and publish through it
    browser: { config: followSwitch({ ...DEFAULT_BROWSER_CONFIG, defaultRoute: process.env.E2E_PUBLISH_ROUTE === "browser" ? "browser" : "api" }, "browser_posting", settings.current), pollMs: 200 },
  });
  const workers = await startWorkers(publishing, bull, { tickMs: 2_000, reaperMs: 5_000, tokens: false });
  // (AD2) the admin's System page looks at these queues; the hourly one has no work here but the test's failed job
  const queues = new BullQueueAdmin(bull);
  const hourly = new Queue(QUEUE.maintenance, bull);
  const failedOnce = new Set<string>();
  const hourlyWorker = new Worker(
    QUEUE.maintenance,
    async (job) => {
      if (failedOnce.has(job.id!)) return;
      failedOnce.add(job.id!);
      throw new Error("connect ECONNREFUSED 127.0.0.1:5432");
    },
    { ...bull, connection: connection.duplicate() },
  );
  hourlyWorker.on("error", () => {});
  // AI (A1): FakeLlm, jobs run in the background as soon as they are queued, pages are never fetched (a fixed page).
  const aiCaps = { ...TEST_CAPS };
  // (A7) Images: the fake cut-out (a mask from the photo's border colour) and the scene library, in the test RustFS.
  const imageEngine = ["1", "true", "on"].includes(process.env.E2E_IMAGE_ENGINE ?? "");
  const ai = fakeAi({ db: db.db, clock, caps: aiCaps, events: liveEvents, notifier: bot, store, ...(imageEngine ? {} : { images: null }), fetchPage: async (url) => ({ url, title: "Our shop", description: "", text: "Handmade clothes from local makers.\nFree delivery in town\nGift wrapping" }) });
  ai.memQueue.onAdd = (ref) => void runJob(ai, ref, { final: true }).catch(() => {});
  // (CI e2e) images render at a smaller size here (the designer's pixel work shares this process with the API)
  if (ai.images) ai.images.renderLong = Number(process.env.E2E_IMAGE_LONG ?? 800);
  const billingProvider = new FakeBillingProvider({ db: db.db, clock, secret: "e2e-fake-billing-webhook-secret-0123", appOrigin });
  // (G1) Google's token endpoint answered by the fake (never the real Google)
  new FakeGoogle(FAKE_GOOGLE_CLIENT).install();
  const app = await buildApp({
    config: { env: "test", logLevel: "warn", appOrigin, authSecret: "e2e-only-session-signing-secret-0123456789", google: FAKE_GOOGLE_CLIENT },
    clock,
    checks: {},
    // (A6 fix) The webhook hands updates to the `telegram` queue on the test Redis, as in production.
    core: { db: db.db, email, store, engine: publishing, system: { settings, queues }, telegram: { bot, username: "ContentBeeE2eBot", webhookSecret: "e2e-telegram-webhook-secret-0123456789", queue: { bull } }, ai, aiCaps, imageEngine,
      // (B11a) the fake payment provider: a new owner adds a test card before onboarding; the test tools are on
      billing: { provider: billingProvider, requireCard: true, devTools: true },
      // (CI e2e) every test signs a seed account in from the same IP: the 10-per-10-minutes limit would trip mid-suite
      authLimitMax: Number(process.env.E2E_AUTH_LIMIT_MAX ?? 1000), globalLimitMax: Number(process.env.E2E_GLOBAL_LIMIT_MAX ?? 6000), browser: { dispatchMs: 300 } },
  });
  // AI budget control for the cap tests: set the caps in dollars (restore with the defaults).
  app.post("/v1/test/ai/caps", async (req) => {
    Object.assign(aiCaps, TEST_CAPS, req.body as Partial<typeof aiCaps>);
    return { ...aiCaps };
  });
  // The next AI calls fail like this (A2 fallback tests): "unavailable", "refused", "schema", ...
  app.post("/v1/test/ai/fail-next", async (req) => {
    const b = req.body as { failures: FakeFailure[] };
    ai.fake.failNext(...b.failures);
    return { ok: true };
  });
  // Photo readings leave the category empty (null restores the normal fake): the "AI" badge must not show on it.
  app.post("/v1/test/ai/photo-category", async (req) => {
    const c = (req.body as { category?: string | null }).category;
    const base = fakeHandlers()["photo.read"]!;
    ai.fake.on("photo.read", c == null ? base : (r) => ({ ...(base(r) as object), category: c }));
    return { ok: true };
  });
  // (CI e2e) Every test starts from the defaults (the helpers' logIn calls this): a test that times out before its own
  // `finally` (a cap, a delay, a queued failure) can't leak its setting into the tests after it.
  app.post("/v1/test/reset", async () => {
    Object.assign(aiCaps, TEST_CAPS);
    ai.fake.delayMs = 0;
    ai.fake.clearFailures();
    ai.fake.on("photo.read", fakeHandlers()["photo.read"]!);
    mockControls.failNext.length = 0;
    resetChatLimits();
    return { ok: true };
  });
  // Every AI call waits this long (the loading-state tests; 0 restores instant answers).
  app.post("/v1/test/ai/delay", async (req) => {
    ai.fake.delayMs = Math.max(0, Math.min(30_000, Number((req.body as { ms?: number }).ms) || 0));
    return { ok: true };
  });
  app.post("/v1/test/platform/fail-next", async (req) => {
    const b = req.body as { platform: string; class?: string };
    mockControls.failNext.push(b.class ? `${b.platform}:${b.class}` : b.platform);
    return { ok: true };
  });
  // (R0) Makes a post a browser post that missed its time (no browser online through the grace window): failed, with a
  // failed browser job per platform marked `browserMissed`, nothing posted. Only in this script.
  const postWs = async (postId: string) => (await withSystem(db.db, (s) => s.tx.select({ ws: schema.posts.workspaceId }).from(schema.posts).where(eq(schema.posts.id, postId))))[0]?.ws;
  app.post("/v1/test/browser/miss", async (req) => {
    const b = req.body as { postId: string; title?: string };
    const ws = await postWs(b.postId);
    if (!ws) return { ok: false };
    await withWorkspace(db.db, ws, async (s) => {
      const post = (await postsRepo.get(s, b.postId))!;
      const reason = waitText("browser_offline", { platform: post.versions[0]?.platform ?? "", account: "" });
      await postsRepo.update(s, post.id, { status: "failed", failReason: reason, scheduledAt: new Date(clock.now().getTime() - 3 * 3600_000), ...(b.title ? { title: b.title } : {}) });
      for (const v of post.versions) {
        const row = await publishingRepo.insert(s, { postId: post.id, platform: v.platform, socialAccountId: null, idempotencyKey: `e2e-miss-${post.id}-${v.platform}`, postVersionHash: String(post.version), runAt: clock.now() });
        if (row) {
          await publishingRepo.update(s, row.id, { state: "failed", step: 4, note: reason, finishedAt: clock.now(), checkpoint: { seq: 1, tries: 1, route: "browser", browserMissed: true } });
          await publishingRepo.addAttempt(s, row.id, { at: clock.now(), step: 4, result: reason, errorClass: "permanent", errorCode: "browser_offline" });
        }
      }
    });
    return { ok: true };
  });
  // (R0) ContentBee's pre-write of one Approval-mode idea post (the hourly sweep's job for it), as an idea due tomorrow.
  app.post("/v1/test/prewrite", async (req) => {
    const b = req.body as { postId: string; title?: string };
    const ws = await postWs(b.postId);
    if (!ws) return { ok: false };
    await withWorkspace(db.db, ws, (s) => postsRepo.update(s, b.postId, { status: "idea", ai: null, scheduledAt: new Date(clock.now().getTime() + 24 * 3600_000), ...(b.title ? { title: b.title } : {}) }));
    const job = await startJob(ai, { workspaceId: ws, memberId: null }, "post.generate", { postId: b.postId, via: "ai", ahead: true }, b.postId);
    return { ok: true, jobId: job.id };
  });
  // (R3) Fresh platform signals for the demo workspace: two Instagram pages where Reels lead (a strong trend), and a
  // clean slate for the trend check (the demo's checks and its extra posts go), so "Check now" can run again.
  app.post("/v1/test/trends/signals", async (req) => {
    const b = (req.body ?? {}) as { strong?: boolean; clear?: boolean };
    const ws = DEMO.workspaceId;
    const readAt = new Date(clock.now().getTime() - 2 * 3600_000);
    const page = (target: string, kind: string, formats: string[]) => {
      const jobId = crypto.randomUUID();
      return formats.map((format, i) => ({ jobId, platform: "instagram", kind, target, url: `https://www.instagram.com/p/${target.toUpperCase()}E2E${i}/`, format, likes: 800 + 100 * i, comments: 12 + i, views: format === "reel" ? 15_000 : null, snippet: "", hook: i === 0 ? "Three ways to wear it" : "", hashtags: [], sound: format === "reel" ? "Original audio" : null, postedAt: null, readAt }));
    };
    await withSystem(db.db, async (s) => {
      await s.tx.delete(schema.trendChecks).where(eq(schema.trendChecks.workspaceId, ws));
      await s.tx.delete(schema.trendSignals).where(eq(schema.trendSignals.workspaceId, ws));
      await s.tx.delete(schema.posts).where(and(eq(schema.posts.workspaceId, ws), sql`${schema.posts.plan}->'trend' is not null`));
    });
    if (b.clear) return { ok: true, count: 0 };
    const rows = b.strong === false ? page("linen", "hashtag", ["reel", "image", "carousel", "image"]) : [...page("linen", "hashtag", ["reel", "reel", "reel", "image", "carousel"]), ...page("explore", "explore", ["reel", "reel", "reel", "image"])];
    await withWorkspace(db.db, ws, (s) => trendsRepo.addSignals(s, rows));
    return { ok: true, count: rows.length };
  });
  // (R4) Comments on an own published post, as a read would store them, with their suggestions; or a clean slate.
  app.post("/v1/test/comments", async (req) => {
    const b = (req.body ?? {}) as { clear?: boolean; postId?: string };
    const live = b.postId ? (await withSystem(db.db, (s) => s.tx.select().from(schema.publishJobs).where(and(eq(schema.publishJobs.postId, b.postId!), eq(schema.publishJobs.state, "published"))).limit(1)))[0] : null;
    if (b.postId && !live?.externalUrl) return { ok: false };
    const ws = live?.workspaceId ?? DEMO.workspaceId;
    await withSystem(db.db, async (s) => {
      await s.tx.delete(schema.postComments).where(eq(schema.postComments.workspaceId, ws));
      await s.tx.delete(schema.browserJobs).where(and(eq(schema.browserJobs.workspaceId, ws), eq(schema.browserJobs.kind, "postReply")));
    });
    if (b.clear) return { ok: true, count: 0 };
    const post = live ? { id: live.postId } : (await withSystem(db.db, (s) => s.tx.select().from(schema.posts).where(and(eq(schema.posts.workspaceId, ws), eq(schema.posts.status, "published"))).limit(1)))[0];
    if (!post) return { ok: false };
    const platform = live?.platform ?? "facebook";
    const url = live?.externalUrl ?? "https://www.facebook.com/100200300/posts/pfbid0E2E1";
    const now = clock.now();
    const rows = [
      { id: "e2e-praise", author: "Maya Rose", text: "Love this, it looks amazing!" },
      { id: "e2e-question", author: "Dan K", text: "Do you ship to my town? How long does it take?" },
      { id: "e2e-spam", author: "Promo Deals", text: "Earn money fast from home, click my profile www.example.com" },
    ].map((c, i) => ({ postId: post.id, platform, postUrl: url, key: `${platform}:${url}:${c.id}`, externalId: c.id, author: c.author, text: c.text, commentedAt: new Date(now.getTime() - (i + 1) * 600_000), readAt: now }));
    const added = await withWorkspace(db.db, ws, (s) => commentsRepo.addNew(s, rows));
    const out = await suggestReplies({ db: db.db, clock, rt: ai, notifier: bot, events: liveEvents }, ws, added.map((r) => r.id));
    return { ok: true, count: added.length, suggested: out.suggested, flagged: out.flagged };
  });
  // (AWP) The test clock knob and the worker's weekly tick (research, then next week's automatic plan).
  const demoNow = wallTimeToInstant(F.DEMO_NOW, F.workspace.region.timezone);
  app.post("/v1/test/clock", async (req) => {
    const b = (req.body ?? {}) as { wall?: string; iso?: string; tick?: string; reset?: boolean };
    if (b.reset) clock.set(demoNow);
    else if (b.wall) clock.set(wallTimeToInstant(b.wall, F.workspace.region.timezone));
    else if (b.iso) clock.set(b.iso);
    else if (b.tick) clock.tick(b.tick);
    return { iso: clock.now().toISOString() };
  });
  // (AD1) Staff for the admin e2e: the CLI's grant (an existing account gets a role).
  app.post("/v1/test/admin/grant", async (req) => {
    const b = (req.body ?? {}) as { email?: string; role?: string };
    return grantStaff(db.db, { email: b.email ?? "", role: b.role ?? "super_admin" }, clock.now());
  });
  // (AD2) A background job that failed, for the System page's Run again and Remove (it works the second time).
  app.post("/v1/test/admin/failed-job", async () => {
    const job = await hourly.add("housekeeping", {}, { jobId: `e2e-${Date.now().toString(36)}` });
    for (let i = 0; i < 100 && (await job.getState()) !== "failed"; i++) await new Promise((r) => setTimeout(r, 50));
    return { id: job.id, state: await job.getState() };
  });
  // (AD2) What staff changed for everyone goes back to the start: settings, announcements, plan edits.
  app.post("/v1/test/admin/reset", async () => {
    await withSystem(db.db, async (s) => {
      await s.tx.delete(schema.adminSettings);
      await s.tx.delete(schema.announcements);
      await s.tx.update(schema.plans).set({ editedAt: null });
    });
    await db.db.transaction((tx) => syncPlans(tx));
    await settings.refresh();
    return { ok: true };
  });
  // (B11a) The worker's hourly billing sweep (the fake provider's charges, trial reminders, read-only).
  app.post("/v1/test/billing/sweep", async () => billingSweep({ db: db.db, clock, provider: billingProvider, appOrigin, notifier: bot, events: liveEvents, mailer: { send: (m) => email.send({ ...m }) } }));
  app.post("/v1/test/weekly", async () => {
    const out = await weeklyTick({ ai, db: db.db, systemDb: db.db, clock, notifier: bot, autorun: true });
    // the research jobs run in the background here; each one starts its workspace's plan when it is done: wait for
    // every AI job to finish (two quiet looks in a row) so the caller sees the plan
    const settle = async () => {
      const until = Date.now() + 30_000;
      for (let quiet = 0; quiet < 2 && Date.now() < until; ) {
        await new Promise((r) => setTimeout(r, 250));
        quiet = (await withSystem(db.db, (s) => systemRepo.activeAiRuns(s))) === 0 ? quiet + 1 : 0;
      }
    };
    await settle();
    // then the worker's next hourly look (what it does or why it skips, per workspace)
    const after = await autoPlanSweep({ db: db.db, clock, rt: ai, notifier: bot }, db.db);
    await settle();
    return { now: clock.now().toISOString(), ...out, after };
  });
  app.get("/v1/test/telegram/sent", async (req) => tg.to(Number((req.query as { chat?: string }).chat)));
  // (A6 fix) An update's state after the webhook's quick answer (the tests wait for "done").
  app.get("/v1/test/telegram/update", async (req) => (await withSystem(db.db, (s) => systemRepo.telegramUpdateState(s, Number((req.query as { id?: string }).id)))) ?? { state: "unknown" });
  app.get("/v1/test/telegram/typing", async (req) => ({ count: tg.typings.filter((c) => c === Number((req.query as { chat?: string }).chat)).length }));
  // (A6) The per-chat message limit is per process: tests start each from zero.
  app.post("/v1/test/telegram/reset-limits", async () => {
    resetChatLimits();
    return { ok: true };
  });
  app.get("/v1/test/emails", async (req, reply) => {
    const q = req.query as { to?: string; kind?: EmailMessage["kind"] };
    const mail = q.to && q.kind ? email.last(q.to, q.kind) : undefined;
    return mail ? { link: mail.link, subject: mail.subject } : reply.code(404).send({ error: { code: "not_found", message: "No email." } });
  });

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await app.close().catch(() => {});
    settings.stop();
    await workers.close().catch(() => {});
    await hourlyWorker.close().catch(() => {});
    await hourly.close().catch(() => {});
    await queues.close().catch(() => {});
    // this run's queues go with it
    const keys = await connection.keys(`${bull.prefix}:*`).catch(() => [] as string[]);
    if (keys.length) await connection.del(...keys).catch(() => {});
    connection.disconnect();
    await db.close().catch(() => {});
    await database.drop().catch(() => {});
    process.exit(0);
  };
  process.on("SIGTERM", () => void stop());
  process.on("SIGINT", () => void stop());

  await app.listen({ host: "127.0.0.1", port });
  console.log(`e2e API on http://127.0.0.1:${port} (database ${database.name})`);
}

main().catch((e: Error) => {
  console.error(e);
  process.exit(1);
});
