/* The background worker (jobs.md §2–§3): BullMQ workers for publishing (5 at a time, one per account), metrics, the
   scheduler tick (30 s) and the reaper (60 s), daily token health (03:00 UTC), hourly maintenance (media cleanup, old
   Telegram update ids, and (A2) Autopilot's captions for idea posts due within 48 hours) and, with a Telegram bot configured, the reports tick (15 min) and Telegram notices. Postgres is
   the source of truth; Redis only carries hand-offs, so losing Redis loses nothing (the tick hands queued jobs over
   again). Stop: running jobs finish (up to 90 s); a job cut off after that is picked up again through its lease.
   (A8 fix) AI jobs hold a lease too: a stalled one is taken over by its retry; the AI sweep (every minute) fails the
   ones no retry took over, so nothing waits forever. */
import { Redis } from "ioredis";
import { BullAiQueue, createAi, createImageEngine, createVideoEngine, learnSweep, prewriteSweep, startAiWorker, sweepStaleRuns, weeklyTick, type AiJobLog, type AutoPlanResult, type TrendCheckSweepResult } from "@contentbee/ai";
import { createClock, createLogger, setImageEngine, type Config } from "@contentbee/config";
import { adminBusinessRepo, createDb, settingsReader, systemRepo, withSystem } from "@contentbee/db";
import { BullJobQueue, createAdapters, engine, RedisEventBus, RedisRateGate, rhythmSweep, startWorkers, type RunningWorkers } from "@contentbee/engine";
import { cleanupMedia, createMediaLinks, S3ObjectStore } from "@contentbee/media";
import { realAdapters } from "@contentbee/platforms-server";
import { Bot, HttpBotClient, reportsTick } from "@contentbee/telegram";
import { consoleMailer, FakeBillingProvider, handleWebhook, sweep as billingSweep, type BillingDeps } from "@contentbee/billing";
import type { AiCostAlert } from "@contentbee/shared/rules/ai-usage";
import { followSwitch, switchOn } from "@contentbee/shared/rules/system-settings";

export type WorkerHandle = { ready: Promise<void>; stop: () => Promise<void> };

export const MAINTENANCE_EVERY_MS = 60 * 60_000;
/** (A8 fix) How often AI jobs whose worker died are looked for (and once at start). */
export const AI_SWEEP_EVERY_MS = 60_000;

/** One line per finished AI job; a video job says how it was made, how long it took and how big it is. */
export function aiJobLine(l: AiJobLog): { level: "info" | "warn" | "debug"; fields: Record<string, unknown>; msg: string } {
  const base = { task: l.task, runId: l.runId, workspaceId: l.workspaceId, outcome: l.outcome, ms: l.ms, try: l.try };
  if (l.task === "video.render") {
    const o = (l.output ?? {}) as { renderer?: string; fallback?: string | null; check?: string; seconds?: number; bytes?: number; renderMs?: number };
    return { level: l.outcome === "done" ? "info" : "warn", fields: { ...base, renderer: o.renderer, fallback: o.fallback ?? null, check: o.check, seconds: o.seconds, mb: o.bytes ? Math.round((o.bytes / 1048576) * 10) / 10 : undefined, renderMs: o.renderMs, ...(l.error ? { error: l.error } : {}) }, msg: "video job" };
  }
  // (AWP) the weekly research job starts next week's automatic plan when it ends: its line says what happened (and why a
  // plan was skipped)
  const auto = l.task === "research.run" ? ((l.output ?? {}) as { autoPlan?: AutoPlanResult | null }).autoPlan : null;
  if (auto) return { level: auto.outcome === "failed" ? "warn" : "info", fields: { ...base, autoPlan: auto.outcome, ...(auto.week ? { week: auto.week } : {}), ...(auto.skip ? { skip: auto.skip } : {}), ...(auto.why ? { why: auto.why } : {}), ...(auto.jobId ? { planJobId: auto.jobId } : {}) }, msg: "weekly research done, automatic weekly plan " + (auto.outcome === "skipped" ? `skipped: ${auto.why}` : auto.outcome) };
  return { level: l.outcome === "failed" || l.outcome === "retry" ? "warn" : "debug", fields: { ...base, ...(l.error ? { error: l.error } : {}) }, msg: "ai job" };
}
/** (AWP) One log line per workspace's automatic weekly plan. A skip is logged (with why) once per workspace, week and
 *  reason at info; the same skip on later hourly sweeps goes to debug. `seen` keeps what was logged. */
export function autoPlanLine(r: AutoPlanResult, seen: Map<string, string>): { level: "info" | "warn" | "debug"; fields: Record<string, unknown>; msg: string } {
  const fields = { workspaceId: r.workspaceId, week: r.week, outcome: r.outcome, ...(r.skip ? { skip: r.skip } : {}), ...(r.jobId ? { jobId: r.jobId } : {}), ...(r.count !== undefined ? { count: r.count } : {}) };
  if (r.outcome === "failed") return { level: "warn", fields: { ...fields, error: r.why }, msg: "automatic weekly plan failed" };
  if (r.outcome !== "skipped") return { level: "info", fields, msg: r.outcome === "started" ? "automatic weekly plan started" : "automatic weekly plan made" };
  const key = `${r.week}:${r.skip}`;
  const first = seen.get(r.workspaceId) !== key;
  seen.set(r.workspaceId, key);
  return { level: first ? "info" : "debug", fields, msg: `automatic weekly plan skipped: ${r.why}` };
}

/** (R3) One log line per workspace's trend check: started (AI job), done (code's check: suggested or why not), failed. */
export function trendCheckLine(r: TrendCheckSweepResult): { level: "info" | "warn"; fields: Record<string, unknown>; msg: string } {
  const fields = { workspaceId: r.workspaceId, window: r.window, outcome: r.outcome, ...(r.jobId ? { jobId: r.jobId } : {}), ...(r.result ? { result: r.result.outcome, ...(r.result.skip ? { skip: r.result.skip } : {}), ...(r.result.postId ? { postId: r.result.postId } : {}) } : {}) };
  if (r.outcome === "failed") return { level: "warn", fields: { ...fields, error: r.why }, msg: "trend check failed" };
  if (r.outcome === "started") return { level: "info", fields, msg: "trend check started" };
  return { level: "info", fields, msg: r.result?.outcome === "suggested" ? "trend check suggested an extra post for approval" : `trend check: no extra post (${r.result?.text ?? ""})` };
}

/** (AD2) The warning when a day's AI cost passed an alert (the admin Settings page): once per day and scope, null after
 *  that. `seen` keeps what was logged; it forgets the days before. */
export function aiCostLine(a: AiCostAlert, seen: Set<string>): { fields: Record<string, unknown>; msg: string } | null {
  for (const k of seen) if (!k.startsWith(a.day)) seen.delete(k);
  const key = `${a.day}:${a.workspaceId ?? "total"}`;
  if (seen.has(key)) return null;
  seen.add(key);
  return {
    fields: { day: a.day, scope: a.scope, ...(a.workspaceId ? { workspaceId: a.workspaceId } : {}), spentUsd: Math.round(a.spentUsd * 100) / 100, limitUsd: a.limitUsd },
    msg: a.scope === "total" ? "AI cost alert: today's total passed the daily alert" : "AI cost alert: a workspace passed the daily alert",
  };
}

/** How long a stop waits for running jobs before giving up on them (their leases bring them back). */
export const STOP_GRACE_MS = 90_000;

export function startWorker(config: Config): WorkerHandle {
  const log = createLogger(config, "worker");
  const clock = createClock(config.pinnedClock);
  // (I1) the image engine is off by default: the gate, the engine and the bot use the owner's photos as uploaded
  setImageEngine(config.imageEngine);
  // Workspace work runs as cb_app under RLS; the cross-workspace reads (due posts, leases, tokens, cleanup) as cb_system.
  const app = createDb(config.databaseUrl, { max: 8, applicationName: "contentbee-worker" });
  const system = createDb(config.databaseSystemUrl, { max: 3, applicationName: "contentbee-worker-system" });
  // (AD2) the switches and alerts staff set in the admin area: a copy in memory, at most a few seconds old
  const settings = settingsReader(system.db, { onError: (err) => log.error({ err }, "product settings not read (the last ones stay)") });
  const store = new S3ObjectStore(config.storage);
  // BullMQ needs maxRetriesPerRequest: null on its blocking connections.
  const connection = new Redis(config.redisUrl, { maxRetriesPerRequest: null, lazyConnect: true });
  const events = new RedisEventBus(new Redis(config.redisUrl, { lazyConnect: true }));
  const queue = new BullJobQueue({ connection });
  const rateRedis = new Redis(config.redisUrl, { lazyConnect: true });
  const wakeRedis = new Redis(config.redisUrl, { lazyConnect: true });
  const bot = config.telegram ? new Bot({ db: app.db, clock, client: new HttpBotClient(config.telegram.token), appOrigin: config.appOrigin, files: store, log, videoMaker: config.videoMaker }) : null;
  const e = engine({
    db: app.db,
    systemDb: system.db,
    clock,
    adapters: createAdapters({ now: () => clock.now().getTime(), real: realAdapters(config) }),
    events,
    queue,
    tokenKeys: config.tokenKeys,
    rate: new RedisRateGate(rateRedis),
    // (I1) with the image engine off, photos go to the platform exactly as uploaded (byte for byte)
    media: createMediaLinks({ db: app.db, store, clock, appOrigin: config.appOrigin }, { asUploaded: !config.imageEngine }),
    ...(bot ? { notifier: bot } : {}),
    // (X1) the browser route: a browser job written here wakes the API's socket gateway at once
    // (AD2) posting from customers' browsers can be switched off in the admin area (config.browser.enabled stays the bound)
    browser: { config: followSwitch(config.browser, "browser_posting", settings.current), wake: () => void wakeRedis.publish("cb:browser:wake", "1").catch(() => {}) },
    log,
  });
  log.info({ realPlatforms: realAdapters(config).map((a) => a.manifest.id) }, "platform adapters");

  // The AI jobs (A1): the `ai` queue, 4 at a time, at most 2 per workspace. Off when AI_PROVIDER is off.
  const aiQueue = new BullAiQueue({ connection });
  // (A7) The image engine runs image jobs here (cut-outs cached in storage next to their photos).
  // (A8) The video engine renders here (Remotion in headless Chrome, FFmpeg when it fails), one render at a time.
  const videos = config.ai.video ? createVideoEngine(config.ai.video, store) : null;
  const ai = createAi(config.ai, { db: app.db, clock, queue: aiQueue, events, notifier: bot, images: config.ai.images ? createImageEngine(config.ai.images, store) : null, videos, files: store });
  let aiWorker: ReturnType<typeof startAiWorker> | null = null;
  let aiSweep: ReturnType<typeof setInterval> | null = null;
  const sweep = async () => {
    if (!ai) return;
    const r = await sweepStaleRuns(ai, system.db).catch((err: unknown) => (log.error({ err }, "ai sweep failed"), { failed: 0 }));
    if (r.failed) log.warn({ ...r }, "ai jobs whose worker stopped were failed");
  };

  // (B11a) Billing's hourly sweep: the fake provider's own clock (charges at a trial's end and at renewals, retries),
  // the trial reminders (3 days and 1 day before the first charge) and read-only after a plan ends. Emails go to the
  // log here (the real sender is B12's). BILLING_PROVIDER=off: nothing.
  const billingProvider = config.billing.provider === "fake" ? new FakeBillingProvider({ db: system.db, clock, secret: config.billing.webhookSecret, appOrigin: config.appOrigin }) : null;
  const billing: BillingDeps | null = billingProvider ? { db: app.db, systemDb: system.db, clock, provider: billingProvider, appOrigin: config.appOrigin, notifier: bot, events, mailer: consoleMailer(log), log } : null;
  if (billingProvider && billing) billingProvider.deliver = async (raw, headers) => void (await handleWebhook(billing, raw, headers));

  const autoPlanSeen = new Map<string, string>();
  const costSeen = new Set<string>();
  let running: RunningWorkers | null = null;
  const ready = (async () => {
    // before the first job: a switch that is off must hold from the start
    await settings.start();
    running = await startWorkers(e, { connection }, {
      maintenance: {
        everyMs: MAINTENANCE_EVERY_MS,
        run: async () => {
          log.info({ ...(await cleanupMedia({ db: system.db, store, clock })) }, "media cleanup done");
          if (billing) {
            const b = await billingSweep(billing).catch((err: unknown) => (log.error({ err }, "billing sweep failed"), null));
            if (b && (b.provider || b.reminders || b.readOnly)) log.info({ ...b }, "billing sweep");
          }
          const pruned = await withSystem(system.db, (s) => systemRepo.pruneTelegramUpdates(s, new Date(clock.now().getTime() - 7 * 864e5)));
          if (pruned) log.info({ pruned }, "old telegram update ids removed");
          // (R4) comments and their suggestions are kept 30 days at most
          const comments = await withSystem(system.db, (s) => systemRepo.pruneComments(s, clock.now()));
          if (comments) log.info({ comments }, "old comments removed");
          // (AD2) the AI cost alerts of the admin Settings page: a warning in the log once per day and scope
          const spent = await withSystem(system.db, async (s) => adminBusinessRepo.aiToday(s, (await settings.get()).aiAlerts, clock.now())).catch((err: unknown) => (log.error({ err }, "AI cost alert check failed"), null));
          for (const a of spent?.alerts ?? []) {
            const line = aiCostLine(a, costSeen);
            if (line) log.warn(line.fields, line.msg);
          }
          // A2 + R0: idea posts due in the next 48 hours are written ahead (Autopilot: its own rules; Approval mode: sent
          // for approval as finished posts).
          if (ai) log.info({ ...(await prewriteSweep(ai, system.db).catch((err: unknown) => (log.error({ err }, "prewrite failed"), { started: 0 }))) }, "prewrite");
          // A4: the weekly research on each region's week-start day (the simple version when the AI is off), then (AWP)
          // next week's automatic plan where the research is done (the AI's research job also starts it when it ends).
          // A4 fix: AI_RESEARCH_AUTORUN (default on in production only) so a local worker never spends AI money by itself:
          // with the AI on and autorun off, neither runs. (AD2) Staff can switch it off in the admin area too.
          const autorun = switchOn(await settings.get(), "weekly_research", config.ai.researchAutorun);
          const weekly = await weeklyTick({ ai, db: app.db, systemDb: system.db, clock, notifier: bot, autorun, trendCheckFast: !!config.ai.trendCheckFast });
          if ("off" in weekly.research) log.debug("weekly research and plan: off (AI_RESEARCH_AUTORUN, or the switch in the admin area)");
          else if (weekly.research.error) log.error({ err: weekly.research.error }, "weekly research failed");
          else log.info({ ...weekly.research }, ai ? "weekly research" : "weekly research (simple)");
          // A9: the learning loop for workspaces with new edits and rejections or unexplained insights (with the AI on,
          // only with AI_RESEARCH_AUTORUN; code's rules otherwise)
          const learned = await learnSweep({ db: app.db, systemDb: system.db, clock, rt: ai, autorun }).catch((err: unknown) => (log.error({ err }, "learning sweep failed"), null));
          if (learned && !learned.off && learned.started) log.info({ ...learned }, "learning sweep");
          // (R4) the reach playbook's rhythm warning (at most once a week per workspace)
          const rhythm = await rhythmSweep(e).catch((err: unknown) => (log.error({ err }, "rhythm sweep failed"), null));
          if (rhythm?.warned) log.info({ ...rhythm }, "posting rhythm warnings");
          // (R3) the twice-weekly trend check: one line per workspace whose window was due
          if ("error" in weekly.trendChecks) log.error({ err: weekly.trendChecks.error }, "trend check sweep failed");
          else if (Array.isArray(weekly.trendChecks)) for (const r of weekly.trendChecks) {
            const line = trendCheckLine(r);
            log[line.level](line.fields, line.msg);
          }
          if ("error" in weekly.plans) log.error({ err: weekly.plans.error }, "automatic weekly plan sweep failed");
          else if (Array.isArray(weekly.plans))
            for (const r of weekly.plans) {
              const line = autoPlanLine(r, autoPlanSeen);
              log[line.level](line.fields, line.msg);
            }
        },
      },
      ...(bot ? { reports: { run: async () => log.info({ ...(await reportsTick(bot)) }, "telegram reports tick") } } : {}),
    });
    if (ai) {
      aiWorker = startAiWorker(ai, {
        connection,
        onJob: (l) => {
          const line = aiJobLine(l);
          log[line.level](line.fields, line.msg);
        },
      });
      void sweep();
      aiSweep = setInterval(() => void sweep(), AI_SWEEP_EVERY_MS);
      aiSweep.unref?.();
    }
    log.info({ now: clock.now().toISOString(), ai: ai ? config.ai.provider : "off", researchAutorun: config.ai.researchAutorun, video: videos ? config.ai.video?.renderer : "off", music: videos?.music.length ?? 0 }, "worker started");
  })();
  ready.catch((err) => log.error({ err }, "worker could not start"));

  return {
    ready,
    stop: async () => {
      await ready.catch(() => {});
      if (aiSweep) clearInterval(aiSweep);
      settings.stop();
      const r = running as RunningWorkers | null;
      await Promise.race([Promise.all([r?.close() ?? Promise.resolve(), (aiWorker as ReturnType<typeof startAiWorker> | null)?.close() ?? Promise.resolve()]), new Promise((res) => setTimeout(res, STOP_GRACE_MS))]);
      await aiQueue.close().catch(() => {});
      await Promise.allSettled([events.close(), app.close(), system.close()]);
      connection.disconnect();
      rateRedis.disconnect();
      wakeRedis.disconnect();
      log.info("worker stopped");
    },
  };
}
