/* The learning loop on a real database (A9, TEST_INFRA=1): rejections at one hour make a lesson that keeps the next
   week plan off that hour; undone, the next plan may use it again (ROADMAP A9 "Done when"); the same for a best-time
   insight; the AI job writes explanations that pass code's check (code's own with the AI off) and never brings back a
   lesson the owner undid; one post of the week is the experiment; the audit line writes the week's date in the
   workspace's own style. */
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { FakeClock, uuidv7 } from "@contentbee/config";
import { analyticsRepo, auditRepo, learningRepo, postsRepo, withSystem, withWorkspace } from "@contentbee/db";
import { createTestDatabase, makeMember, makeProduct, makeWorkspace, type TestDb } from "@contentbee/db/testing";
import { insights, posts as postsTable } from "@contentbee/db/schema";
import { learnRun, learnSweep, startLearning } from "../learn-run";
import { planWeekRun } from "../plan-run";
import { runQueued } from "../jobs";
import { fakeAi } from "../testing";
import { inArray } from "drizzle-orm";

const run = process.env.TEST_INFRA === "1";
// Wednesday 2026-04-08, 10:00 UTC.
const NOW = "2026-04-08T10:00:00Z";
const NEXT = "2026-04-13";

describe.skipIf(!run)("learning loop on the database (A9)", () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDatabase(inject("dbTemplate"));
  });
  afterAll(async () => db?.drop());
  const clock = new FakeClock(NOW);

  async function world() {
    const ws = await makeWorkspace(db.db, { weekStart: "monday", timezone: "UTC" });
    const owner = await makeMember(db.db, ws.id, "owner");
    for (const name of ["Linen Dress", "Tie-dye Scarf", "Ankle Boots"]) await makeProduct(db.db, ws.id, { name, stock: 5 });
    return { ws, owner, ref: { workspaceId: ws.id, memberId: owner.id } };
  }
  const hoursOf = async (ws: string, ids: string[]) => (await withWorkspace(db.db, ws, (s) => postsRepo.list(s))).filter((p) => ids.includes(p.id)).map((p) => p.scheduledAt!.getUTCHours());
  const clear = (ws: string, ids: string[]) => withSystem(db.db, (s) => s.tx.delete(postsTable).where(inArray(postsTable.id, ids)));
  const plan = (ref: { workspaceId: string; memberId: string }) => planWeekRun({ db: db.db, now: () => clock.now(), rt: null, notifier: null }, ref, NEXT);
  const reject = (ws: string, hour: number, reasons = ["Timing"]) => withWorkspace(db.db, ws, (s) => learningRepo.addSignal(s, { kind: "reject", postId: null, memberId: null, detail: { title: `Post at ${hour}`, reasons, note: "", hour, format: "image", pillar: "Product", platforms: ["facebook"] }, at: clock.now() }));

  it("an active lesson keeps the plan off its hour; undone, it stops affecting the next plan", async () => {
    const w = await world();
    const first = await plan(w.ref);
    expect(first.count).toBeGreaterThan(0);
    const hours = await hoursOf(w.ws.id, first.postIds);
    const busiest = [...new Set(hours)].sort((a, b) => hours.filter((h) => h === b).length - hours.filter((h) => h === a).length)[0];
    await clear(w.ws.id, first.postIds);
    await reject(w.ws.id, busiest);
    await reject(w.ws.id, busiest, ["Timing", "Tone"]);
    const out = await learnRun({ db: db.db, now: () => clock.now(), rt: null }, w.ref);
    expect(out).toMatchObject({ by: "rules", fallback: "off", added: 1, signals: 2 });
    const lessons = await withWorkspace(db.db, w.ws.id, (s) => learningRepo.listLessons(s));
    const lesson = lessons.find((l) => l.key === `timing:hour:${busiest}`)!;
    expect(lesson.effect).toEqual({ kind: "avoid_hour", hour: busiest });
    expect((lesson.evidence as unknown[]).length).toBe(2);
    expect((await withWorkspace(db.db, w.ws.id, (s) => auditRepo.list(s))).some((a) => a.action === "lessons.learned")).toBe(true);

    const second = await plan(w.ref);
    expect(await hoursOf(w.ws.id, second.postIds)).not.toContain(busiest);
    await clear(w.ws.id, second.postIds);

    await withWorkspace(db.db, w.ws.id, (s) => learningRepo.setLessonUndone(s, lesson.id, true));
    const third = await plan(w.ref);
    expect(await hoursOf(w.ws.id, third.postIds)).toContain(busiest);
    // a new run keeps the owner's Undo (same key)
    await reject(w.ws.id, busiest);
    await learnRun({ db: db.db, now: () => clock.now(), rt: null }, w.ref);
    expect((await withWorkspace(db.db, w.ws.id, (s) => learningRepo.listLessons(s))).find((l) => l.key === lesson.key)!.undone).toBe(true);
  });

  it("an active best-time insight avoids its weaker hour; undone, it doesn't", async () => {
    const w = await world();
    const first = await plan(w.ref);
    const hours = await hoursOf(w.ws.id, first.postIds);
    const h = hours[0];
    await clear(w.ws.id, first.postIds);
    const id = uuidv7();
    await withSystem(db.db, (s) => s.tx.insert(insights).values({ id, workspaceId: w.ws.id, position: 0, label: "verified", title: `Posts at 21:00 beat posts at ${h}:00`, evidence: "x", change: "y", source: { kind: "rules", key: `hour:21:${h}` } }));
    const second = await plan(w.ref);
    expect(await hoursOf(w.ws.id, second.postIds)).not.toContain(h);
    await clear(w.ws.id, second.postIds);
    await withWorkspace(db.db, w.ws.id, (s) => analyticsRepo.setInsightUndone(s, id, true));
    const third = await plan(w.ref);
    expect(await hoursOf(w.ws.id, third.postIds)).toContain(h);
  });

  it("the week has one experiment, and the audit line writes the date in the workspace's style", async () => {
    const w = await world();
    const out = await plan(w.ref);
    const rows = (await withWorkspace(db.db, w.ws.id, (s) => postsRepo.list(s))).filter((p) => out.postIds.includes(p.id));
    const exps = rows.filter((p) => (p.plan as { experiment?: unknown } | null)?.experiment);
    expect(exps).toHaveLength(1);
    const audit = (await withWorkspace(db.db, w.ws.id, (s) => auditRepo.list(s))).find((a) => a.action === "posts.planned")!;
    expect((audit.detail as { what: string }).what).toMatch(/for the week of \S/);
    expect((audit.detail as { what: string }).what).not.toContain(NEXT);
  });

  it("the AI job explains insights (checked by code), adds a lesson, never brings back an undone one", async () => {
    const w = await world();
    const ai = fakeAi({ db: db.db, clock });
    const ins = uuidv7();
    await withSystem(db.db, (s) => s.tx.insert(insights).values({ id: ins, workspaceId: w.ws.id, position: 0, label: "verified", title: "Posts at 20:00 beat posts at 13:00", evidence: "13:00 posts get 40% less engagement (18 posts compared)", change: "Suggest 20:00 first", source: { kind: "rules", key: "hour:20:13" } }));
    const long = "Meet the Linen Dress: light, breathable and made for long spring days! Pair it with sandals for the market or a denim jacket for cool evenings. Which way would you wear it? Tell us below! 🌿✨";
    for (const after of ["The Linen Dress, light for spring.", "Linen for spring days. How would you wear it?"])
      await withWorkspace(db.db, w.ws.id, (s) => learningRepo.addSignal(s, { kind: "edit", postId: null, memberId: null, detail: { title: "Linen", platform: "instagram", lang: "en", before: long, after }, at: clock.now() }));
    const job = await startLearning({ db: db.db, clock, rt: ai }, w.ref);
    expect(await runQueued(ai, ai.memQueue.drain())).toEqual(["done"]);
    expect(job.task).toBe("learn.rebuild");
    const row = (await withWorkspace(db.db, w.ws.id, (s) => analyticsRepo.listInsights(s))).find((i) => i.id === ins)!;
    expect(row.explanation).toMatchObject({ by: "ai", title: row.title, evidence: row.evidence, promptVersion: "learn-1" });
    const lessons = await withWorkspace(db.db, w.ws.id, (s) => learningRepo.listLessons(s));
    expect(lessons.map((l) => l.key)).toEqual(expect.arrayContaining(["edit:shorter"]));
    // the fake's AI lesson says the same as code's "shorter" lesson: not added twice
    expect(lessons.filter((l) => /short/i.test(l.text))).toHaveLength(1);
    // undo code's lesson; a new run (new signals) never brings it back
    const shorter = lessons.find((l) => l.key === "edit:shorter")!;
    await withWorkspace(db.db, w.ws.id, (s) => learningRepo.setLessonUndone(s, shorter.id, true));
    await withWorkspace(db.db, w.ws.id, (s) => learningRepo.addSignal(s, { kind: "edit", postId: null, memberId: null, detail: { title: "Linen", platform: "instagram", lang: "en", before: long, after: "Short." }, at: clock.now() }));
    await learnRun({ db: db.db, now: () => clock.now(), rt: ai }, w.ref);
    const after = await withWorkspace(db.db, w.ws.id, (s) => learningRepo.listLessons(s));
    expect(after.find((l) => l.key === "edit:shorter")!.undone).toBe(true);
    expect(after.filter((l) => /short/i.test(l.text) && !l.undone)).toHaveLength(0);
    // usage metered under the learning task
    expect(ai.fake.calls.filter((c) => c.task === "learn.lessons").length).toBeGreaterThanOrEqual(1);
  });

  it("with the AI off, code explains; the sweep starts nothing with the AI on and autorun off", async () => {
    const w = await world();
    const ins = uuidv7();
    await withSystem(db.db, (s) => s.tx.insert(insights).values({ id: ins, workspaceId: w.ws.id, position: 0, label: "estimated", title: "Reels get 1.5× the reach of your other posts", evidence: "3 reels", change: "More reels", source: { kind: "rules", key: "format:reel" } }));
    const ai = fakeAi({ db: db.db, clock });
    expect(await learnSweep({ db: db.db, systemDb: db.db, clock, rt: ai, autorun: false })).toEqual({ started: 0, off: true });
    const r = await learnSweep({ db: db.db, systemDb: db.db, clock, rt: null, autorun: false });
    expect(r.started).toBeGreaterThanOrEqual(1);
    const row = (await withWorkspace(db.db, w.ws.id, (s) => analyticsRepo.listInsights(s))).find((i) => i.id === ins)!;
    expect(row.explanation).toMatchObject({ by: "rules" });
    expect((row.explanation as { text: string }).text).toMatch(/hint/);
  });
});
