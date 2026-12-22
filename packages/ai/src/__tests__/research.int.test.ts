/* The research job on a real database (A4, TEST_INFRA=1): a `research.run` job searches (FakeSearch) and writes the
   report with code-set labels, sources and competitor notes, meters both calls (the search count in ai_usage); a
   reached cap or a failing AI leaves the simple version with the reason (a finished job, never a failed one); the
   weekly sweep starts one job per workspace on its week-start day; and an Autopilot pre-write that can't run (out of
   stock) tells the team in the app once, with the reason and a link (A3 browser re-test bug 1). */
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { FakeClock } from "@contentbee/config";
import { aiRepo, auditRepo, notificationsRepo, researchRepo, withSystem, withWorkspace } from "@contentbee/db";
import { createTestDatabase, makeMember, makePost, makeProduct, makeWorkspace, type TestDb } from "@contentbee/db/testing";
import { campaigns, insights, workspacePlatformModes } from "@contentbee/db/schema";
import { uuidv7 } from "@contentbee/config";
import { runQueued, startJob } from "../jobs";
import { prewriteSweep } from "../prewrite";
import { loadResearch, researchSimple, researchSweep } from "../research-run";
import { fakeAi, TEST_CAPS } from "../testing";
import type { AiNotifier } from "../meter";

const run = process.env.TEST_INFRA === "1";
// Monday 2026-04-06, 15:00 UTC.
const NOW = "2026-04-06T15:00:00Z";

describe.skipIf(!run)("research job on the database (A4)", () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDatabase(inject("dbTemplate"));
  });
  afterAll(async () => db?.drop());

  async function world(o: { caps?: typeof TEST_CAPS; weekStart?: string; timezone?: string; createdAt?: Date } = {}) {
    const ws = await makeWorkspace(db.db, { weekStart: o.weekStart ?? "monday", timezone: o.timezone ?? "UTC", ...(o.createdAt ? { createdAt: o.createdAt } : {}) });
    const owner = await makeMember(db.db, ws.id, "owner");
    await makeProduct(db.db, ws.id, { name: "Linen Dress", price: 60, priceKnown: true, stock: 4 });
    await makeProduct(db.db, ws.id, { name: "Sold Out Scarf", price: 20, priceKnown: true, stock: 0 });
    await withSystem(db.db, (s) => s.tx.insert(insights).values({ id: uuidv7(), workspaceId: ws.id, position: 0, label: "verified", title: "Reels get 2× the reach of photos", evidence: "Based on 12 posts." }));
    const notices: unknown[] = [];
    const notifier: AiNotifier = { notify: async (_w, n) => void notices.push(n) };
    const ai = fakeAi({ db: db.db, clock: new FakeClock(NOW), caps: { ...(o.caps ?? TEST_CAPS) }, notifier });
    return { ws, owner, ai, notices, ref: { workspaceId: ws.id, memberId: owner.id } };
  }
  const latest = (ws: string) => withWorkspace(db.db, ws, (s) => researchRepo.latest(s));

  it("writes the report: labels set by code, sources with URL and date, competitor notes ESTIMATED, searches metered", async () => {
    const w = await world();
    const job = await startJob(w.ai, w.ref, "research.run", { via: "manual" }, "run");
    expect(await runQueued(w.ai, w.ai.memQueue.drain())).toEqual(["done"]);
    const r = (await latest(w.ws.id))!;
    expect(r).toMatchObject({ madeBy: "ai", fallback: null, searches: 2, runId: job.id });
    const s1 = r.findings.find((f) => f.title.startsWith("Searches for linen dresses rose 40%"))!;
    expect(s1.label).toBe("verified");
    expect(s1.sources).toEqual([expect.objectContaining({ kind: "web", url: "https://trends.example.org/linen-2026", date: "2026-12-10" })]);
    // (A5 fix) A figure on a quote the live page doesn't hold: dropped. Without a figure: an AI suggestion with no source,
    // the quote kept for audit only.
    expect(r.findings.some((f) => f.title.startsWith("Gift guides are up 75%"))).toBe(false);
    const unconfirmed = r.findings.find((f) => f.title.startsWith("Gift guides are popular"))!;
    expect(unconfirmed).toMatchObject({ label: "ai", sources: [], source: "AI suggestion" });
    expect(unconfirmed.basis).toMatch(/couldn't confirm this on the cited page/);
    expect(unconfirmed.rejected).toEqual([{ url: "https://news.example.com/holiday-gifting", quote: "Gift guides are popular again this season." }]);
    expect(r.findings.find((f) => f.title.startsWith("Behind-the-scenes"))!.label).toBe("ai");
    expect(r.competitors).toEqual([expect.objectContaining({ name: "Rival Boutique", label: "estimated", url: "https://www.facebook.com/example.rival.boutique", followers: 0 })]);
    expect((r.top as { ideas: string[] }).ideas).not.toContain("Giveaway: win a dress");
    // The search brief never mentions a product that is out of stock.
    expect(w.ai.fakeSearch!.calls[0].brief).toContain("Linen Dress");
    expect(w.ai.fakeSearch!.calls[0].brief).not.toContain("Sold Out Scarf");
    const usage = await withWorkspace(db.db, w.ws.id, (s) => aiRepo.usageRows(s));
    const rows = usage.filter((u) => u.task === "research.run");
    expect(rows).toHaveLength(2);
    expect(rows.reduce((n, u) => n + u.searches, 0)).toBe(2);
    const audit = await withWorkspace(db.db, w.ws.id, (s) => auditRepo.list(s));
    expect(audit.find((a) => a.action === "research.ran")?.detail).toMatchObject({ what: "Ran this week's research (2 web searches)" });
  });

  it("a reached cap leaves the simple version with the reason; a failing AI the same, and an AI report of this week stays", async () => {
    const w = await world({ caps: { monthlyUsd: 0.000001, dailyUsd: 0.000001, globalMonthlyUsd: 30 } });
    await startJob(w.ai, w.ref, "research.run", { via: "manual" }, "run");
    expect(await runQueued(w.ai, w.ai.memQueue.drain())).toEqual(["done"]);
    const r = (await latest(w.ws.id))!;
    expect(r).toMatchObject({ madeBy: "stand-in", fallback: "cap", searches: 0 });
    expect(w.ai.fake.calls).toHaveLength(0);
    expect(w.ai.fakeSearch!.calls).toHaveLength(0);
    // Own verified result → VERIFIED; product idea → AI SUGGESTION; never a competitor.
    expect(r.findings.find((f) => f.topic === "Audience")?.label).toBe("verified");
    expect(r.findings.find((f) => f.title.includes("Linen Dress"))?.label).toBe("ai");
    expect(r.competitors).toEqual([]);

    const w2 = await world();
    await startJob(w2.ai, w2.ref, "research.run", { via: "manual" }, "run");
    await runQueued(w2.ai, w2.ai.memQueue.drain());
    const first = (await latest(w2.ws.id))!;
    w2.ai.fake.failNext("invalid");
    await startJob(w2.ai, w2.ref, "research.run", { via: "again" }, "run");
    expect(await runQueued(w2.ai, w2.ai.memQueue.drain())).toEqual(["done"]);
    const again = (await latest(w2.ws.id))!;
    expect(again.id).toBe(first.id);
    expect(again).toMatchObject({ madeBy: "ai", fallback: "failed" });
  });

  it("AI off: the simple version right away", async () => {
    const w = await world();
    const out = await researchSimple(db.db, new Date(NOW), w.ws.id);
    expect(out).toMatchObject({ by: "stand-in", fallback: "off", searches: 0 });
    expect((await latest(w.ws.id))?.madeBy).toBe("stand-in");
  });

  it("the weekly sweep: one job per workspace on its week-start day (local time), not again that week", async () => {
    const w = await world({ weekStart: "monday", timezone: "UTC" });
    const notYet = await world({ weekStart: "saturday", timezone: "UTC" });
    // A Saturday-start workspace that already had its report this week.
    await researchSimple(db.db, new Date("2026-04-04T09:00:00Z"), notYet.ws.id);
    const started = await researchSweep(w.ai, db.db);
    expect(started.started).toBeGreaterThanOrEqual(1);
    const refs = w.ai.memQueue.drain();
    expect(refs.some((r) => r.workspaceId === w.ws.id)).toBe(true);
    expect(refs.some((r) => r.workspaceId === notYet.ws.id)).toBe(false);
    await runQueued(w.ai, refs);
    const again = await researchSweep(w.ai, db.db);
    expect(w.ai.memQueue.drain().some((r) => r.workspaceId === w.ws.id)).toBe(false);
    expect(again.started).toBeGreaterThanOrEqual(0);
    expect((await latest(w.ws.id))?.madeBy).toBe("ai");
  });

  it("(A4 fix) quotes are checked on the live page: the cited pages are opened by our reader, the verified one shows its check", async () => {
    const w = await world();
    await startJob(w.ai, w.ref, "research.run", { via: "manual" }, "run");
    await runQueued(w.ai, w.ai.memQueue.drain());
    expect(w.ai.fakeSearch!.opened).toEqual(["https://trends.example.org/linen-2026", "https://news.example.com/holiday-gifting"]);
    const r = (await latest(w.ws.id))!;
    expect(r.findings.find((f) => f.title.startsWith("Searches for linen dresses rose 40%"))!.sources).toEqual([expect.objectContaining({ check: "found" })]);
    expect(r.findings.find((f) => f.title.startsWith("Gift guides are popular"))!.sources).toEqual([]);
    // Out of season (summer in a northern spring) and not fitting the business: dropped.
    expect(r.findings.some((f) => /Summer beach|Nail art/.test(f.title))).toBe(false);
  });

  it("(A4 fix) a campaign created as a draft that starts soon gives research its offer; a paused or finished one doesn't", async () => {
    const w = await world();
    const add = (name: string, goal: string, start: string, end: string, paused = false) =>
      withSystem(db.db, (s) => s.tx.insert(campaigns).values({ id: uuidv7(), workspaceId: w.ws.id, name, status: "draft", startDate: start, endDate: end, goal, platforms: ["instagram"], sequence: [], paused }));
    await add("Old sale", "10% off", "2026-03-01", "2026-03-20");
    await add("Paused promo", "Half price", "2026-04-01", "2026-04-30", true);
    let l = await withWorkspace(db.db, w.ws.id, (s) => loadResearch(s, new Date(NOW)));
    expect(l.facts.offer).toBeNull();
    expect(l.facts.campaigns).toEqual([]);
    await add("Spring sale", "20% off linen", "2026-04-10", "2026-04-20");
    l = await withWorkspace(db.db, w.ws.id, (s) => loadResearch(s, new Date(NOW)));
    expect(l.facts.offer).toBe("Spring sale: 20% off linen");
    expect(l.facts.campaigns).toEqual([{ name: "Spring sale", goal: "20% off linen", when: "starts April 10" }]);
    expect(l.facts).toMatchObject({ seasons: "north", season: "spring" });
    expect(l.facts.farHolidays).toContain("Christmas");
    expect(l.facts.farHolidays).not.toContain("Mother’s Day");
  });

  it("(A4 fix) a kept report keeps its time; the weekly sweep skips a workspace nobody visited lately", async () => {
    const w = await world();
    await startJob(w.ai, w.ref, "research.run", { via: "manual" }, "run");
    await runQueued(w.ai, w.ai.memQueue.drain());
    const first = (await latest(w.ws.id))!;
    w.ai.fake.failNext("invalid");
    await startJob(w.ai, w.ref, "research.run", { via: "again" }, "run");
    await runQueued(w.ai, w.ai.memQueue.drain());
    const kept = (await latest(w.ws.id))!;
    expect(kept).toMatchObject({ id: first.id, fallback: "failed" });
    expect(kept.updatedAt.getTime()).toBe(first.updatedAt.getTime());

    const dormant = await world({ createdAt: new Date("2025-01-01T00:00:00Z") });
    const visited = await world({ createdAt: new Date("2025-01-01T00:00:00Z") });
    await makeMember(db.db, visited.ws.id, "editor", { lastActiveAt: new Date("2026-04-01T12:00:00Z") });
    await researchSweep(w.ai, db.db);
    const refs = w.ai.memQueue.drain();
    expect(refs.some((r) => r.workspaceId === dormant.ws.id)).toBe(false);
    expect(refs.some((r) => r.workspaceId === visited.ws.id)).toBe(true);
  });

  it("(bug 1) an Autopilot pre-write that can't run tells the team once, with the reason and a link", async () => {
    const w = await world();
    const product = await makeProduct(db.db, w.ws.id, { name: "Gone Tunic", price: 30, priceKnown: true, stock: 0 });
    const post = await makePost(db.db, w.ws.id, "idea", { productId: product.id, platforms: ["instagram"], scheduledAt: new Date("2026-04-07T15:00:00Z"), title: "Gone Tunic", updatedAt: new Date("2026-04-06T10:00:00Z") });
    await withSystem(db.db, (s) => s.tx.insert(workspacePlatformModes).values({ workspaceId: w.ws.id, platform: "instagram", mode: "autopilot" }));
    await prewriteSweep(w.ai, db.db); // (R0) every workspace's ideas are swept; the queue is read for this one
    expect(await runQueued(w.ai, w.ai.memQueue.drain().filter((r) => r.workspaceId === w.ws.id))).toEqual(["failed"]);
    const notes = await withWorkspace(db.db, w.ws.id, (s) => notificationsRepo.list(s));
    const n = notes.find((x) => x.text.startsWith("Autopilot couldn't write “Gone Tunic”"));
    expect(n).toMatchObject({ kind: "approval_waiting", link: `/app/studio/${post.id}` });
    expect(n!.text).toMatch(/out of stock/);
    expect(w.notices).toContainEqual({ kind: "autopilot_failed", postId: post.id, reason: expect.stringMatching(/out of stock/) });
    // Not tried (and told) again every hour.
    await prewriteSweep(w.ai, db.db);
    expect(w.ai.memQueue.drain().filter((r) => r.workspaceId === w.ws.id)).toHaveLength(0);
  });
});
