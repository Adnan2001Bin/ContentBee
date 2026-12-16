/* The Telegram webhook's hand-off (A6 browser-test fix; specs/backend/api.md §2.11, jobs.md). The webhook checks the
   secret, stores the update once (`telegram_updates`, the update id is the key) and answers 200 at once; the `telegram`
   queue's worker then runs it and sends the replies. The worker runs in the API process: updates go through the
   API's own services (the same as the app's buttons), and the per-chat AI limit is per process like before.
   - Postgres holds the update (payload, state, stage); BullMQ only says "run this now" (job id `tg-<update id>`, so a
     repeat add is a no-op). Updates still queued after a minute are handed over again (a crash after the 200).
   - Retries (2 s, 10 s, 30 s) never apply an action twice: a run marks the stage `acting` before it changes anything,
     and a later try of that update doesn't act again; it tells the member to check the app instead. A new post made
     from a message carries the update id as its idempotency key. Taps are claimed per message (B9) and not retried:
     the person was told to tap again.
   - While it works on a message, the chat shows "typing…".
   Tests use `InlineTelegramQueue` (the webhook waits, as before) or `MemoryTelegramQueue` (run by hand). */
import { Queue, Worker, type ConnectionOptions, type Job } from "bullmq";
import type { FastifyBaseLogger, FastifyRequest } from "fastify";
import { systemRepo, withSystem } from "@contentbee/db";
import { chatTexts } from "@contentbee/shared/rules/telegram-chat";
import type { Bot } from "@contentbee/telegram";
import type { ServiceDeps } from "../services/common";
import { handleUpdate, type TgUpdate } from "./handle";
import { runs, type UpdateRun } from "./run";

export const TELEGRAM_QUEUE = "telegram";
export const TELEGRAM_RETRY_DELAYS_MS = [2_000, 10_000, 30_000] as const;
export const TELEGRAM_CONCURRENCY = 4;
/** "typing…" lasts about 5 s in Telegram: it is sent again while the work goes on. */
export const TYPING_EVERY_MS = 4_000;
/** Updates still queued this long after they arrived are handed over again (and at most a day old). */
export const STALE_AFTER_MS = 60_000;
export const tgJobId = (updateId: number) => `tg-${updateId}`;

export interface TelegramQueue {
  add(updateId: number): Promise<void>;
  close?(): Promise<void>;
}

/** What a run did: done (or nothing to do), retry (a passing failure before acting), failed (given up). */
export type RunOutcome = "done" | "retry" | "failed";

/** Runs one stored update. `final`: the last try (a failure then tells the member and gives up). Never throws. */
export async function processUpdate(deps: ServiceDeps, bot: Bot, updateId: number, o: { final: boolean; log?: FastifyBaseLogger }): Promise<RunOutcome> {
  const log = o.log;
  const row = await withSystem(deps.db, (s) => systemRepo.claimTelegramUpdate(s, updateId));
  if (!row || row.state !== "queued" || !row.payload) return "done";
  const u = row.payload as TgUpdate;
  const finish = (state: "done" | "failed") => withSystem(deps.db, (s) => systemRepo.finishTelegramUpdate(s, updateId, state, deps.clock.now()));
  const chatId = u.message?.chat.id;
  const t = chatTexts("en");
  // An earlier try started acting and didn't finish: never act twice.
  if (row.stage === "acting") {
    if (chatId !== undefined && u.message?.chat.type === "private") await bot.d.client.send({ chatId, text: t.unfinished }).catch(() => {});
    await finish("failed");
    return "failed";
  }
  let stage = row.stage;
  const mark = async (next: "heard" | "acting") => {
    if (stage === next || stage === "acting") return;
    await withSystem(deps.db, (s) => systemRepo.markTelegramUpdate(s, updateId, next));
    stage = next;
  };
  const run: UpdateRun = { updateId, stage: row.stage, acting: () => mark("acting"), heard: () => mark("heard") };
  // A message (not a tap) shows "typing…" while it is worked on.
  const typing = chatId !== undefined && u.message?.chat.type === "private" && typeof u.message.text === "string" ? startTyping(bot, chatId) : null;
  // The services only read the request's id (AI calls' request id); a queued run has its own.
  const req = { id: tgJobId(updateId), log: log ?? quietLog } as unknown as FastifyRequest;
  try {
    await runs.run(run, () => handleUpdate(deps, bot, u, req));
    await finish("done");
    return "done";
  } catch (err) {
    log?.error({ err, updateId, attempt: row.attempts }, "telegram: update failed");
    // A tap already told the person to tap again (handle.ts); a message tries again unless it had started acting.
    const isTap = !!u.callback_query;
    if (!isTap && !o.final && stage !== "acting") return "retry";
    if (!isTap && chatId !== undefined) await bot.d.client.send({ chatId, text: stage === "acting" ? t.unfinished : t.failed }).catch(() => {});
    await finish("failed");
    return "failed";
  } finally {
    typing?.stop();
  }
}

function startTyping(bot: Bot, chatId: number) {
  const send = () => void bot.d.client.typing(chatId).catch(() => {});
  send();
  const timer = setInterval(send, TYPING_EVERY_MS);
  timer.unref?.();
  return { stop: () => clearInterval(timer) };
}

const noop = () => {};
const quietLog = { info: noop, warn: noop, error: noop, debug: noop, trace: noop, fatal: noop, child: () => quietLog, level: "silent", silent: noop } as unknown as FastifyBaseLogger;

/* ---------- queues ---------- */

/** Runs the update inside the webhook's request (tests; the webhook then waits, as before A6's fix). */
export class InlineTelegramQueue implements TelegramQueue {
  constructor(private readonly run: (updateId: number, final: boolean) => Promise<RunOutcome>) {}
  async add(updateId: number) {
    // One try, then the retries a worker would make, at once.
    const max = TELEGRAM_RETRY_DELAYS_MS.length;
    for (let i = 0; i <= max; i++) if ((await this.run(updateId, i === max)) !== "retry") return;
  }
}

/** Records what was queued; a test runs it (`runNext`, `runAll`) to see the fast answer and the retries. */
export class MemoryTelegramQueue implements TelegramQueue {
  readonly added: number[] = [];
  private run: (updateId: number, final: boolean) => Promise<RunOutcome> = async () => "done";
  /** buildApp gives it the run (it needs the app's services). */
  bind(run: (updateId: number, final: boolean) => Promise<RunOutcome>) {
    this.run = run;
  }
  async add(updateId: number) {
    if (!this.added.includes(updateId)) this.added.push(updateId);
  }
  /** Runs one try of the oldest queued update; a retry stays queued. */
  async runNext(final = false): Promise<RunOutcome | null> {
    const id = this.added[0];
    if (id === undefined) return null;
    const out = await this.run(id, final);
    if (out !== "retry") this.added.shift();
    return out;
  }
  async runAll() {
    while (this.added.length) await this.runNext(true);
  }
}

export class BullTelegramQueue implements TelegramQueue {
  private q: Queue | null = null;
  constructor(private readonly opts: { connection: ConnectionOptions; prefix?: string }) {}
  queue(): Queue {
    this.q ??= new Queue(TELEGRAM_QUEUE, { connection: this.opts.connection, ...(this.opts.prefix ? { prefix: this.opts.prefix } : {}) });
    return this.q;
  }
  async add(updateId: number) {
    await this.queue().add("update", { updateId }, { jobId: tgJobId(updateId), attempts: TELEGRAM_RETRY_DELAYS_MS.length + 1, backoff: { type: "custom" }, removeOnComplete: true, removeOnFail: 1000 });
  }
  async close() {
    await this.q?.close();
    this.q = null;
  }
}

/** The `telegram` queue's worker (in the API process), plus the hand-over of updates still queued after a minute. */
export function startTelegramWorker(deps: ServiceDeps, bot: Bot, queue: TelegramQueue, opts: { connection: ConnectionOptions; prefix?: string; log?: FastifyBaseLogger; concurrency?: number; recoverEveryMs?: number }) {
  const worker = new Worker<{ updateId: number }>(
    TELEGRAM_QUEUE,
    async (job: Job<{ updateId: number }>) => {
      const final = job.attemptsMade >= TELEGRAM_RETRY_DELAYS_MS.length;
      const out = await processUpdate(deps, bot, job.data.updateId, { final, ...(opts.log ? { log: opts.log } : {}) });
      if (out === "retry") throw new Error("telegram: try again");
      return out;
    },
    {
      connection: opts.connection,
      ...(opts.prefix ? { prefix: opts.prefix } : {}),
      concurrency: opts.concurrency ?? TELEGRAM_CONCURRENCY,
      settings: { backoffStrategy: (attemptsMade: number) => TELEGRAM_RETRY_DELAYS_MS[Math.min(attemptsMade - 1, TELEGRAM_RETRY_DELAYS_MS.length - 1)] },
    },
  );
  worker.on("error", (err) => opts.log?.error({ err }, "telegram: queue worker error"));
  const recover = async () => {
    // received_at is the database's time (the app's clock may be pinned in tests and the e2e server).
    const now = Date.now();
    const ids = await withSystem(deps.db, (s) => systemRepo.staleTelegramUpdates(s, new Date(now - 864e5), new Date(now - STALE_AFTER_MS))).catch(() => [] as number[]);
    for (const id of ids) await queue.add(id).catch(() => {});
    if (ids.length) opts.log?.info({ count: ids.length }, "telegram: queued updates handed over again");
  };
  void recover();
  const timer = setInterval(() => void recover(), opts.recoverEveryMs ?? STALE_AFTER_MS);
  timer.unref?.();
  return {
    close: async () => {
      clearInterval(timer);
      await worker.close();
    },
  };
}
