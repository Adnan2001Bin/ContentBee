/* The `ai` queue's worker (apps/worker, and the e2e server with Redis). Concurrency 4; a workspace runs at most 2 jobs
   at once (the rest wait 5 s without using a try). Passing failures retry after 30 s, 2 min, 10 min. */
import { DelayedError, Worker, type ConnectionOptions, type Job } from "bullmq";
import { runJob } from "./jobs";
import { AI_CONCURRENCY, AI_QUEUE, AI_RETRY_DELAYS_MS, type AiJobRef } from "./queue";
import type { AiRuntime } from "./runtime";

export function startAiWorker(rt: AiRuntime, opts: { connection: ConnectionOptions; prefix?: string; concurrency?: number }): Worker {
  return new Worker<AiJobRef>(
    AI_QUEUE,
    async (job: Job<AiJobRef>, token?: string) => {
      const final = job.attemptsMade >= AI_RETRY_DELAYS_MS.length;
      const out = await runJob(rt, job.data, { final });
      if (out === "waiting") {
        await job.moveToDelayed(Date.now() + 5000, token);
        throw new DelayedError();
      }
      return out;
    },
    {
      connection: opts.connection,
      ...(opts.prefix ? { prefix: opts.prefix } : {}),
      concurrency: opts.concurrency ?? AI_CONCURRENCY,
      settings: { backoffStrategy: (attemptsMade: number) => AI_RETRY_DELAYS_MS[Math.min(attemptsMade - 1, AI_RETRY_DELAYS_MS.length - 1)] },
    },
  );
}
