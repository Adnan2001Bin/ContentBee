/* The queues (jobs.md §2). Postgres holds every job's state; BullMQ only says "run this now / at that time".
   Ids are deterministic and never contain ":" (BullMQ refuses it): adding an id that is already waiting is a no-op,
   which is the queue-level dedupe. A publish job is re-added with a new `seq` every time it is handed over again
   (a retry, a busy account, the reaper), so a re-add never collides with the run that is still finishing. */
import { Queue, type ConnectionOptions } from "bullmq";

export const QUEUE = { publish: "publish", metrics: "metrics", scheduler: "scheduler", tokens: "tokens", maintenance: "maintenance", notify: "notify" } as const;

export type PublishRef = { workspaceId: string; jobId: string; seq: number };
export type MetricsRef = { workspaceId: string; jobId: string; window: string };

export const publishJobId = (r: PublishRef) => `pub-${r.jobId}-${r.seq}`;
export const metricsJobId = (r: MetricsRef) => `metrics-${r.jobId}-${r.window}`;

export interface JobQueue {
  publish(ref: PublishRef, delayMs?: number): Promise<void>;
  metrics(ref: MetricsRef, delayMs: number): Promise<void>;
}

/** Records what was queued; tests run the jobs themselves. */
export class MemoryJobQueue implements JobQueue {
  readonly published: { ref: PublishRef; delayMs: number }[] = [];
  readonly metricWindows: { ref: MetricsRef; delayMs: number }[] = [];
  async publish(ref: PublishRef, delayMs = 0) {
    if (!this.published.some((p) => publishJobId(p.ref) === publishJobId(ref))) this.published.push({ ref, delayMs });
  }
  async metrics(ref: MetricsRef, delayMs: number) {
    if (!this.metricWindows.some((p) => metricsJobId(p.ref) === metricsJobId(ref))) this.metricWindows.push({ ref, delayMs });
  }
  /** Takes the queued publish refs (oldest first). */
  drain(): PublishRef[] {
    return this.published.splice(0).map((p) => p.ref);
  }
}

export type BullOptions = { connection: ConnectionOptions; prefix?: string };

export class BullJobQueue implements JobQueue {
  private readonly queues = new Map<string, Queue>();
  constructor(private readonly opts: BullOptions) {}

  queue(name: string): Queue {
    let q = this.queues.get(name);
    if (!q) {
      q = new Queue(name, { connection: this.opts.connection, ...(this.opts.prefix ? { prefix: this.opts.prefix } : {}) });
      this.queues.set(name, q);
    }
    return q;
  }

  async publish(ref: PublishRef, delayMs = 0) {
    await this.queue(QUEUE.publish).add("publish", ref, { jobId: publishJobId(ref), delay: Math.max(0, delayMs), attempts: 1, removeOnComplete: true, removeOnFail: 1000 });
  }

  async metrics(ref: MetricsRef, delayMs: number) {
    await this.queue(QUEUE.metrics).add("metrics", ref, {
      jobId: metricsJobId(ref),
      delay: Math.max(0, delayMs),
      attempts: 5,
      backoff: { type: "exponential", delay: 60_000 },
      removeOnComplete: true,
      removeOnFail: 1000,
    });
  }

  async close() {
    await Promise.all([...this.queues.values()].map((q) => q.close()));
    this.queues.clear();
  }
}
