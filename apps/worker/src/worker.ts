/* The background worker. In B1 it only boots with the same config, logger and clock as the API and waits.
   Queues, the scheduler tick and the publishing engine arrive in B7 (specs/backend/jobs.md). */
import { createClock, createLogger, type Config } from "@contentbee/config";

export type WorkerHandle = { stop: () => Promise<void> };

export function startWorker(config: Config): WorkerHandle {
  const log = createLogger(config, "worker");
  const clock = createClock(config.pinnedClock);
  log.info({ now: clock.now().toISOString(), queues: [] }, "worker started (no queues yet)");
  // Keeps the process alive until a stop signal; B7 replaces this with the BullMQ workers.
  const keepAlive = setInterval(() => {}, 60_000);
  return {
    stop: async () => {
      clearInterval(keepAlive);
      log.info("worker stopped");
    },
  };
}
