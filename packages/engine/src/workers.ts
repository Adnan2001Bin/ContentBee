/* The BullMQ workers and job schedulers (jobs.md §2–§3). The worker app runs them; the e2e server runs them in its own
   process (so tests can steer the mock platform). Schedulers are upserted at start (idempotent across restarts). */
import { Worker, type ConnectionOptions, type Job } from "bullmq";
import type { Engine } from "./deps";
import { runPublishJob } from "./publish";
import { BullJobQueue, QUEUE, type MetricsRef, type PublishRef } from "./queue";
import { metricsSweep } from "./analytics";
import { collectMetrics, reap, tick, tokenHealth } from "./scheduler";

export type Schedules = {
  /** The tick (default 30 s). */
  tickMs?: number;
  /** The reaper (default 60 s). */
  reaperMs?: number;
  /** Token health, as a cron pattern in UTC (default 03:00 daily). false = off (e2e: the demo's token ends stay). */
  tokens?: string | false;
  /** (B10) The daily metrics sweep (account days, missing and weekly windows, analytics rebuild), as a cron pattern in
   *  UTC (default 04:30 daily). false = off. */
  metricsSweep?: string | false;
  /** Maintenance work (media cleanup) and how often (default hourly). */
  maintenance?: { everyMs?: number; run: () => Promise<unknown> };
  /** (B9) The Telegram reports tick (default every 15 minutes), on the `notify` queue. */
  reports?: { everyMs?: number; run: () => Promise<unknown> };
};

export type RunningWorkers = { queue: BullJobQueue; close: () => Promise<void> };

export async function startWorkers(e: Engine, bull: { connection: ConnectionOptions; prefix?: string }, schedules: Schedules = {}): Promise<RunningWorkers> {
  const queue = e.queue instanceof BullJobQueue ? e.queue : new BullJobQueue(bull);
  const base = { connection: bull.connection, ...(bull.prefix ? { prefix: bull.prefix } : {}) };
  const log = e.log;
  const workers: Worker[] = [];
  const add = (name: string, fn: (job: Job) => Promise<unknown>, concurrency: number) => {
    const w = new Worker(name, fn, { ...base, concurrency });
    w.on("failed", (job, err) => log.error({ err, queue: name, job: job?.id }, "job failed"));
    w.on("error", (err) => log.error({ err, queue: name }, "worker error"));
    workers.push(w);
  };

  add(QUEUE.publish, (job) => runPublishJob(e, job.data as PublishRef), 5);
  add(QUEUE.metrics, (job) => (job.name === "sweep" ? metricsSweep(e) : collectMetrics(e, job.data as MetricsRef)), 3);
  add(QUEUE.scheduler, async (job) => (job.name === "reaper" ? reap(e) : tick(e)), 1);
  add(QUEUE.tokens, () => tokenHealth(e), 1);
  if (schedules.maintenance) add(QUEUE.maintenance, () => schedules.maintenance!.run(), 1);
  if (schedules.reports) add(QUEUE.notify, () => schedules.reports!.run(), 1);

  const sched = queue.queue(QUEUE.scheduler);
  await sched.upsertJobScheduler("scheduler-tick", { every: schedules.tickMs ?? 30_000 }, { name: "tick", opts: { removeOnComplete: true, removeOnFail: 100 } });
  await sched.upsertJobScheduler("scheduler-reaper", { every: schedules.reaperMs ?? 60_000 }, { name: "reaper", opts: { removeOnComplete: true, removeOnFail: 100 } });
  const tokens = queue.queue(QUEUE.tokens);
  if (schedules.tokens === false) await tokens.removeJobScheduler("tokens-daily").catch(() => {});
  else await tokens.upsertJobScheduler("tokens-daily", { pattern: schedules.tokens ?? "0 3 * * *", tz: "UTC" }, { name: "daily", opts: { removeOnComplete: true, removeOnFail: 100 } });
  const metrics = queue.queue(QUEUE.metrics);
  if (schedules.metricsSweep === false) await metrics.removeJobScheduler("metrics-weekly").catch(() => {});
  else await metrics.upsertJobScheduler("metrics-weekly", { pattern: schedules.metricsSweep ?? "30 4 * * *", tz: "UTC" }, { name: "sweep", opts: { removeOnComplete: true, removeOnFail: 100 } });
  if (schedules.maintenance) {
    await queue.queue(QUEUE.maintenance).upsertJobScheduler("maintenance-media", { every: schedules.maintenance.everyMs ?? 60 * 60_000 }, { name: "media-cleanup", opts: { removeOnComplete: true, removeOnFail: 100 } });
  }

  const reports = queue.queue(QUEUE.notify);
  if (schedules.reports) await reports.upsertJobScheduler("reports-tick", { every: schedules.reports.everyMs ?? 15 * 60_000 }, { name: "reports", opts: { removeOnComplete: true, removeOnFail: 100 } });
  else await reports.removeJobScheduler("reports-tick").catch(() => {});

  return {
    queue,
    close: async () => {
      // Graceful: running jobs finish (a hard stop after this leaves them to the lease and the reaper).
      await Promise.all(workers.map((w) => w.close()));
      await queue.close();
    },
  };
}
