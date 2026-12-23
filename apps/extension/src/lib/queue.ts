/* The job queue: ONE job at a time per browser, a pause between jobs, dedupe by job key (a key that already posted
   returns its stored result and never posts again), the daily cap per account, Pause, expiry and a timeout per kind.
   (R1) Trend reads come last: a post that arrives first stops a running trend read; trend pages count per platform per
   local day against the job's limit (never above the hard limit); a checkpoint, warning, login page or block stops
   trend reading on that platform in this browser until ContentBee says the owner resumed.
   (R2) Own-insights reads (`readInsights`) are reads too: last in line, stopped by a post, counted in the same daily
   page budget per platform, and held by the same stop.
   The service worker gives it `execute` (open a tab, run a driver); unit tests give it fakes. */
import { DEFAULT_DAILY_CAP, INSIGHTS_HARD, PACE, parseResult, TREND_HARD, type ClientMsg, type ErrorCode, type Job } from "@contentbee/shared/rules/browser-protocol";
import { refuseJob } from "./guards";
import { K, type KV, type LogEntry } from "./store";

export type Outcome = { ok: true; data: unknown } | { ok: false; code: ErrorCode; message: string; stage: "before_submit" | "after_submit" };

export type ExecuteCtx = {
  signal: AbortSignal;
  progress(step: string): void;
  /** Called by the driver run right before it presses the post button: a stop after this may have posted. */
  submitted(): void;
  /** A short note for this job's line in the popup's job log (e.g. the debugger mode wasn't available). */
  note?(text: string): void;
};

export type QueueDeps = {
  kv: KV;
  execute(job: Job, ctx: ExecuteCtx): Promise<Outcome>;
  send(msg: ClientMsg): void;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** The pause between two jobs that opened a page. */
  betweenJobsMs?: () => Promise<number> | number;
  timeoutMs?: (kind: Job["body"]["kind"]) => number;
};

export const TIMEOUT_MS = { publish: 8 * 60_000, readMetrics: 2 * 60_000, listAccounts: 2 * 60_000, ping: 10_000, readTrends: 18 * 60_000, readInsights: 18 * 60_000 } as const;
/** (R2) The jobs that read pages at a human pace. */
const isRead = (j: Job) => j.body.kind === "readTrends" || j.body.kind === "readInsights";
/** (R1) The error codes that stop trend reading on a platform (same list as the server's). */
export const TREND_STOP_CODES: readonly ErrorCode[] = ["checkpoint", "blocked_by_platform", "not_logged_in"];
const DONE_KEEP = 500;
const LOG_KEEP = 10;

type Done = Record<string, { data: unknown; at: number }>;
type Counts = { day: string; byAccount: Record<string, number> };
type TrendPages = { day: string; byPlatform: Record<string, number> };
type TrendStops = Record<string, { code: string; at: string }>;

/** The local calendar day of an instant (the cap counts per local day of this browser). */
export function localDay(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export class JobQueue {
  private readonly waiting: Job[] = [];
  /** The running job's note for its log line. */
  private note: string | undefined;
  private running: { job: Job; abort: AbortController; cancelled: boolean } | null = null;
  private loop: Promise<void> | null = null;
  private logs: Promise<void> = Promise.resolve();
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly d: QueueDeps) {
    this.now = d.now ?? Date.now;
    this.sleep = d.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** Adds a job. A job id already waiting or running is ignored (the server may resend after a reconnect). */
  push(job: Job): void {
    if (this.running?.job.jobId === job.jobId || this.waiting.some((j) => j.jobId === job.jobId)) return;
    if (isRead(job)) this.waiting.push(job);
    else {
      // (R1) everything else goes before waiting reads; a post stops a running read
      const i = this.waiting.findIndex(isRead);
      this.waiting.splice(i < 0 ? this.waiting.length : i, 0, job);
      if (job.body.kind === "publish" && this.running && isRead(this.running.job)) {
        this.running.cancelled = true;
        this.running.abort.abort();
      }
    }
    if (!this.loop) this.loop = this.drain().finally(() => (this.loop = null));
  }

  cancel(jobId: string): void {
    const i = this.waiting.findIndex((j) => j.jobId === jobId);
    if (i >= 0) {
      const [job] = this.waiting.splice(i, 1);
      this.fail(job, "cancelled", "Cancelled by ContentBee.", "before_submit");
      return;
    }
    if (this.running?.job.jobId === jobId) {
      this.running.cancelled = true;
      this.running.abort.abort();
    }
  }

  get size() {
    return this.waiting.length + (this.running ? 1 : 0);
  }

  /** Resolves when nothing is waiting or running (tests). */
  async idle(): Promise<void> {
    while (this.loop) await this.loop;
    await this.logs;
  }

  private async drain() {
    while (this.waiting.length) {
      const job = this.waiting.shift()!;
      const openedPage = await this.runOne(job);
      if (openedPage && this.waiting.length) await this.sleep(await (this.d.betweenJobsMs?.() ?? PACE.betweenJobsMs));
    }
  }

  /** Runs one job to its result or error. Returns whether it opened a page (for the pause between jobs). */
  private async runOne(job: Job): Promise<boolean> {
    const b = job.body;
    const refused = refuseJob(job, this.now());
    if (refused) {
      this.fail(job, refused.code, refused.message, "before_submit");
      return false;
    }
    if (b.kind === "ping") {
      this.ok(job, { at: new Date(this.now()).toISOString() });
      return false;
    }
    if (b.kind !== "listAccounts" && ((await this.d.kv.get<boolean>(K.paused)) || (await this.d.kv.get<boolean>(K.serverPaused)))) {
      this.fail(job, "paused", "Posting from this browser is paused.", "before_submit");
      return false;
    }
    let run = job;
    if (b.kind === "readTrends" || b.kind === "readInsights") {
      // (R1) a stop in this browser holds until the owner resumed (a resumedAt later than the stop)
      const stops = (await this.d.kv.get<TrendStops>(K.trendStop)) ?? {};
      const st = stops[b.platform];
      if (st && !(b.resumedAt && Date.parse(b.resumedAt) > Date.parse(st.at))) {
        this.fail(job, "checkpoint", "Reading this platform (trends and insights) is stopped in this browser after it showed a check or warning. Open the platform, finish what it asks, then press Resume in ContentBee.", "before_submit");
        return false;
      }
      if (st) {
        delete stops[b.platform];
        await this.d.kv.set(K.trendStop, stops);
      }
      const limit = Math.min(b.dailyPages, TREND_HARD.dailyPages);
      const used = await this.trendPagesFor(b.platform);
      if (used >= limit) {
        this.fail(job, "daily_cap", `This browser already read ${used} trend pages on this platform today. The rest wait until tomorrow.`, "before_submit");
        return false;
      }
      run = { ...job, body: { ...b, maxPages: Math.max(1, Math.min(b.maxPages, b.kind === "readInsights" ? INSIGHTS_HARD.pagesPerJob : TREND_HARD.pagesPerJob, limit - used)) } } as Job;
    }
    const posting = b.kind === "publish" && b.mode === "post";
    if (b.kind === "publish") {
      const done = (await this.d.kv.get<Done>(K.done)) ?? {};
      const hit = done[job.key];
      if (hit) {
        this.ok(job, { ...(hit.data as object), repeated: true });
        return false;
      }
      if (posting) {
        const cap = (await this.d.kv.get<number>(K.dailyCap)) ?? DEFAULT_DAILY_CAP;
        if ((await this.countFor(b.account.id)) >= cap) {
          this.fail(job, "daily_cap", `This account already had ${cap} posts from this browser today. The rest wait until tomorrow.`, "before_submit");
          return false;
        }
      }
    }

    const abort = new AbortController();
    this.running = { job, abort, cancelled: false };
    let submitted = false;
    this.note = undefined;
    const timeout = this.d.timeoutMs?.(b.kind) ?? TIMEOUT_MS[b.kind];
    let pages = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<Outcome>((resolve) => {
      timer = setTimeout(() => {
        abort.abort();
        resolve({ ok: false, code: "timeout", message: "The page took too long, so the browser stopped.", stage: submitted ? "after_submit" : "before_submit" });
      }, timeout);
    });
    let outcome: Outcome;
    try {
      outcome = await Promise.race([
        this.d
          .execute(run, {
            signal: abort.signal,
            progress: (step) => {
              if (step.startsWith("open_")) pages++;
              this.d.send({ t: "progress", jobId: job.jobId, step: step.slice(0, 40) });
            },
            submitted: () => {
              submitted = true;
            },
            note: (text) => {
              this.note = text.slice(0, 80);
            },
          })
          .catch((err: unknown): Outcome => ({ ok: false, code: "internal", message: shortError(err), stage: submitted ? "after_submit" : "before_submit" })),
        timedOut,
      ]);
    } finally {
      clearTimeout(timer);
    }
    const cancelled = this.running?.cancelled;
    this.running = null;
    if (cancelled && !outcome.ok) outcome = { ok: false, code: "cancelled", message: "Cancelled by ContentBee.", stage: submitted ? "after_submit" : "before_submit" };
    if (b.kind === "readTrends" || b.kind === "readInsights") {
      // every page opened counts, also when the read stopped half way
      if (pages) await this.bumpTrendPages(b.platform, pages);
      if (!outcome.ok && TREND_STOP_CODES.includes(outcome.code)) {
        const stops = (await this.d.kv.get<TrendStops>(K.trendStop)) ?? {};
        stops[b.platform] = { code: outcome.code, at: new Date(this.now()).toISOString() };
        await this.d.kv.set(K.trendStop, stops);
        // a stop ends every waiting trend read for that platform (one notice, no second look at the page)
        for (const w of this.waiting.filter((j) => isRead(j) && "platform" in j.body && j.body.platform === b.platform)) this.cancel(w.jobId);
      }
    }

    if (outcome.ok) {
      const data = parseResult(b.kind, outcome.data);
      if (!data) {
        this.fail(job, "internal", "The page gave an answer the extension couldn't read.", submitted ? "after_submit" : "before_submit");
        return true;
      }
      if (b.kind === "publish" && (data as { found: boolean }).found) {
        await this.remember(job.key, data);
        if (posting) await this.bump(b.account.id);
      }
      if (b.kind === "listAccounts") await this.d.kv.set(K.accounts, data);
      this.ok(job, data);
    } else {
      this.fail(job, outcome.code, outcome.message, outcome.stage);
    }
    return true;
  }

  private ok(job: Job, data: unknown) {
    this.d.send({ t: "result", jobId: job.jobId, data });
    const note = this.note;
    this.note = undefined;
    this.logs = this.logs.then(() => this.log(job, true, undefined, note)).catch(() => {});
  }

  private fail(job: Job, code: ErrorCode, message: string, stage: "before_submit" | "after_submit") {
    this.d.send({ t: "error", jobId: job.jobId, code, message: message.slice(0, 300), stage });
    const note = this.note;
    this.note = undefined;
    this.logs = this.logs.then(() => this.log(job, false, code, note)).catch(() => {});
  }

  private async log(job: Job, ok: boolean, code?: string, note?: string) {
    const b = job.body;
    const entry: LogEntry = { kind: b.kind, platform: "platform" in b ? b.platform : null, at: new Date(this.now()).toISOString(), ok, ...(code ? { code } : {}), ...(note ? { note } : {}) };
    const list = (await this.d.kv.get<LogEntry[]>(K.log)) ?? [];
    await this.d.kv.set(K.log, [entry, ...list].slice(0, LOG_KEEP));
  }

  private async remember(key: string, data: unknown) {
    const done = (await this.d.kv.get<Done>(K.done)) ?? {};
    done[key] = { data, at: this.now() };
    const keys = Object.keys(done);
    if (keys.length > DONE_KEEP) {
      keys.sort((a, b) => done[a].at - done[b].at);
      for (const k of keys.slice(0, keys.length - DONE_KEEP)) delete done[k];
    }
    await this.d.kv.set(K.done, done);
  }

  private async countFor(accountId: string): Promise<number> {
    const c = await this.d.kv.get<Counts>(K.counts);
    return c && c.day === localDay(this.now()) ? (c.byAccount[accountId] ?? 0) : 0;
  }

  private async trendPagesFor(platform: string): Promise<number> {
    const c = await this.d.kv.get<TrendPages>(K.trendPages);
    return c && c.day === localDay(this.now()) ? (c.byPlatform[platform] ?? 0) : 0;
  }

  private async bumpTrendPages(platform: string, n: number) {
    const day = localDay(this.now());
    const c = await this.d.kv.get<TrendPages>(K.trendPages);
    const next: TrendPages = c && c.day === day ? c : { day, byPlatform: {} };
    next.byPlatform[platform] = (next.byPlatform[platform] ?? 0) + n;
    await this.d.kv.set(K.trendPages, next);
  }

  private async bump(accountId: string) {
    const day = localDay(this.now());
    const c = await this.d.kv.get<Counts>(K.counts);
    const next: Counts = c && c.day === day ? c : { day, byAccount: {} };
    next.byAccount[accountId] = (next.byAccount[accountId] ?? 0) + 1;
    await this.d.kv.set(K.counts, next);
  }
}

function shortError(err: unknown): string {
  const m = err instanceof Error ? err.message : String(err);
  return `Something went wrong in the browser: ${m}`.slice(0, 200);
}
