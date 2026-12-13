/* The background worker (jobs.md §2–§3): BullMQ workers for publishing (5 at a time, one per account), metrics, the
   scheduler tick (30 s) and the reaper (60 s), daily token health (03:00 UTC) and hourly media maintenance. Postgres is
   the source of truth; Redis only carries hand-offs, so losing Redis loses nothing (the tick hands queued jobs over
   again). Stop: running jobs finish (up to 90 s); a job cut off after that is picked up again through its lease. */
import { Redis } from "ioredis";
import { createClock, createLogger, type Config } from "@contentbee/config";
import { createDb } from "@contentbee/db";
import { BullJobQueue, createAdapters, engine, RedisEventBus, startWorkers, type RunningWorkers } from "@contentbee/engine";
import { cleanupMedia, S3ObjectStore } from "@contentbee/media";

export type WorkerHandle = { ready: Promise<void>; stop: () => Promise<void> };

export const MAINTENANCE_EVERY_MS = 60 * 60_000;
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
  const e = engine({
    db: app.db,
    systemDb: system.db,
    clock,
    adapters: createAdapters({ now: () => clock.now().getTime() }),
    events,
    queue,
    tokenKeys: config.tokenKeys,
    log,
  });

  let running: RunningWorkers | null = null;
  const ready = (async () => {
    running = await startWorkers(e, { connection }, {
      maintenance: {
        everyMs: MAINTENANCE_EVERY_MS,
        run: async () => log.info({ ...(await cleanupMedia({ db: system.db, store, clock })) }, "media cleanup done"),
      },
    });
    log.info({ now: clock.now().toISOString() }, "worker started");
  })();
  ready.catch((err) => log.error({ err }, "worker could not start"));

  return {
    ready,
    stop: async () => {
      await ready.catch(() => {});
      const r = running as RunningWorkers | null;
      await Promise.race([r?.close() ?? Promise.resolve(), new Promise((res) => setTimeout(res, STOP_GRACE_MS))]);
      await Promise.allSettled([events.close(), app.close(), system.close()]);
      connection.disconnect();
      log.info("worker stopped");
    },
  };
}
