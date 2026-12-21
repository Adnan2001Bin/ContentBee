import { beforeEach, describe, expect, it } from "vitest";
import { mockApi as api } from "@/mocks/api";
import { resetDemo } from "@/mocks/scenario";
import { getDb } from "@/mocks/state";

/* A9 in the demo (the mock keeps the real API's function names): rejections make lessons with evidence, Undo / Bring it
   back, an undone lesson stops shaping "Generate next week", one experiment per week, the week's date in the
   workspace's style, Refresh explains insights. */

const hours = (ps: { scheduledAt: string }[]) => ps.map((p) => Number(p.scheduledAt.slice(11, 13)));

describe("learning loop (mock)", () => {
  beforeEach(() => resetDemo());

  it("the overview has lessons with evidence and insights with explanations", async () => {
    const a = await api.analytics.get();
    expect(a.lessons.length).toBeGreaterThan(0);
    expect(a.lessons[0].evidence[0].before).toBeTruthy();
    expect(a.insights[0].explanation?.text).toMatch(/twice/);
  });

  it("two rejections for timing at one hour make a lesson; undone, it stops shaping the next plan", async () => {
    const db = getDb();
    // a plan without lessons: its busiest hour
    db.analytics.insights.forEach((i) => (i.undone = true));
    const first = (await api.posts.generateWeek("2026-04-13")).posts;
    const hs = hours(first);
    const busiest = [...new Set(hs)].sort((a, b) => hs.filter((h) => h === b).length - hs.filter((h) => h === a).length)[0];
    db.posts = db.posts.filter((p) => !first.some((x) => x.id === p.id));
    // two posts waiting for approval at that hour, sent back for their timing
    const review = db.posts.filter((p) => p.status !== "published").slice(0, 2);
    review.forEach((p, i) => Object.assign(p, { status: "review", scheduledAt: `2026-04-0${8 + i}T${String(busiest).padStart(2, "0")}:00` }));
    await api.posts.reject(review[0].id, "Timing");
    await api.posts.reject(review[1].id, "Timing, Tone");
    const lesson = (await api.analytics.get()).lessons.find((l) => l.area === "timing")!;
    expect(lesson).toMatchObject({ effect: { kind: "avoid_hour", hour: busiest }, undone: false });
    expect(lesson.evidence.map((e) => e.postId).sort()).toEqual(review.map((p) => p.id).sort());

    const second = (await api.posts.generateWeek("2026-04-13")).posts;
    expect(hours(second)).not.toContain(busiest);
    db.posts = db.posts.filter((p) => !second.some((x) => x.id === p.id));

    expect((await api.analytics.undoLesson(lesson.id, true)).undone).toBe(true);
    const third = (await api.posts.generateWeek("2026-04-13")).posts;
    expect(hours(third)).toContain(busiest);
    expect(getDb().audit.some((a) => a.what === `Undid the lesson “${lesson.text}”`)).toBe(true);
  });

  it("one post of the week is the experiment; the audit line writes the week's date in the workspace's style", async () => {
    const { posts } = await api.posts.generateWeek("2026-04-13");
    expect(posts.filter((p) => p.plan?.experiment)).toHaveLength(1);
    const line = getDb().audit.find((a) => a.what.startsWith("Planned "))!.what;
    expect(line).not.toContain("2026-04-13");
    expect(line).toMatch(/for the week of (April 13|13 April)/);
  });

  it("Refresh explains an insight that has none (code's words in the demo)", async () => {
    getDb().analytics.insights[0].explanation = null;
    const r = await api.analytics.learn();
    expect(r.explained).toBe(1);
    expect((await api.analytics.get()).insights[0].explanation).toMatchObject({ by: "rules" });
  });
});
