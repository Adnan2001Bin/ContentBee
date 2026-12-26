/* The Fastify app. `buildApp` takes its dependencies (config, clock, checks, and from B3 the database, auth and email)
   so tests can pass fakes and call `app.inject`. Without `core` only /health and /ready exist (B1 tests, smoke checks). */
import type { AiRuntime } from "@contentbee/ai";
import { startSuggestions } from "@contentbee/ai";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { serializerCompiler, validatorCompiler } from "@fastify/type-provider-zod";
import type { Redis } from "ioredis";
import { loggerOptions, setImageEngine, uuidv7, type Clock, type Config } from "@contentbee/config";
import type { Db, SettingsReader } from "@contentbee/db";
import { noScanner, type ObjectStore, type Scanner } from "@contentbee/media";
import type { Engine } from "@contentbee/engine";
import type { Bot } from "@contentbee/telegram";
import { routes, type RouteDef } from "@contentbee/shared/contract";
import { createAuth, type Auth } from "./auth/better-auth";
import { authRoutes } from "./auth/routes";
import type { Checks } from "./checks";
import { brandedEmail, type EmailSender } from "./email";
import { errorHandler, HttpError, notFoundHandler } from "./errors";
import { registerContract, type Handlers } from "./plugins/contract";
import { registerAdmin } from "./admin/plugin";
import type { QueueAdmin } from "./admin/queues";
import { adminRepo, settingsReader, withSystem } from "@contentbee/db";
import type { ServerFlagId, SwitchId } from "@contentbee/shared/rules/system-settings";
import { csrfGuard } from "./plugins/csrf";
import { b3Handlers } from "./routes/b3";
import { b4Handlers } from "./routes/b4";
import { b5Handlers } from "./routes/b5";
import { b6Handlers } from "./routes/b6";
import { b7Handlers } from "./routes/b7";
import { b9Handlers } from "./routes/b9";
import { b10Handlers } from "./routes/b10";
import { a1Handlers } from "./routes/a1";
import { x1Handlers } from "./routes/x1";
import { r1Handlers } from "./routes/r1";
import { r4Handlers } from "./routes/r4";
import { BrowserGateway } from "./browser/gateway";
import { extensionRoutes } from "./browser/routes";
import { eventRoutes } from "./routes/events";
import { metaWebhookRoutes } from "./routes/meta-webhooks";
import { telegramWebhookRoutes } from "./telegram/webhook";
import { BullTelegramQueue, MemoryTelegramQueue, processUpdate, startTelegramWorker, type TelegramQueue } from "./telegram/queue";
import type { ConnectionOptions } from "bullmq";
import { healthRoutes } from "./routes/health";
import { b11Handlers, DEV_BILLING_ROUTES, FAKE_BILLING_ROUTES } from "./routes/b11";
import { billingWebhookRoutes, fakeDeliver, type ApiBilling } from "./services/billing";
import { FakeBillingProvider } from "@contentbee/billing";
import { acceptInviteOnSignIn, inviteEmail, inviteWorkspace, onUserCreated } from "./services/provision";
import type { ServiceDeps } from "./services/common";

/** (I1) The image engine's routes: registered only with IMAGE_ENGINE_ENABLED. */
export const IMAGE_ENGINE_ROUTES = new Set(["posts.newImage", "posts.rerenderImage", "products.photoCutout", "products.setCutoutChoice"]);

export type CoreDeps = {
  db: Db;
  email: EmailSender;
  /** Object storage for media (S3 API; MemoryObjectStore in tests). */
  store: ObjectStore;
  /** Virus scan for videos (ClamAV); off by default. */
  scanner?: Scanner;
  /** Rate-limit store shared by every API instance. Without it (unit tests) the limits are kept in memory. */
  redis?: Redis;
  /** The publishing engine (B7): the server's platform adapters, token keys, the queue the worker reads and the live
   *  events bus. The API only starts work (publish now, retry, connect); the worker runs it. */
  engine: Engine;
  /** The Telegram bot (B9): its outgoing side (also the engine's notifier), the bot's username and the webhook secret.
   *  Without it Telegram is off (linking says so; the webhook answers not_found). */
  telegram?: {
    bot: Bot;
    username: string;
    webhookSecret: string;
    /** (A6 fix) Where updates go after the webhook's quick answer: the `telegram` BullMQ queue (its worker runs in this
     *  process), a MemoryTelegramQueue a test runs by hand, or none (the update runs inside the request: tests). */
    queue?: { bull: { connection: ConnectionOptions; prefix?: string } } | MemoryTelegramQueue;
  };
  /** (A1) The AI runtime (null/absent: AI off, the stand-ins answer) and the caps shown on the usage page. */
  ai?: AiRuntime | null;
  aiCaps?: { monthlyUsd: number; dailyUsd: number; globalMonthlyUsd: number };
  /** (CI e2e) The sign-in/sign-up limit per IP + email (default 10 per 10 minutes). Only the e2e test server raises
   *  it; never in production (buildApp refuses). */
  authLimitMax?: number;
  /** (CI e2e) The global per-IP limit (default 600 a minute): the e2e web server proxies every browser call from one IP. */
  globalLimitMax?: number;
  /** (V1) VIDEO_MAKER_ENABLED: the video maker's routes (`video.*`) exist only when it is on; off (the default), they
   *  answer not_found like any unknown route. */
  videoMaker?: boolean;
  /** (I1) IMAGE_ENGINE_ENABLED: the image engine's routes ("New image", "Re-render", the cut-out check and choice)
   *  exist only when it is on; off (the default), they answer not_found and posts use the owner's own photos. Also
   *  sets the process switch (`setImageEngine`) the gate, the engine and the bot read. */
  imageEngine?: boolean;
  /** (R3) TREND_CHECK_FAST: a trend-check window every 15 minutes (dev tests only). */
  trendCheckFast?: boolean;
  /** (X1) The browser route's gateway: a dedicated Redis connection for the worker's wake-ups (none: this process's own
   *  wake-ups and a 1-second loop), and the loop's period (tests shorten it). */
  browser?: { sub?: Redis | null; dispatchMs?: number; pairLimitMax?: number };
  /** (B11a) Billing: the provider, whether a new owner adds a card before onboarding, and the dev test tools. */
  billing?: ApiBilling | null;
  /** (AD2) The product-wide settings staff change in the admin area. `settings`: the process's copy (left out: read from
   *  the database each time). `bounds`: what the environment allows for each switch. `flags`: the parts set on the server
   *  only (the Settings page shows them). `queues`: the job queues behind the System page. */
  system?: { settings?: SettingsReader; bounds?: Partial<Record<SwitchId, boolean>>; flags?: Partial<Record<ServerFlagId, boolean>>; queues?: QueueAdmin | null };
  /** Extra handlers and routes (tests register a probe route this way). */
  extra?: { routes: readonly RouteDef[]; handlers: Handlers };
};

export type AppDeps = {
  config: Pick<Config, "env" | "logLevel"> & Partial<Pick<Config, "appOrigin" | "authSecret" | "meta" | "publicMediaStream" | "google">>;
  clock: Clock;
  checks: Checks;
  core?: CoreDeps;
};

export type App = FastifyInstance & { auth?: Auth };

export async function buildApp(deps: AppDeps): Promise<App> {
  const app: App = Fastify({
    logger: loggerOptions(deps.config, "api"),
    // We always make our own request id (the header is not trusted), and send it back for support.
    genReqId: () => uuidv7(deps.clock),
    bodyLimit: 1_048_576,
    // Only Caddy (or the Next dev proxy) talks to the API; it sets X-Forwarded-For (security.md §5).
    trustProxy: deps.config.env === "production" ? true : "127.0.0.1,::1",
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler(notFoundHandler);

  app.addHook("onSend", async (req, reply) => {
    reply.header("x-request-id", req.id);
    reply.header("x-content-type-options", "nosniff");
    // Media redirects set their own (private, short); everything else is never cached.
    if (!reply.hasHeader("cache-control")) reply.header("cache-control", "no-store");
  });

  const startedAt = deps.clock.now().getTime();
  await app.register(healthRoutes, { checks: deps.checks, startedAt, now: () => deps.clock.now().getTime() });

  if (deps.core) await registerCore(app, deps, deps.core);
  return app;
}

async function registerCore(app: App, deps: AppDeps, core: CoreDeps) {
  const appOrigin = deps.config.appOrigin;
  const secret = deps.config.authSecret;
  if (!appOrigin || !secret) throw new Error("buildApp: the core API needs config.appOrigin and config.authSecret");

  // Rate limits (security.md §5): 600 a minute per IP by default; auth and email routes set stricter ones.
  await app.register(rateLimit, {
    global: true,
    max: core.globalLimitMax && deps.config.env !== "production" ? core.globalLimitMax : 600,
    timeWindow: "1 minute",
    hook: "preHandler", // after the body is parsed, so auth limits can key on the email
    ...(core.redis ? { redis: core.redis, nameSpace: "cb-rl-", skipOnError: true } : {}),
    allowList: (req: FastifyRequest) => req.url === "/health" || req.url === "/ready",
    errorResponseBuilder: () => new HttpError("rate_limited", "Too many tries. Wait a little and try again."),
  });

  await csrfGuard(app, { appOrigin });

  const email = brandedEmail(core.email, appOrigin);
  const services: ServiceDeps = { db: core.db, clock: deps.clock, email, appOrigin, store: core.store, scanner: core.scanner ?? noScanner, engine: core.engine, publicMediaStream: !!deps.config.publicMediaStream, bot: core.telegram?.bot ?? null, telegram: core.telegram ? { username: core.telegram.username, webhookSecret: core.telegram.webhookSecret } : null, ai: core.ai ?? null, ...(core.aiCaps ? { aiCaps: core.aiCaps } : {}), videoMaker: !!core.videoMaker, imageEngine: !!core.imageEngine, trendCheckFast: !!core.trendCheckFast, billing: core.billing ?? null, settings: core.system?.settings ?? settingsReader(core.db, { ttlMs: 0 }), switchBounds: core.system?.bounds ?? {} };
  if (core.billing?.devTools && deps.config.env === "production") throw new Error("buildApp: the billing test tools are never on in production");
  // (B11a) the fake provider delivers its webhooks straight to this API's handler
  if (core.billing?.provider instanceof FakeBillingProvider && !core.billing.provider.deliver) core.billing.provider.deliver = fakeDeliver(services);
  setImageEngine(!!core.imageEngine);
  // (X1) The browser route: the extension's socket gateway, when the engine has the browser route configured.
  if (core.engine.browser) {
    // (R4) new comments get their suggested replies: the AI job with the AI on, code's rules at once otherwise
    const onComments = (workspaceId: string, ids: string[]) => startSuggestions({ db: core.db, clock: deps.clock, rt: core.ai ?? null, notifier: core.telegram?.bot ?? null, events: core.engine.events }, workspaceId, ids);
    const gateway = new BrowserGateway({ db: core.db, engine: core.engine, config: core.engine.browser.config, log: app.log, sub: core.browser?.sub ?? null, onComments, ...(core.browser?.dispatchMs ? { dispatchMs: core.browser.dispatchMs } : {}) });
    services.browserGateway = gateway;
    if (!core.engine.browser.wake) core.engine.browser.wake = () => gateway.wake();
    await gateway.start();
    app.addHook("onClose", async () => gateway.close());
  }
  // (G1) Google sign-in only with GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET
  const google = deps.config.google ?? null;
  const auth = createAuth({
    db: core.db, appOrigin, secret, email, google,
    onUserCreated: (user, hints) => onUserCreated(services, user, hints),
    inviteEmail: (token) => inviteEmail(services, token),
    onInviteSignIn: (userId, token) => acceptInviteOnSignIn(services, userId, token),
    // (AD1) a person suspended by staff gets no session, whatever the way in
    isSuspended: (userId) => withSystem(core.db, (s) => adminRepo.isSuspended(s, userId)),
  });
  app.auth = auth;
  if (core.authLimitMax && deps.config.env === "production") throw new Error("buildApp: the auth rate limit is never raised in production");
  await authRoutes(app, {
    auth, appOrigin, google: !!google, inviteWorkspace: (token) => inviteWorkspace(services, token), ...(core.authLimitMax ? { strictMax: core.authLimitMax } : {}),
    // (AD1) a staff member's session that passed the two-step code at sign-in counts as verified for the admin area
    onTwoFactorVerified: async (token, userId) => {
      await withSystem(core.db, async (s) => {
        const st = await adminRepo.staffFor(s, userId);
        const sessionId = st && !st.disabledAt ? await adminRepo.sessionIdByToken(s, token) : null;
        if (sessionId) await adminRepo.markVerified(s, sessionId, userId, deps.clock.now());
      });
    },
  });
  // (AD1) the admin dashboard's API: staff only (a session, staff, two-step login, one permission per route)
  const flags = { billing_provider: !!core.billing, ai_provider: !!core.ai, google_sign_in: !!google, telegram: !!core.telegram, meta_app: !!deps.config.meta, image_engine: !!core.imageEngine, video_maker: !!core.videoMaker, ...core.system?.flags };
  await registerAdmin(app, { db: core.db, auth, clock: deps.clock, services, queues: core.system?.queues ?? null, flags });

  const handlers: Handlers = { ...b3Handlers(services), ...b4Handlers(services), ...b5Handlers(services), ...b6Handlers(services), ...b7Handlers(services), ...b9Handlers(services), ...b10Handlers(services), ...a1Handlers(services), ...x1Handlers(services), ...r1Handlers(services), ...r4Handlers(services), ...b11Handlers(services), ...(core.extra?.handlers ?? {}) };
  // (V1) the video maker is off by default: its routes aren't registered (not_found), so nothing can start a video
  // (I1) the image engine is off by default: its routes aren't registered either
  // (B11a) the fake checkout's routes only with the fake provider; the test tools only with BILLING_DEV_TOOLS
  const fakeOn = core.billing?.provider instanceof FakeBillingProvider;
  const off = (r: RouteDef) =>
    (!core.videoMaker && r.area === "video") || (!core.imageEngine && IMAGE_ENGINE_ROUTES.has(r.id)) || (!fakeOn && FAKE_BILLING_ROUTES.has(r.id)) || ((!fakeOn || !core.billing?.devTools) && DEV_BILLING_ROUTES.has(r.id));
  const live = routes.filter((r) => !off(r));
  for (const r of routes) if (off(r)) delete handlers[r.id];
  await registerContract(app, { db: core.db, auth, clock: deps.clock, routes: [...live, ...(core.extra?.routes ?? [])], billing: !!core.billing }, handlers);
  await billingWebhookRoutes(app, services);
  await eventRoutes(app, { db: core.db, auth, events: core.engine.events });
  await metaWebhookRoutes(app, { services, appSecret: deps.config.meta?.appSecret ?? null });
  if (services.browserGateway) await extensionRoutes(app, { services, gateway: services.browserGateway, minVersion: core.engine.browser!.config.minExtensionVersion, ...(core.browser?.pairLimitMax && deps.config.env !== "production" ? { pairLimit: core.browser.pairLimitMax } : {}) });
  await telegramWebhookRoutes(app, { services, queue: telegramQueue(app, services, core.telegram?.queue) });
}

/** (A6 fix) The Telegram queue for the webhook and, with BullMQ, its worker in this process (closed with the app). */
function telegramQueue(app: FastifyInstance, services: ServiceDeps, q: NonNullable<CoreDeps["telegram"]>["queue"]): TelegramQueue | null {
  const bot = services.bot;
  if (!bot || !q) return null;
  if (q instanceof MemoryTelegramQueue) {
    q.bind((id, final) => processUpdate(services, bot, id, { final, log: app.log }));
    return q;
  }
  const queue = new BullTelegramQueue(q.bull);
  const worker = startTelegramWorker(services, bot, queue, { ...q.bull, log: app.log });
  app.addHook("onClose", async () => {
    await worker.close();
    await queue.close();
  });
  return queue;
}
