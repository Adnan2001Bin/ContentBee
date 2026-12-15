/* The BullMQ `ai` queue (specs/ai/architecture.md §5, backend/jobs.md §2). Postgres holds each job (`ai_runs`);
   the queue only says "run this now". Job ids are deterministic (`ai-<runId>`), so a repeat add is a no-op. Passing
   failures retry after 30 s, 2 min and 10 min (the publish engine's ladder). */
import { Queue, type ConnectionOptions } from "bullmq";

export const AI_QUEUE = "ai";
export const AI_RETRY_DELAYS_MS = [30_000, 120_000, 600_000] as const;
/** A workspace runs at most this many AI jobs at once; more wait (no try used). */
export const AI_PER_WORKSPACE = 2;
export const AI_CONCURRENCY = 4;

export type AiJobRef = { workspaceId: string; runId: string };
export const aiJobId = (r: AiJobRef) => `ai-${r.runId}`;

export interface AiQueue {
  add(ref: AiJobRef): Promise<void>;
}

/** Records what was queued; tests (and the e2e server without Redis) run the jobs themselves. */
export class MemoryAiQueue implements AiQueue {
  readonly added: AiJobRef[] = [];
  /** Called after each add (the inline mode of tests and the e2e server). */
  onAdd: ((ref: AiJobRef) => void) | null = null;
  async add(ref: AiJobRef) {
    if (this.added.some((r) => r.runId === ref.runId)) return;
    this.added.push(ref);
    this.onAdd?.(ref);
  }
  drain(): AiJobRef[] {
    return this.added.splice(0);
  }
}

export class BullAiQueue implements AiQueue {
  private q: Queue | null = null;
  constructor(private readonly opts: { connection: ConnectionOptions; prefix?: string }) {}

  queue(): Queue {
    this.q ??= new Queue(AI_QUEUE, { connection: this.opts.connection, ...(this.opts.prefix ? { prefix: this.opts.prefix } : {}) });
    return this.q;
  }

  async add(ref: AiJobRef) {
    await this.queue().add("run", ref, { jobId: aiJobId(ref), attempts: AI_RETRY_DELAYS_MS.length + 1, backoff: { type: "custom" }, removeOnComplete: true, removeOnFail: 1000 });
  }

  async close() {
    await this.q?.close();
    this.q = null;
  }
}
