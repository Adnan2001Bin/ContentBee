/* The AI layer on a real database (specs/ai/testing.md §4, TEST_INFRA=1): every call writes ai_usage, a reached
   cap refuses before any call, parallel calls can't both pass a cap that fits one, notices go out once per period,
   the runner's repair and retry rules, AI jobs (idempotent start, events, failure text), brain_version triggers,
   and workspace isolation of the AI tables. */
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { FakeClock } from "@contentbee/config";
import { aiRepo, notificationsRepo, productsRepo, withSystem, withWorkspace, workspacesRepo } from "@contentbee/db";
import { createTestDatabase, makeMember, makeProduct, makeWorkspace, pgFailure, type TestDb } from "@contentbee/db/testing";
import type { LiveEvent } from "@contentbee/shared/contract";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { readProductPhoto } from "../agents/brain";
import { loadBrain } from "../brain";
import { runJob, startJob } from "../jobs";
import { Meter } from "../meter";
import { FakeLlm } from "../providers/fake";
import { callLlm } from "../run";
import { fakeHandlers } from "../runtime";
import { fakeAi, TEST_CAPS } from "../testing";
import { AiError } from "../types";

const run = process.env.TEST_INFRA === "1";
const NOW = "2026-04-06T15:00:00Z";
const IMG = { mime: "image/png" as const, data: Buffer.from("a-small-test-photo") };

describe.skipIf(!run)("AI meter, runner and jobs (A1)", () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDatabase(inject("dbTemplate"));
  });
  afterAll(async () => db?.drop());

  async function world(caps = TEST_CAPS) {
    const ws = await makeWorkspace(db.db, { timezone: "UTC" });
    const owner = await makeMember(db.db, ws.id, "owner");
    const clock = new FakeClock(NOW);
    const events: LiveEvent[] = [];
    const notices: { scope: string; level: number }[] = [];
    const ai = fakeAi({ db: db.db, clock, caps: { ...caps }, events: { emit: async (_w, e) => void events.push(e) }, notifier: { notify: async (_w, n) => void (n.kind === "ai_budget" && notices.push({ scope: n.scope, level: n.level })) } });
    const ref = { workspaceId: ws.id, memberId: owner.id };
    const rows = () => withWorkspace(db.db, ws.id, (s) => aiRepo.usageRows(s));
    return { ws, owner, clock, ai, ref, events, notices, rows };
  }

  it("every call writes one ai_usage row with tokens, model and cost; the estimate is replaced by the real cost", async () => {
    const { ai, ref, rows } = await world();
    const r = await readProductPhoto(ai, ref, { images: [IMG], language: "en", categories: ["Top"] });
    expect(r.suggestion.name).toBeTruthy();
    const [u] = await rows();
    expect(u).toMatchObject({ task: "photo.read", provider: "fake", model: "fake-fast", status: "recorded", memberId: ref.memberId });
    expect(u.costMicros).toBeGreaterThan(0);
    expect(u.costMicros).toBeLessThanOrEqual(u.estimateMicros);
    expect(u.inputTokens).toBeGreaterThan(1600);
  });

  it("a reached cap refuses before calling the model, with the person's message; notices once at 100%", async () => {
    const w = await world({ monthlyUsd: 0.000001, dailyUsd: 3, globalMonthlyUsd: 30 });
    const err = (await readProductPhoto(w.ai, w.ref, { images: [IMG], language: "en", categories: [] }).catch((e: unknown) => e)) as AiError;
    expect(err).toBeInstanceOf(AiError);
    expect(err.kind).toBe("cap");
    expect(err.message).toMatch(/This month's AI budget/);
    expect(w.ai.fake.calls).toHaveLength(0);
    expect(await w.rows()).toHaveLength(0);
    await readProductPhoto(w.ai, w.ref, { images: [IMG], language: "en", categories: [] }).catch(() => {});
    expect(w.notices).toEqual([{ scope: "month", level: 100 }]);
    const inapp = await withWorkspace(db.db, w.ws.id, (s) => notificationsRepo.list(s, 50, w.owner.id));
    expect(inapp.filter((n) => n.kind === "ai_budget")).toHaveLength(1);
  });

  it("the day cap is counted in the workspace's own day", async () => {
    const w = await world({ monthlyUsd: 15, dailyUsd: 0.000001, globalMonthlyUsd: 30 });
    await expect(readProductPhoto(w.ai, w.ref, { images: [IMG], language: "en", categories: [] })).rejects.toMatchObject({ kind: "cap", message: expect.stringMatching(/Today's AI budget/) });
  });

  it("80% sends one notice; the next call past it doesn't send another", async () => {
    const w = await world();
    const est = 2000; // micros
    const meter = new Meter({ db: db.db, clock: w.clock, caps: { monthlyUsd: 0.01, dailyUsd: 3, globalMonthlyUsd: 30 }, notifier: { notify: async (_w, n) => void (n.kind === "ai_budget" && w.notices.push({ scope: n.scope, level: n.level })) } });
    const usage = { inputTokens: 1, cachedTokens: 0, cacheWriteTokens: 0, outputTokens: 1, searches: 0, images: 0, renders: 0, costMicros: 8_500 };
    const id = await meter.reserve(w.ref, "photo.read", "fake", "fake-fast", est);
    await meter.record(w.ref, id, "fake-fast", usage);
    const id2 = await meter.reserve(w.ref, "photo.read", "fake", "fake-fast", 100);
    await meter.record(w.ref, id2, "fake-fast", { ...usage, costMicros: 100 });
    expect(w.notices).toEqual([{ scope: "month", level: 80 }]);
  });

  it("80% also goes out when a reservation's worst case crosses it, before recorded spend does (never 100% from an estimate)", async () => {
    const w = await world();
    const meter = new Meter({ db: db.db, clock: w.clock, caps: { monthlyUsd: 0.01, dailyUsd: 3, globalMonthlyUsd: 30 }, notifier: { notify: async (_w, n) => void (n.kind === "ai_budget" && w.notices.push({ scope: n.scope, level: n.level })) } });
    const usage = { inputTokens: 1, cachedTokens: 0, cacheWriteTokens: 0, outputTokens: 1, searches: 0, images: 0, renders: 0, costMicros: 500 };
    // The worst case (8,500 of 10,000) crosses 80% the moment it is held.
    const id = await meter.reserve(w.ref, "post.generate", "fake", "fake-writer", 8_500);
    expect(w.notices).toEqual([{ scope: "month", level: 80 }]);
    // The real cost is small: no 100% notice, and no second 80% one.
    await meter.record(w.ref, id, "fake-writer", usage);
    expect(w.notices).toEqual([{ scope: "month", level: 80 }]);
    // A worst case that doesn't fit is refused: now the 100% notice.
    await expect(meter.reserve(w.ref, "post.generate", "fake", "fake-writer", 9_800)).rejects.toMatchObject({ kind: "cap", opts: { detail: "month" } });
    expect(w.notices).toEqual([{ scope: "month", level: 80 }, { scope: "month", level: 100 }]);
  });

  it("80% from recorded spend when every reservation stayed under it", async () => {
    const w = await world();
    const meter = new Meter({ db: db.db, clock: w.clock, caps: { monthlyUsd: 0.01, dailyUsd: 3, globalMonthlyUsd: 30 }, notifier: { notify: async (_w, n) => void (n.kind === "ai_budget" && w.notices.push({ scope: n.scope, level: n.level })) } });
    const id = await meter.reserve(w.ref, "photo.read", "fake", "fake-fast", 1_000);
    expect(w.notices).toEqual([]);
    await meter.record(w.ref, id, "fake-fast", { inputTokens: 1, cachedTokens: 0, cacheWriteTokens: 0, outputTokens: 1, searches: 0, images: 0, renders: 0, costMicros: 8_200 });
    expect(w.notices).toEqual([{ scope: "month", level: 80 }]);
  });

  it("parallel calls with room for one: exactly one passes the cap", async () => {
    const w = await world();
    const meter = new Meter({ db: db.db, clock: w.clock, caps: { monthlyUsd: 0.015, dailyUsd: 3, globalMonthlyUsd: 30 } });
    const tries = await Promise.allSettled(Array.from({ length: 6 }, () => meter.reserve(w.ref, "photo.read", "fake", "fake-fast", 10_000)));
    expect(tries.filter((t) => t.status === "fulfilled")).toHaveLength(1);
    expect(tries.filter((t) => t.status === "rejected").every((t) => ((t as PromiseRejectedResult).reason as AiError).kind === "cap")).toBe(true);
  });

  it("the global cap holds across workspaces; a release gives the estimate back", async () => {
    const period = "2031-01";
    const clock = new FakeClock("2031-01-10T12:00:00Z");
    const a = await world();
    const b = await world();
    const meter = new Meter({ db: db.db, clock, caps: { monthlyUsd: 15, dailyUsd: 3, globalMonthlyUsd: 0.02 } });
    const held = await meter.reserve(a.ref, "photo.read", "fake", "fake-fast", 15_000);
    await expect(meter.reserve(b.ref, "photo.read", "fake", "fake-fast", 15_000)).rejects.toMatchObject({ kind: "cap", message: expect.stringMatching(/TrendBerry's AI budget/) });
    await meter.release(a.ref, held);
    await meter.reserve(b.ref, "photo.read", "fake", "fake-fast", 15_000);
    expect(await withSystem(db.db, (s) => aiRepo.globalSpend(s as never, period))).toBe(15_000);
  });

  it("runner: a schema failure gets one repair try, then the writer model; each attempt is metered", async () => {
    const w = await world();
    w.ai.fake.failNext("schema", "schema");
    const r = await readProductPhoto(w.ai, w.ref, { images: [IMG], language: "en", categories: [] });
    expect(r.model).toBe("fake-writer");
    expect(w.ai.fake.calls.map((c) => c.model)).toEqual(["fake-fast", "fake-fast", "fake-writer"]);
    expect(JSON.stringify(w.ai.fake.calls[1].req.input)).toContain("did not match the required JSON shape");
    expect((await w.rows()).filter((u) => u.status === "recorded")).toHaveLength(3);
  });

  it("runner: a cut-off answer retries once with a larger limit; refusals and outages surface", async () => {
    const w = await world();
    w.ai.fake.failNext("truncated");
    await readProductPhoto(w.ai, w.ref, { images: [IMG], language: "en", categories: [] });
    expect(w.ai.fake.calls[1].req.maxOutputTokens).toBe(w.ai.fake.calls[0].req.maxOutputTokens * 2);
    w.ai.fake.failNext("refused");
    await expect(readProductPhoto(w.ai, w.ref, { images: [IMG], language: "en", categories: [] })).rejects.toMatchObject({ kind: "refused" });
    w.ai.fake.failNext("unavailable");
    await expect(readProductPhoto(w.ai, w.ref, { images: [IMG], language: "en", categories: [] })).rejects.toMatchObject({ kind: "unavailable" });
    // The outage cost nothing: its reservation was released.
    expect((await w.rows()).filter((u) => u.status === "released")).toHaveLength(1);
  });

  it("an unknown task in callLlm still meters and parses", async () => {
    const w = await world();
    const fake = new FakeLlm({ "learn.lessons": () => ({ ok: true }) });
    const r = await callLlm({ provider: fake, meter: w.ai.meter }, w.ref, { task: "learn.lessons", model: "fast", system: "s", input: [{ text: "x" }], schema: z.object({ ok: z.boolean() }), maxOutputTokens: 50 });
    expect(r.value.ok).toBe(true);
    expect((await w.rows())[0].task).toBe("learn.lessons");
  });

  it("jobs: a repeat while queued returns the same job; the run emits progress and done; the result is cleaned", async () => {
    const w = await world();
    const page = { url: "https://shop.example/", title: "Our shop", description: "", text: "Handmade clothes.\nFree delivery\nGift wrapping" };
    const ai = { ...w.ai, fetchPage: async () => page };
    const a = await startJob(ai, w.ref, "website.read", { url: "shop.example" }, "profile");
    const b = await startJob(ai, w.ref, "website.read", { url: "shop.example" }, "profile");
    expect(b.id).toBe(a.id);
    expect(w.ai.memQueue.added).toHaveLength(1);
    expect(await runJob(ai, w.ai.memQueue.drain()[0])).toBe("done");
    const done = await withWorkspace(db.db, w.ws.id, (s) => aiRepo.getRun(s, a.id));
    expect(done?.status).toBe("done");
    expect((done?.output as { about: string }).about).toContain("Our shop");
    expect(w.events.map((e) => e.type)).toEqual(["ai.progress", "ai.progress", "ai.done"]);
    // Finished: the same input starts a new job.
    const c = await startJob(ai, w.ref, "website.read", { url: "shop.example" }, "profile");
    expect(c.id).not.toBe(a.id);
  });

  it("jobs: a passing failure requeues (not final), then fails with a plain sentence and ai.failed", async () => {
    const w = await world();
    const ai = { ...w.ai, fetchPage: async () => ({ url: "u", title: "t", description: "", text: "x" }) };
    const j = await startJob(ai, w.ref, "website.read", { url: "x.example" });
    const ref = w.ai.memQueue.drain()[0];
    w.ai.fake.failNext("unavailable", "unavailable");
    await expect(runJob(ai, ref, { final: false })).rejects.toMatchObject({ kind: "unavailable" });
    expect((await withWorkspace(db.db, w.ws.id, (s) => aiRepo.getRun(s, j.id)))?.status).toBe("queued");
    expect(await runJob(ai, ref, { final: true })).toBe("failed");
    const r = await withWorkspace(db.db, w.ws.id, (s) => aiRepo.getRun(s, j.id));
    expect(r?.error).toMatch(/busy/);
    expect(w.events.at(-1)).toEqual({ type: "ai.failed", jobId: j.id });
  });

  it("jobs: at most 2 run at once per workspace; the third waits", async () => {
    const w = await world();
    const ai = { ...w.ai, fetchPage: async () => ({ url: "u", title: "t", description: "", text: "x" }) };
    for (const u of ["a", "b", "c"]) await startJob(ai, w.ref, "website.read", { url: `${u}.example` });
    const refs = w.ai.memQueue.drain();
    await withWorkspace(db.db, w.ws.id, async (s) => {
      for (const r of refs.slice(0, 2)) await aiRepo.startRun(s, r.runId, { owner: "other", until: new Date(Date.now() + 864e5), now: new Date() });
    });
    expect(await runJob(ai, refs[2])).toBe("waiting");
  });

  it("brain_version moves when the business or its products change, not on unrelated updates", async () => {
    const w = await world();
    const v = () => withWorkspace(db.db, w.ws.id, (s) => aiRepo.brainVersion(s));
    const v0 = await v();
    await withWorkspace(db.db, w.ws.id, (s) => workspacesRepo.update(s, { about: "New about" }));
    const v1 = await v();
    expect(v1).toBe(v0 + 1);
    const p = await makeProduct(db.db, w.ws.id, { name: "Shirt" });
    const v2 = await v();
    expect(v2).toBeGreaterThan(v1);
    await withWorkspace(db.db, w.ws.id, (s) => productsRepo.update(s, p.id, { stock: 4 }));
    expect(await v()).toBeGreaterThan(v2);
    const v3 = await v();
    await withWorkspace(db.db, w.ws.id, (s) => workspacesRepo.update(s, { status: "active" }));
    expect(await v()).toBe(v3);
    const brain = await withWorkspace(db.db, w.ws.id, (s) => loadBrain(s));
    expect(brain.version).toBe(v3);
    expect(brain.text).toContain("Shirt");
    expect(brain.text).toContain("New about");
  });

  it("AI tables are isolated per workspace and usage can't be deleted by the app role", async () => {
    const a = await world();
    const b = await world();
    await readProductPhoto(a.ai, a.ref, { images: [IMG], language: "en", categories: [] });
    await withWorkspace(db.db, a.ws.id, (s) => aiRepo.cachePut(s, "k", { x: 1 }, new Date("2030-01-01"), new Date(NOW)));
    expect(await b.rows()).toHaveLength(0);
    expect(await withWorkspace(db.db, b.ws.id, (s) => aiRepo.cacheGet(s, "k", new Date(NOW)))).toBeNull();
    expect(await withWorkspace(db.db, a.ws.id, (s) => aiRepo.cacheGet(s, "k", new Date(NOW)))).toEqual({ x: 1 });
    const msg = await pgFailure(withWorkspace(db.db, a.ws.id, (s) => s.tx.execute(sql`delete from ai_usage`)));
    expect(msg).toMatch(/permission denied/);
  });

  it("the fake's handlers cover the A1–A9, A7.5, R1 and R4 tasks", () => {
    expect(Object.keys(fakeHandlers()).sort()).toEqual(["chat.reply", "comment.reply", "image.analyze", "learn.lessons", "photo.read", "plan.campaign", "plan.week", "post.generate", "post.review", "post.rewrite", "research.run", "trend.check", "trends.suggest", "video.storyboard", "website.read"]);
  });
});
