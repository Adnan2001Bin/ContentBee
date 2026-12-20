/* The background worker (jobs.md §2–§3): BullMQ workers for publishing (5 at a time, one per account), metrics, the
   scheduler tick (30 s) and the reaper (60 s), daily token health (03:00 UTC), hourly maintenance (media cleanup, old
   Telegram update ids, and (A2) Autopilot's captions for idea posts due within 48 hours) and, with a Telegram bot configured, the reports tick (15 min) and Telegram notices. Postgres is
   the source of truth; Redis only carries hand-offs, so losing Redis loses nothing (the tick hands queued jobs over
   again). Stop: running jobs finish (up to 90 s); a job cut off after that is picked up again through its lease.
   (A8 fix) AI jobs hold a lease too: a stalled one is taken over by its retry; the AI sweep (every minute) fails the
   ones no retry took over, so nothing waits forever. */
import { Redis } from "ioredis";
import { BullAiQueue, createAi, createImageEngine, createVideoEngine, prewriteSweep, researchSweep, researchSweepOff, startAiWorker, sweepStaleRuns, type AiJobLog } from "@contentbee/ai";
import { createClock, createLogger, type Config } from "@contentbee/config";
import { createDb, systemRepo, withSystem } from "@contentbee/db";
import { BullJobQueue, createAdapters, engine, RedisEventBus, RedisRateGate, startWorkers, type RunningWorkers } from "@contentbee/engine";
import { cleanupMedia, createMediaLinks, S3ObjectStore } from "@contentbee/media";
import { realAdapters } from "@contentbee/platforms-server";
import { Bot, HttpBotClient, reportsTick } from "@contentbee/telegram";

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
  return { level: l.outcome === "failed" || l.outcome === "retry" ? "warn" : "debug", fields: { ...base, ...(l.error ? { error: l.error } : {}) }, msg: "ai job" };
}
/** How long a stop waits for running jobs before giving up on them (their leases bring them back). */
export const STOP_GRACE_MS = 90_000;

export function startWorker(config: Config): WorkerHandle {
  const log = createLogger(config, "worker");
  const clock = createClock(config.pinnedClock);
  // Workspace work runs as cb_app under RLS; the cross-workspace reads (due posts, leases, tokens, cleanup) as cb_system.
  const app = createDb(config.databaseUrl, { max: 8, applicationName: "contentbee-worker" });
  const system = createDb(config.databaseSystemUrl, { max: 3, applicationName: "contentbee-worker-system" });
  const store = new S3ObjectStore(config.storage);
  // BullMQ needs maxRetriesPerRequest: null on its blocking connections.
  const connection = new Redis(config.redisUrl, { maxRetriesPerRequest: null, lazyConnect: true });
  const events = new RedisEventBus(new Redis(config.redisUrl, { lazyConnect: true }));
  const queue = new BullJobQueue({ connection });
  const rateRedis = new Redis(config.redisUrl, { lazyConnect: true });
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
    media: createMediaLinks({ db: app.db, store, clock, appOrigin: config.appOrigin }),
    ...(bot ? { notifier: bot } : {}),
    log,
  });
  log.info({ realPlatforms: realAdapters(config).map((a) => a.manifest.id) }, "platform adapters");

  // The AI jobs (A1): the `ai` queue, 4 at a time, at most 2 per workspace. Off when AI_PROVIDER is off.
  const aiQueue = new BullAiQueue({ connection });
  // (A7) The image engine runs image jobs here (cut-outs cached in storage next to their photos).
  // (A8) The video engine renders here (Remotion in headless Chrome, FFmpeg when it fails), one render at a time.
  const videos = config.ai.video ? createVideoEngine(config.ai.video, store) : null;
  const ai = createAi(config.ai, { db: app.db, clock, queue: aiQueue, events, notifier: bot, images: config.ai.images ? createImageEngine(config.ai.images, store) : null, videos });
  let aiWorker: ReturnType<typeof startAiWorker> | null = null;
  let aiSweep: ReturnType<typeof setInterval> | null = null;
  const sweep = async () => {
    if (!ai) return;
    const r = await sweepStaleRuns(ai, system.db).catch((err: unknown) => (log.error({ err }, "ai sweep failed"), { failed: 0 }));
    if (r.failed) log.warn({ ...r }, "ai jobs whose worker stopped were failed");
  };

  let running: RunningWorkers | null = null;
  const ready = (async () => {
    running = await startWorkers(e, { connection }, {
      maintenance: {
        everyMs: MAINTENANCE_EVERY_MS,
        run: async () => {
          log.info({ ...(await cleanupMedia({ db: system.db, store, clock })) }, "media cleanup done");
          const pruned = await withSystem(system.db, (s) => systemRepo.pruneTelegramUpdates(s, new Date(clock.now().getTime() - 7 * 864e5)));
          if (pruned) log.info({ pruned }, "old telegram update ids removed");
          // A2: Autopilot writes idea posts due in the next 48 hours (drafts with captions; never sent or approved here).
          if (ai) log.info({ ...(await prewriteSweep(ai, system.db).catch((err: unknown) => (log.error({ err }, "autopilot prewrite failed"), { started: 0 }))) }, "autopilot prewrite");
          // A4: the weekly research on each region's week-start day (the simple version when the AI is off).
          // A4 fix: AI_RESEARCH_AUTORUN (default on in production only) so a local worker never spends AI money by itself.
          if (ai && !config.ai.researchAutorun) log.debug("weekly research: autorun off (AI_RESEARCH_AUTORUN)");
          else if (ai) log.info({ ...(await researchSweep(ai, system.db).catch((err: unknown) => (log.error({ err }, "weekly research failed"), { started: 0 }))) }, "weekly research");
          else log.info({ ...(await researchSweepOff(app.db, system.db, clock.now()).catch((err: unknown) => (log.error({ err }, "weekly research failed"), { made: 0 }))) }, "weekly research (simple)");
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
      const r = running as RunningWorkers | null;
      await Promise.race([Promise.all([r?.close() ?? Promise.resolve(), (aiWorker as ReturnType<typeof startAiWorker> | null)?.close() ?? Promise.resolve()]), new Promise((res) => setTimeout(res, STOP_GRACE_MS))]);
      await aiQueue.close().catch(() => {});
      await Promise.allSettled([events.close(), app.close(), system.close()]);
      connection.disconnect();
      rateRedis.disconnect();
      log.info("worker stopped");
    },
  };
}
