import type { ClientMsg, Job } from "@contentbee/shared/rules/browser-protocol";
import { describe, expect, it, vi } from "vitest";
import { JobQueue, localDay, type Outcome } from "../queue";
import { K, MemoryKV } from "../store";

const NOW = Date.parse("2026-12-21T10:00:00Z");
const WS = "0193f0a0-0000-7000-8000-000000000001";
const account = { id: "100200300", name: "Bee Bakery", handle: "" };
let n = 0;
const post = (key: string, o: Record<string, unknown> = {}): Job => ({
  jobId: `j${++n}`,
  key,
  workspaceId: WS,
  expiresAt: "2026-12-21T11:00:00Z",
  body: { kind: "publish", platform: "facebook", account, format: "text", caption: "Hello", media: [], mode: "post", ...o } as Job["body"],
});
const url = "https://www.facebook.com/100200300/posts/pfbid1";

function setup(execute?: (job: Job) => Promise<Outcome>) {
  const kv = new MemoryKV();
  const sent: ClientMsg[] = [];
  const order: string[] = [];
  let running = 0;
  let maxRunning = 0;
  const exec = vi.fn(async (job: Job, ctx: { submitted(): void }) => {
    running++;
    maxRunning = Math.max(maxRunning, running);
    order.push(job.jobId);
    await new Promise((r) => setTimeout(r, 5));
    running--;
    ctx.submitted();
    return execute ? execute(job) : ({ ok: true, data: { found: true, url, postId: "pfbid1" } } as Outcome);
  });
  const sleep = vi.fn(async () => {});
  const q = new JobQueue({ kv, execute: exec, send: (m) => sent.push(m), now: () => NOW, sleep, betweenJobsMs: () => 1234 });
  return { q, kv, sent, exec, order, sleep, max: () => maxRunning };
}

describe("JobQueue", () => {
  it("runs one job at a time, in order, with a pause between page jobs", async () => {
    const s = setup();
    const jobs = [post("a"), post("b"), post("c")];
    jobs.forEach((j) => s.q.push(j));
    await s.q.idle();
    expect(s.max()).toBe(1);
    expect(s.order).toEqual(jobs.map((j) => j.jobId));
    expect(s.sleep).toHaveBeenCalledWith(1234);
    expect(s.sent.filter((m) => m.t === "result")).toHaveLength(3);
  });

  it("never posts a key twice: the second job gets the stored result with repeated: true", async () => {
    const s = setup();
    const first = post("same");
    const second = post("same");
    s.q.push(first);
    s.q.push(second);
    await s.q.idle();
    expect(s.exec).toHaveBeenCalledTimes(1);
    const r2 = s.sent.find((m) => m.t === "result" && m.jobId === second.jobId) as Extract<ClientMsg, { t: "result" }>;
    expect(r2.data).toMatchObject({ found: true, url, repeated: true });
  });

  it("ignores a job id it already has", async () => {
    const s = setup();
    const j = post("x");
    s.q.push(j);
    s.q.push(j);
    await s.q.idle();
    expect(s.exec).toHaveBeenCalledTimes(1);
  });

  it("stops at the daily cap per account (counted per local day)", async () => {
    const s = setup();
    await s.kv.set(K.dailyCap, 2);
    ["1", "2", "3"].forEach((k) => s.q.push(post(k)));
    await s.q.idle();
    expect(s.exec).toHaveBeenCalledTimes(2);
    const err = s.sent.find((m) => m.t === "error") as Extract<ClientMsg, { t: "error" }>;
    expect(err.code).toBe("daily_cap");
    expect(err.stage).toBe("before_submit");
    expect(await s.kv.get(K.counts)).toEqual({ day: localDay(NOW), byAccount: { [account.id]: 2 } });
    // another account still has room; a check doesn't count
    s.q.push(post("4", { account: { id: "999888777", name: "Other", handle: "" } }));
    s.q.push(post("5", { mode: "check" }));
    await s.q.idle();
    expect(s.exec).toHaveBeenCalledTimes(4);
  });

  it("answers paused while paused (local or by TrendBerry), but still finds accounts", async () => {
    const s = setup(async () => ({ ok: true, data: { accounts: [], loggedIn: { facebook: true } } }));
    await s.kv.set(K.paused, true);
    s.q.push(post("p"));
    s.q.push({ jobId: "la", key: "la", workspaceId: WS, expiresAt: "2026-12-21T11:00:00Z", body: { kind: "listAccounts", platforms: ["facebook"] } });
    await s.q.idle();
    expect(s.sent.find((m) => m.t === "error")).toMatchObject({ code: "paused" });
    expect(s.sent.find((m) => m.t === "result")).toMatchObject({ jobId: "la" });
    await s.kv.set(K.paused, false);
    await s.kv.set(K.serverPaused, true);
    s.q.push(post("p2"));
    await s.q.idle();
    expect(s.sent.at(-1)).toMatchObject({ t: "error", code: "paused" });
  });

  it("refuses expired jobs without running them, and answers ping at once", async () => {
    const s = setup();
    s.q.push({ ...post("e"), expiresAt: "2026-12-21T09:00:00Z" });
    s.q.push({ jobId: "p", key: "p", workspaceId: WS, expiresAt: "2026-12-21T11:00:00Z", body: { kind: "ping" } });
    await s.q.idle();
    expect(s.exec).not.toHaveBeenCalled();
    expect(s.sent[0]).toMatchObject({ t: "error", code: "expired" });
    expect(s.sent[1]).toMatchObject({ t: "result", jobId: "p" });
  });

  it("passes a driver error on with its stage, and doesn't remember a failed key", async () => {
    const s = setup(async () => ({ ok: false, code: "ui_changed", message: "changed", stage: "before_submit" }));
    s.q.push(post("f"));
    await s.q.idle();
    expect(s.sent[0]).toMatchObject({ t: "error", code: "ui_changed", stage: "before_submit" });
    expect(await s.kv.get(K.done)).toBeUndefined();
  });

  it("refuses a result that breaks the protocol (e.g. a URL off the platform)", async () => {
    const s = setup(async () => ({ ok: true, data: { found: true, url: "https://evil.example/x" } }));
    s.q.push(post("bad"));
    await s.q.idle();
    expect(s.sent[0]).toMatchObject({ t: "error", code: "internal", stage: "after_submit" });
  });

  it("times out with the stage known so far", async () => {
    const kv = new MemoryKV();
    const sent: ClientMsg[] = [];
    const q = new JobQueue({
      kv,
      send: (m) => sent.push(m),
      now: () => NOW,
      timeoutMs: () => 30,
      execute: (_j, ctx) =>
        new Promise((resolve) => {
          ctx.submitted();
          ctx.signal.addEventListener("abort", () => resolve({ ok: false, code: "cancelled", message: "x", stage: "after_submit" }));
        }),
    });
    q.push(post("t"));
    await q.idle();
    expect(sent[0]).toMatchObject({ t: "error", code: "timeout", stage: "after_submit" });
  });

  it("cancels a waiting job and a running one", async () => {
    const kv = new MemoryKV();
    const sent: ClientMsg[] = [];
    const q = new JobQueue({
      kv,
      send: (m) => sent.push(m),
      now: () => NOW,
      sleep: async () => {},
      execute: (_j, ctx) => new Promise((resolve) => ctx.signal.addEventListener("abort", () => resolve({ ok: false, code: "ui_changed", message: "x", stage: "before_submit" }))),
    });
    const a = post("a");
    const b = post("b");
    q.push(a);
    q.push(b);
    q.cancel(b.jobId);
    await new Promise((r) => setTimeout(r, 5));
    q.cancel(a.jobId);
    await q.idle();
    expect(sent.map((m) => (m.t === "error" ? `${m.jobId}:${m.code}` : m.t))).toEqual([`${b.jobId}:cancelled`, `${a.jobId}:cancelled`]);
  });

  it("keeps a short log without captions", async () => {
    const s = setup();
    s.q.push(post("l", { caption: "Secret caption" }));
    await s.q.idle();
    const log = await s.kv.get<unknown[]>(K.log);
    expect(log).toEqual([{ kind: "publish", platform: "facebook", at: new Date(NOW).toISOString(), ok: true }]);
    expect(JSON.stringify(log)).not.toContain("Secret");
  });
});
