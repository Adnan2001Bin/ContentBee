/* (AD2) The System health page's look at the job queues (BullMQ on Redis), and a failed job's Retry and Remove
   (specs/backend/api.md §2.13, jobs.md). Read-only except for those two, and those two only touch a job in the failed
   list. Postgres stays the source of truth, so running a job again never does work twice: a publish job is claimed in
   Postgres, an AI job holds a lease, a Telegram message runs only while it is still queued.
   A job shows its ids, its name and its error's first line (rules/system-queues.ts), never its data.
   Times here are BullMQ's own (the real clock), not the app's clock. */
import { Queue, type ConnectionOptions, type Job } from "bullmq";
import type { z } from "zod";
import type { AdminJobSchema, AdminQueueSchema } from "@contentbee/shared/contract";
import { jobReason, jobRefs, jobSince, jobStuck, SYSTEM_QUEUES, type QueueJobTimes } from "@contentbee/shared/rules/system-queues";
import { HttpError } from "../errors";

export type QueueView = z.infer<typeof AdminQueueSchema>;
export type JobView = z.infer<typeof AdminJobSchema>;

export interface QueueAdmin {
  /** Every queue with its counts. */
  queues(): Promise<QueueView[]>;
  /** The failed jobs (newest first) or the stuck ones (longest first) of a queue. */
  jobs(queue: string, list: "failed" | "stuck", page: number, size: number): Promise<{ items: JobView[]; total: number }>;
  /** One failed job, for the audit row; refuses a job that is gone or in another state. */
  failed(queue: string, id: string): Promise<JobView>;
  /** Puts a failed job back in its queue with all its tries. */
  retry(queue: string, id: string): Promise<void>;
  /** Deletes a failed job. */
  remove(queue: string, id: string): Promise<void>;
  close(): Promise<void>;
}

/** Stuck jobs are looked for among this many of the oldest per state. */
export const STUCK_SCAN = 200;
/** How long the page waits for Redis before it says that the queues can't be reached. */
export const QUEUE_ANSWER_MS = 5_000;
export const QUEUES_DOWN_TEXT = "The job queues can't be reached right now. Try again in a moment.";
export const NO_QUEUES_TEXT = "This server has no job queues.";

/** Redis didn't answer (the page still loads and says so; an action answers 409). */
export class QueuesDown extends HttpError {
  constructor() {
    super("conflict", QUEUES_DOWN_TEXT);
  }
}

type State = QueueJobTimes["state"];
const iso = (ms: number) => new Date(ms).toISOString();

const timesOf = (job: Job, state: State): QueueJobTimes => {
  const startedAt = job.processedOn ?? null;
  return { state, addedAt: job.timestamp, startedAt, delayMs: state === "delayed" ? job.delay ?? 0 : startedAt === null ? job.opts.delay ?? 0 : 0 };
};
const STUCK_TEXT: Record<State, string> = {
  waiting: "Ready to run, but nothing has started it.",
  delayed: "Its time has passed, but nothing has started it.",
  active: "Running for far longer than any normal job.",
};
const STATE_WORDS: Record<string, string> = { active: "running", waiting: "waiting", prioritized: "waiting", delayed: "waiting for its time", completed: "done" };

export class BullQueueAdmin implements QueueAdmin {
  private readonly open = new Map<string, Queue>();
  constructor(private readonly opts: { connection: ConnectionOptions; prefix?: string; answerMs?: number; now?: () => number }) {}

  private queue(name: string): Queue {
    if (!SYSTEM_QUEUES.some((q) => q.name === name)) throw new HttpError("invalid", "There's no queue with that name.", { queue: "unknown" });
    let q = this.open.get(name);
    if (!q) {
      q = new Queue(name, { connection: this.opts.connection, ...(this.opts.prefix ? { prefix: this.opts.prefix } : {}) });
      // a lost connection is reported by the call that needed it, never as an unhandled event
      q.on("error", () => {});
      this.open.set(name, q);
    }
    return q;
  }
  private now() {
    return this.opts.now?.() ?? Date.now();
  }

  /** The answer, or QueuesDown when Redis is away or too slow. */
  private async ask<T>(work: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new QueuesDown()), this.opts.answerMs ?? QUEUE_ANSWER_MS);
    });
    try {
      return await Promise.race([work, late]);
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new QueuesDown();
    } finally {
      clearTimeout(timer);
      // what comes after the time limit goes nowhere
      work.catch(() => {});
    }
  }

  /** The oldest jobs that haven't finished, with their state. */
  private async unfinished(q: Queue): Promise<{ job: Job; at: QueueJobTimes }[]> {
    const states: State[] = ["waiting", "delayed", "active"];
    const lists = await Promise.all(states.map((s) => q.getJobs([s], 0, STUCK_SCAN - 1, true)));
    return lists.flatMap((jobs, i) => jobs.map((job) => ({ job, at: timesOf(job, states[i]) })));
  }

  async queues(): Promise<QueueView[]> {
    const one = async ({ name, label }: (typeof SYSTEM_QUEUES)[number]): Promise<QueueView> => {
      const q = this.queue(name);
      const [n, open] = await Promise.all([q.getJobCounts("waiting", "prioritized", "active", "delayed", "failed"), this.unfinished(q)]);
      const now = this.now();
      // ready now: waiting, or set for a time that has passed
      const ready = open.filter((x) => x.at.state !== "active").map((x) => jobSince(x.at)).filter((t) => t <= now);
      return {
        name,
        label,
        waiting: (n.waiting ?? 0) + (n.prioritized ?? 0),
        active: n.active ?? 0,
        delayed: n.delayed ?? 0,
        failed: n.failed ?? 0,
        stuck: open.filter((x) => jobStuck(x.at, now)).length,
        oldestWaitingAt: ready.length ? iso(Math.min(...ready)) : null,
      };
    };
    return this.ask(Promise.all(SYSTEM_QUEUES.map(one)));
  }

  private view(queue: string, job: Job, at: number | null, reason: string): JobView {
    return { queue, id: String(job.id), name: job.name, attempts: job.attemptsMade ?? 0, createdAt: iso(job.timestamp), at: at === null ? null : iso(at), reason, refs: jobRefs(job.data) };
  }
  private failedView(queue: string, job: Job): JobView {
    return this.view(queue, job, job.finishedOn ?? null, jobReason(job.failedReason));
  }

  async jobs(queue: string, list: "failed" | "stuck", page: number, size: number) {
    const q = this.queue(queue);
    if (list === "stuck") {
      const now = this.now();
      const all = (await this.ask(this.unfinished(q))).filter((x) => jobStuck(x.at, now)).sort((a, b) => jobSince(a.at) - jobSince(b.at));
      return { total: all.length, items: all.slice((page - 1) * size, page * size).map((x) => this.view(queue, x.job, jobSince(x.at), STUCK_TEXT[x.at.state])) };
    }
    const from = (page - 1) * size;
    const [n, jobs] = await this.ask(Promise.all([q.getJobCounts("failed"), q.getJobs(["failed"], from, from + size - 1, false)]));
    return { total: n.failed ?? 0, items: jobs.map((j) => this.failedView(queue, j)) };
  }

  private async find(queue: string, id: string): Promise<Job> {
    const q = this.queue(queue);
    const job = await this.ask(q.getJob(id));
    if (!job) throw new HttpError("not_found", "That job is gone: it was run again or removed.");
    const state = await this.ask(job.getState());
    if (state !== "failed") throw new HttpError("conflict", `This job isn't failed any more: it is ${STATE_WORDS[state] ?? "being looked after"}.`);
    return job;
  }
  async failed(queue: string, id: string) {
    return this.failedView(queue, await this.find(queue, id));
  }

  /** The change itself; the job moving on in the meantime is a conflict, not an error. */
  private async change(work: Promise<void>) {
    try {
      await this.ask(work.catch((e: unknown) => Promise.reject(/\b(ECONN|Connection is closed|max retries|EPIPE|ETIMEDOUT)/i.test(String((e as Error)?.message)) ? new QueuesDown() : new HttpError("conflict", "This job changed in the meantime. Look at the list again."))));
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new QueuesDown();
    }
  }
  async retry(queue: string, id: string) {
    const job = await this.find(queue, id);
    await this.change(job.retry("failed", { resetAttemptsMade: true }));
  }
  async remove(queue: string, id: string) {
    const job = await this.find(queue, id);
    await this.change(job.remove());
  }

  async close() {
    await Promise.allSettled([...this.open.values()].map((q) => q.close()));
    this.open.clear();
  }
}
