/* (R1) The queue's trend-read rules: trend reads come last and a post stops a running one; the daily trend page limit
   per platform (and the hard limit); a stop holds until a later Resume; pages counted also when a read stops. */
import type { ClientMsg, Job } from "@contentbee/shared/rules/browser-protocol";
import { TREND_HARD } from "@contentbee/shared/rules/browser-protocol";
import { PAGE_LIMITS } from "@contentbee/shared/rules/trend-page";
import { describe, expect, it, vi } from "vitest";
import { JobQueue, localDay, TREND_STOP_CODES, type ExecuteCtx, type Outcome } from "../queue";
import { K, MemoryKV } from "../store";
import { TREND_STOP_CODES as SERVER_STOP_CODES } from "@contentbee/shared/rules/trends";

const NOW = Date.parse("2026-12-21T10:00:00Z");
const WS = "0193f0a0-0000-7000-8000-000000000001";
let n = 0;
const read = (o: Record<string, unknown> = {}): Job => ({
  jobId: `t${++n}`,
  key: `trends:${n}`,
  workspaceId: WS,
  expiresAt: "2026-12-21T11:00:00Z",
  body: { kind: "readTrends", platform: "instagram", target: { kind: "hashtag", value: "bakery" }, maxPages: 4, pauseMs: { min: 4000, max: 60000 }, dailyPages: 30, ...o } as Job["body"],
});
const post = (): Job => ({
  jobId: `p${++n}`,
  key: `post:${n}`,
  workspaceId: WS,
  expiresAt: "2026-12-21T11:00:00Z",
  body: { kind: "publish", platform: "facebook", account: { id: "1", name: "B", handle: "" }, format: "text", caption: "Hi", media: [], mode: "post" } as Job["body"],
});

function setup(run: (job: Job, ctx: ExecuteCtx) => Promise<Outcome>) {
  const kv = new MemoryKV();
  const sent: ClientMsg[] = [];
  const seen: Job[] = [];
  const exec = vi.fn(async (job: Job, ctx: ExecuteCtx) => {
    seen.push(job);
    return run(job, ctx);
  });
  const q = new JobQueue({ kv, execute: exec, send: (m) => sent.push(m), now: () => NOW, sleep: async () => {} });
  const final = (id: string) => sent.find((m) => (m.t === "result" || m.t === "error") && m.jobId === id) as Extract<ClientMsg, { t: "result" | "error" }> | undefined;
  return { q, kv, sent, exec, seen, final };
}

const pagesRead = (pages: number) => async (_job: Job, ctx: ExecuteCtx): Promise<Outcome> => {
  for (let i = 0; i < pages; i++) ctx.progress(`open_trendsPost`);
  return { ok: true, data: { items: [], pages } };
};

describe("JobQueue trend reads (R1)", () => {
  it("the extension's stop codes and page limits are the server's", () => {
    expect([...TREND_STOP_CODES].sort()).toEqual([...SERVER_STOP_CODES].sort());
    expect(PAGE_LIMITS).toEqual({ snippet: TREND_HARD.snippet, hashtags: TREND_HARD.hashtags, sound: TREND_HARD.sound });
  });

  it("counts every page opened per platform per local day, and refuses a read when the limit is reached", async () => {
    const s = setup(pagesRead(4));
    s.q.push(read({ dailyPages: 6 }));
    await s.q.idle();
    expect(await s.kv.get(K.trendPages)).toEqual({ byDay: { [localDay(NOW)]: { instagram: 4 } } });
    // 2 left: the job is cut to 2 pages
    const second = read({ dailyPages: 6 });
    s.q.push(second);
    await s.q.idle();
    expect((s.seen.at(-1)!.body as { maxPages: number }).maxPages).toBe(2);
    // the limit reached: refused before anything opens
    const third = read({ dailyPages: 6 });
    s.q.push(third);
    await s.q.idle();
    expect(s.exec).toHaveBeenCalledTimes(2);
    expect(s.final(third.jobId)).toMatchObject({ t: "error", code: "daily_cap", stage: "before_submit" });
    // another platform has its own count
    s.q.push(read({ platform: "facebook", target: { kind: "competitor", value: "rival" }, dailyPages: 6 }));
    await s.q.idle();
    expect(s.exec).toHaveBeenCalledTimes(3);
  });

  it("never reads more pages per job than the hard limit", async () => {
    const s = setup(pagesRead(1));
    s.q.push(read({ maxPages: 6, dailyPages: 60 }));
    await s.q.idle();
    expect((s.seen[0].body as { maxPages: number }).maxPages).toBeLessThanOrEqual(TREND_HARD.pagesPerJob);
  });

  it("a checkpoint stops trend reading on that platform until a Resume later than the stop; pages read before it count", async () => {
    let fail = true;
    const s = setup(async (_job, ctx) => {
      ctx.progress("open_trendsGrid");
      return fail ? { ok: false, code: "checkpoint", message: "check", stage: "before_submit" } : { ok: true, data: { items: [], pages: 1 } };
    });
    const first = read();
    const waitingSame = read();
    const waitingOther = read({ platform: "facebook", target: { kind: "competitor", value: "rival" } });
    s.q.push(first);
    s.q.push(waitingSame);
    s.q.push(waitingOther);
    await s.q.idle();
    expect(s.final(first.jobId)).toMatchObject({ code: "checkpoint" });
    // the waiting Instagram read was withdrawn without opening anything; Facebook still read
    expect(s.final(waitingSame.jobId)).toMatchObject({ code: "cancelled" });
    expect(s.final(waitingOther.jobId)).toMatchObject({ t: "error", code: "checkpoint" });
    expect(s.exec).toHaveBeenCalledTimes(2);
    expect(await s.kv.get(K.trendStop)).toEqual({ instagram: { code: "checkpoint", at: new Date(NOW).toISOString() }, facebook: { code: "checkpoint", at: new Date(NOW).toISOString() } });
    expect(((await s.kv.get(K.trendPages)) as { byDay: Record<string, Record<string, number>> }).byDay[localDay(NOW)]).toEqual({ instagram: 1, facebook: 1 });
    fail = false;
    // held: no Resume, or an older one
    const held = read({ resumedAt: "2026-12-20T00:00:00.000Z" });
    s.q.push(held);
    await s.q.idle();
    expect(s.final(held.jobId)).toMatchObject({ code: "checkpoint", stage: "before_submit" });
    expect(s.exec).toHaveBeenCalledTimes(2);
    // a later Resume lifts it
    const resumed = read({ resumedAt: "2026-12-21T10:30:00.000Z" });
    s.q.push(resumed);
    await s.q.idle();
    expect(s.final(resumed.jobId)).toMatchObject({ t: "result" });
    expect(await s.kv.get(K.trendStop)).toEqual({ facebook: expect.anything() });
  });

  it("not logged in and a block stop too; a timeout or a changed page doesn't", async () => {
    for (const code of ["not_logged_in", "blocked_by_platform", "ui_changed", "timeout"] as const) {
      const s = setup(async () => ({ ok: false, code, message: "x", stage: "before_submit" }));
      s.q.push(read());
      await s.q.idle();
      expect(!!(await s.kv.get(K.trendStop)), code).toBe(code === "not_logged_in" || code === "blocked_by_platform");
    }
  });

  it("posts go before waiting trend reads, and a post stops a running trend read", async () => {
    let first = true;
    const s = setup(async (job, ctx) => {
      if (job.body.kind === "readTrends" && first) {
        first = false;
        // runs until something stops it
        await new Promise<void>((r) => ctx.signal.addEventListener("abort", () => r()));
        return ctx.signal.aborted ? { ok: false, code: "cancelled", message: "Stopped.", stage: "before_submit" } : { ok: true, data: { items: [], pages: 1 } };
      }
      return { ok: true, data: { found: true, url: "https://www.facebook.com/1/posts/x", postId: "x" } };
    });
    const r1 = read();
    const r2 = read();
    s.q.push(r1);
    await new Promise((r) => setTimeout(r, 5));
    s.q.push(r2);
    const p = post();
    s.q.push(p);
    await s.q.idle();
    expect(s.final(r1.jobId)).toMatchObject({ code: "cancelled" });
    expect(s.seen.map((j) => j.jobId)).toEqual([r1.jobId, p.jobId, r2.jobId]);
  });
});

/* (R2) Own-insights reads follow the same rules: last in line, stopped by a post, one page budget with trend reads, the
   same stop until a later Resume. */
const insights = (o: Record<string, unknown> = {}): Job => ({
  jobId: `i${++n}`,
  key: `insights:${n}`,
  workspaceId: WS,
  expiresAt: "2026-12-21T11:00:00Z",
  body: { kind: "readInsights", platform: "instagram", account: { id: "bee", name: "Bee", handle: "bee" }, maxPages: 5, pauseMs: { min: 4000, max: 60000 }, dailyPages: 30, ...o } as Job["body"],
});

describe("JobQueue own-insights reads (R2)", () => {
  it("share the daily page budget with trend reads and are cut to what is left", async () => {
    const s = setup(async (job, ctx) => {
      const pages = job.body.kind === "readInsights" ? job.body.maxPages : 4;
      for (let i = 0; i < pages; i++) ctx.progress("open_x");
      return { ok: true, data: job.body.kind === "readInsights" ? { pages, sources: ["profile"], followers: 10 } : { items: [], pages } };
    });
    s.q.push(read({ dailyPages: 6 }));
    s.q.push(insights({ dailyPages: 6 }));
    await s.q.idle();
    // 4 trend pages + the 2 left for insights
    expect(s.seen.map((j) => (j.body as { maxPages: number }).maxPages)).toEqual([4, 2]);
    expect(await s.kv.get(K.trendPages)).toEqual({ byDay: { [localDay(NOW)]: { instagram: 6 } } });
    const third = insights({ dailyPages: 6 });
    s.q.push(third);
    await s.q.idle();
    expect(s.final(third.jobId)).toMatchObject({ t: "error", code: "daily_cap" });
  });

  it("a post goes first and stops a running insights read", async () => {
    let release: () => void = () => {};
    const s = setup(
      (job, ctx) =>
        new Promise<Outcome>((resolve) => {
          if (job.body.kind !== "readInsights") return resolve({ ok: true, data: { found: true } });
          release = () => resolve({ ok: true, data: { pages: 1, sources: [] } });
          ctx.signal.addEventListener("abort", () => resolve({ ok: false, code: "cancelled", message: "x", stage: "before_submit" }));
        }),
    );
    const i = insights();
    s.q.push(i);
    await new Promise((r) => setTimeout(r, 10));
    const p = post();
    s.q.push(p);
    await s.q.idle();
    release();
    expect(s.final(i.jobId)).toMatchObject({ t: "error", code: "cancelled" });
    expect(s.final(p.jobId)).toMatchObject({ t: "result" });
  });

  it("a checkpoint on an insights read stops trend reads on that platform too, until a later Resume", async () => {
    const s = setup(async (job) => (job.body.kind === "readInsights" ? { ok: false, code: "checkpoint", message: "check", stage: "before_submit" } : { ok: true, data: { items: [], pages: 1 } }));
    const i = insights();
    s.q.push(i);
    await s.q.idle();
    expect(s.final(i.jobId)).toMatchObject({ code: "checkpoint" });
    const t = read();
    s.q.push(t);
    await s.q.idle();
    expect(s.final(t.jobId)).toMatchObject({ code: "checkpoint" });
    const resumed = read({ resumedAt: new Date(NOW + 1000).toISOString() });
    s.q.push(resumed);
    await s.q.idle();
    expect(s.final(resumed.jobId)).toMatchObject({ t: "result" });
  });
});

/* (R2 fix, live 2026-12-23: workspace America/Chicago, browser UTC+6) The budget counts in the day the server names,
   so a new workspace day reads again even when the browser's own day is the same; the hard cap per local day stays;
   a daily_cap refusal counts no pages. */
describe("JobQueue reading budget day (R2 fix)", () => {
  it("counts per the job's day: a new workspace day has its own budget while the browser's local day hasn't changed", async () => {
    const s = setup(async (job, ctx) => {
      const pages = (job.body as { maxPages: number }).maxPages;
      for (let i = 0; i < pages; i++) ctx.progress("open_x");
      return { ok: true, data: { pages, sources: ["profile"], followers: 1 } };
    });
    s.q.push(insights({ dailyPages: 5, maxPages: 5, day: "2026-12-20" }));
    await s.q.idle();
    const refused = insights({ dailyPages: 5, day: "2026-12-20" });
    s.q.push(refused);
    await s.q.idle();
    expect(s.final(refused.jobId)).toMatchObject({ code: "daily_cap" });
    // the refusal counted nothing
    expect(((await s.kv.get(K.trendPages)) as { byDay: Record<string, Record<string, number>> }).byDay["2026-12-20"]).toEqual({ instagram: 5 });
    // the workspace's next day (same local day of this browser): read again
    const next = insights({ dailyPages: 5, maxPages: 5, day: "2026-12-21" });
    s.q.push(next);
    await s.q.idle();
    expect(s.final(next.jobId)).toMatchObject({ t: "result" });
    expect(await s.kv.get(K.trendHard)).toEqual({ day: localDay(NOW), byPlatform: { instagram: 10 } });
  });

  it("the hard cap per local day of this browser still holds across workspace days", async () => {
    const s = setup(pagesRead(1));
    await s.kv.set(K.trendHard, { day: localDay(NOW), byPlatform: { instagram: TREND_HARD.dailyPages } });
    const j = read({ dailyPages: 30, day: "2026-12-22" });
    s.q.push(j);
    await s.q.idle();
    expect(s.final(j.jobId)).toMatchObject({ code: "daily_cap", stage: "before_submit" });
    expect(s.exec).not.toHaveBeenCalled();
  });
});
