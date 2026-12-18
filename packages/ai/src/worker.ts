/* The `ai` queue's worker (apps/worker, and the e2e server with Redis). Concurrency 4; a workspace runs at most 2 jobs
   at once (the rest wait 5 s without using a try). Passing failures retry after 30 s, 2 min, 10 min. (A8 fix) Each try
   owns its run through a lease: a run left `running` by a worker that died is taken over by the queue's retry of its
   stalled job; a run another live try holds is looked at again when that lease ends. */
import { randomUUID } from "node:crypto";
import { DelayedError, Worker, type ConnectionOptions, type Job } from "bullmq";
import { runJob, type RunOutcome } from "./jobs";
import { AI_CONCURRENCY, AI_QUEUE, AI_RETRY_DELAYS_MS, type AiJobRef } from "./queue";
import type { AiRuntime } from "./runtime";

export type AiJobLog = { task: string | null; runId: string; workspaceId: string; outcome: RunOutcome | "retry"; ms: number; try: number; output?: unknown; error?: string };

export function startAiWorker(rt: AiRuntime, opts: { connection: ConnectionOptions; prefix?: string; concurrency?: number; onJob?: (l: AiJobLog) => void }): Worker {
  return new Worker<AiJobRef>(
    AI_QUEUE,
    async (job: Job<AiJobRef>, token?: string) => {
      const final = job.attemptsMade >= AI_RETRY_DELAYS_MS.length;
      const t0 = Date.now();
      let busyUntil = 0;
      let end: { task: string; output?: unknown; error?: string; starts?: number } | null = null;
      let out: RunOutcome;
      try {
        out = await runJob(rt, job.data, { final, owner: `${job.id}:${job.attemptsMade}:${randomUUID()}`, onBusy: (ms) => (busyUntil = ms), onEnd: (r) => (end = r) });
      } catch (e) {
        opts.onJob?.({ task: null, runId: job.data.runId, workspaceId: job.data.workspaceId, outcome: "retry", ms: Date.now() - t0, try: job.attemptsMade + 1 });
        throw e;
      }
      if (out === "waiting" || out === "busy") {
        const at = out === "busy" ? Math.max(Date.now() + 5000, busyUntil - rt.clock.now().getTime() + Date.now() + 1000) : Date.now() + 5000;
        await job.moveToDelayed(at, token);
        throw new DelayedError();
      }
      const e = end as { task: string; output?: unknown; error?: string; starts?: number } | null;
      // (A8 re-test) the real try: the run counts every start (a takeover after a worker died is not a queue retry)
      opts.onJob?.({ task: e?.task ?? null, runId: job.data.runId, workspaceId: job.data.workspaceId, outcome: out, ms: Date.now() - t0, try: Math.max(job.attemptsMade + 1, e?.starts ?? 0), ...(e?.output !== undefined ? { output: e.output } : {}), ...(e?.error ? { error: e.error } : {}) });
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
