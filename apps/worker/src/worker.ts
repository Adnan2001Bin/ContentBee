/* The background worker. B5: a maintenance timer that cleans up media (unfinished uploads, rejected and removed files,
   old platform copies, expired public links; jobs.md §6). Queues, the scheduler tick and the publishing engine arrive
   in B7 (specs/backend/jobs.md), which moves this timer to the BullMQ maintenance queue. */
import { createClock, createLogger, type Config } from "@contentbee/config";
import { createDb } from "@contentbee/db";
import { cleanupMedia, S3ObjectStore } from "@contentbee/media";

export type WorkerHandle = { stop: () => Promise<void> };

/** How often maintenance runs, and how long after start the first run waits (the API and the database start too). */
export const MAINTENANCE_EVERY_MS = 60 * 60_000;
export const FIRST_RUN_MS = 60_000;

export function startWorker(config: Config): WorkerHandle {
  const log = createLogger(config, "worker");
  const clock = createClock(config.pinnedClock);
  // cleanup reads across workspaces: the cb_system login (named queries only; data-model.md §2.4)
  const database = createDb(config.databaseSystemUrl, { max: 2, applicationName: "contentbee-worker" });
  const store = new S3ObjectStore(config.storage);
  let running: Promise<void> | null = null;

  const maintenance = () => {
    if (running) return; // the last run is still going
    running = cleanupMedia({ db: database.db, store, clock })
      .then((r) => log.info({ ...r }, "media cleanup done"))
      .catch((err) => log.error({ err }, "media cleanup failed"))
      .finally(() => (running = null));
  };

  const first = setTimeout(maintenance, FIRST_RUN_MS);
  const every = setInterval(maintenance, MAINTENANCE_EVERY_MS);
  log.info({ now: clock.now().toISOString(), timers: ["media cleanup (hourly)"] }, "worker started");
  return {
    stop: async () => {
      clearTimeout(first);
      clearInterval(every);
      await running;
      await database.close();
      log.info("worker stopped");
    },
  };
}
