import { Redis } from "ioredis";
import { BullAiQueue, createAi, createImageEngine, createVideoEngine } from "@contentbee/ai";
import { createClock, createLogger, loadConfig, ConfigError } from "@contentbee/config";
import { createDb, settingsReader } from "@contentbee/db";
import { S3ObjectStore, scannerFrom } from "@contentbee/media";
import { BullJobQueue, createAdapters, engine, RedisEventBus } from "@contentbee/engine";
import { realAdapters } from "@contentbee/platforms-server";
import { Bot, HttpBotClient } from "@contentbee/telegram";
import { FakeBillingProvider } from "@contentbee/billing";
import { followSwitch } from "@contentbee/shared/rules/system-settings";
import { BullQueueAdmin } from "./admin/queues";
import { buildApp } from "./app";
import { createChecks } from "./checks";
import { ConsoleEmailSender } from "./email";

async function main() {
  let config;
  try {
    config = loadConfig();
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }

  const clock = createClock(config.pinnedClock);
  const { checks, close } = createChecks(config);
  const log = createLogger(config, "api");
  if (config.isProduction) {
    // The real email provider arrives in B11 (architecture.md §1); production must not run with the console sender.
    log.fatal("no email provider is configured for production yet (B11)");
    process.exit(1);
  }
  const database = createDb(config.databaseUrl, { applicationName: "contentbee-api" });
  // (AD2) The switches, languages and offers staff set in the admin area: a copy in memory, at most a few seconds old
  // (at once for a change made through this process). Read before the first request, so a switch that is off holds.
  const settings = settingsReader(database.db, { onError: (err) => log.error({ err }, "product settings not read (the last ones stay)") });
  await settings.start();
  // Rate-limit store: fail fast per request instead of queueing when Redis is down (rate limits then skip, see app.ts).
  const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 1, connectTimeout: 2000, enableOfflineQueue: false });
  redis.on("error", () => {});
  const store = new S3ObjectStore(config.storage);
  // Local and staging set-up: make the bucket and let the web origin upload to it. Production's bucket (R2) is set up
  // once by the owner (infra/README.md), and the API's key there may not manage buckets.
  if (!config.isProduction) await store.ensureBucket([config.appOrigin]).catch((err) => log.warn({ err }, "could not set up the media bucket"));
  const scanner = scannerFrom({ clamavHost: config.clamav?.host, clamavPort: config.clamav?.port });
  // The publishing engine: the API starts work (publish now, retry, connect) and the worker runs it (queue in Redis);
  // the worker's live events reach browsers through this API's SSE stream (Redis pub/sub).
  const events = new RedisEventBus(new Redis(config.redisUrl, { lazyConnect: false }));
  const queue = new BullJobQueue({ connection: new Redis(config.redisUrl, { maxRetriesPerRequest: 1 }) });
  // The Telegram bot (B9): replies to the webhook, tells approvers about posts waiting, and is the engine's notifier
  // for what "publish now" and retries start here.
  const bot = config.telegram ? new Bot({ db: database.db, clock, client: new HttpBotClient(config.telegram.token), appOrigin: config.appOrigin, files: store, log, videoMaker: config.videoMaker }) : null;
  const publishing = engine({ db: database.db, clock, adapters: createAdapters({ now: () => clock.now().getTime(), real: realAdapters(config) }), events, queue, tokenKeys: config.tokenKeys, log, ...(bot ? { notifier: bot } : {}),
    // (AD2) posting from customers' browsers can be switched off in the admin area (BROWSER_ROUTE_ENABLED stays the bound)
    browser: { config: followSwitch(config.browser, "browser_posting", settings.current) } });
  // The AI (A1): routes start AI jobs on the `ai` queue (the worker runs them) and read photos inline, metered and
  // capped. AI_PROVIDER=off keeps the rule-based stand-ins.
  const aiQueue = new BullAiQueue({ connection: new Redis(config.redisUrl, { maxRetriesPerRequest: 1 }) });
  // (A7) The image engine: the cut-out service (Photoroom, or none), the scene service (library or OpenAI) and storage.
  const images = config.ai.images ? createImageEngine(config.ai.images, store) : null;
  // (A8) The video engine: the API only reads its music library and starts render jobs; the worker renders.
  const videos = config.ai.video ? createVideoEngine(config.ai.video, store) : null;
  const ai = createAi(config.ai, { db: database.db, clock, queue: aiQueue, events, notifier: bot, images, videos, files: store });
  log.info({ provider: config.ai.provider, writer: config.ai.models.writer, fast: config.ai.models.fast, imageEngine: config.imageEngine ? "on" : "off (own photos as uploaded)", cutout: config.ai.images?.cutout.provider ?? "off", scenes: config.ai.images?.scene.provider ?? "off", video: config.ai.video?.renderer ?? "off" }, ai ? "AI is on" : "AI is off (stand-ins answer)");
  // (A6 fix) The webhook answers at once and hands each update to the `telegram` queue; its worker runs in this process.
  // (B11a) Billing: the fake provider in development (a test checkout page, signed fake webhooks, no money moves);
  // a new owner adds a card (the free trial) before onboarding. BILLING_PROVIDER=off: no billing, no limits.
  const billing = config.billing.provider === "fake" ? { provider: new FakeBillingProvider({ db: database.db, clock, secret: config.billing.webhookSecret, appOrigin: config.appOrigin }), requireCard: true, devTools: config.billing.devTools } : null;
  log.info({ provider: config.billing.provider, devTools: config.billing.devTools }, billing ? "billing: fake provider (test payments only)" : "billing is off");
  const telegram = bot && config.telegram ? { bot, username: config.telegram.username, webhookSecret: config.telegram.webhookSecret, queue: { bull: { connection: new Redis(config.redisUrl, { maxRetriesPerRequest: null }) } } } : undefined;
  // (AD2) The admin's System page: the same queues the worker reads, on a connection that gives up quickly.
  const queueRedis = new Redis(config.redisUrl, { maxRetriesPerRequest: 1, connectTimeout: 2000 });
  queueRedis.on("error", () => {});
  const queues = new BullQueueAdmin({ connection: queueRedis });
  const app = await buildApp({ config, clock, checks, core: { db: database.db, email: new ConsoleEmailSender(log), redis, store, scanner, engine: publishing, ai, aiCaps: config.ai.caps, videoMaker: config.videoMaker, imageEngine: config.imageEngine, trendCheckFast: !!config.ai.trendCheckFast, billing, ...(telegram ? { telegram } : {}),
    system: { settings, bounds: { browser_posting: config.browser.enabled, weekly_research: config.ai.researchAutorun }, queues },
    // (X1) the browser route's gateway hears the worker's "a job is waiting" on its own Redis connection
    browser: { sub: new Redis(config.redisUrl, { lazyConnect: false }) } } });
  app.log.info({ defaultRoute: config.browser.defaultRoute, browserRoute: publishing.browser?.config.enabled ? "on" : "switched off", minExtension: config.browser.minExtensionVersion }, "publishing routes");
  app.log.info({ google: config.google ? "on" : "off" }, config.google ? "Google sign-in is on" : "Google sign-in is off (no GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET)");
  if (config.pinnedClock) app.log.warn({ pinned: config.pinnedClock }, "the clock is pinned (never use this in production)");

  // Stop taking requests, finish the ones in flight, then close connections.
  let stopping = false;
  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    app.log.info({ signal }, "shutting down");
    try {
      await app.close();
      settings.stop();
      await queues.close();
      await close();
      await Promise.allSettled([database.close(), redis.quit(), queue.close(), aiQueue.close(), events.close(), queueRedis.quit()]);
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, "error while shutting down");
      process.exit(1);
    }
  };
  process.on("SIGTERM", () => void stop("SIGTERM"));
  process.on("SIGINT", () => void stop("SIGINT"));

  try {
    await app.listen({ host: config.api.host, port: config.api.port });
  } catch (err) {
    createLogger(config, "api").fatal({ err }, "could not start");
    process.exit(1);
  }
}

void main();
