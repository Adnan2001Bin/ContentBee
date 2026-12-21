/* A9 on the real API: rejections and edits of the AI's captions become signals; two of a kind make a lesson (the job
   starts by itself); the overview shows lessons with evidence and insights with explanations; Undo / Bring it back is
   audited, editors only, scoped to the workspace; "Refresh" runs the learning job; the weekly report says why. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { learningRepo, runSeed, DEMO, SEED_SIGN_IN, withSystem, withWorkspace, auditRepo } from "@contentbee/db";
import { postVersions } from "@contentbee/db/schema";
import { eq } from "drizzle-orm";
import { makePost } from "@contentbee/db/testing";
import { AiJobSchema, AnalyticsSchema, LessonSchema, WeeklyReportSchema } from "@contentbee/shared/contract";
import * as F from "@contentbee/shared/fixtures";
import { runQueued } from "@contentbee/ai";
import { Agent, makeHarness, signUp, teamWorkspace, type Harness, type Role } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";

describe.skipIf(!run)("learning loop (A9)", () => {
  let h: Harness;
  let demo: Agent;
  let people: Record<Role, Awaited<ReturnType<typeof signUp>>>;
  beforeAll(async () => {
    h = await makeHarness({ ai: true });
    await runSeed(h.db.db, "demo", "test");
    demo = new Agent(h.app);
    expect((await demo.post("/v1/auth/sign-in/email", { email: F.members[0].email, password: SEED_SIGN_IN })).statusCode).toBe(200);
    demo.workspace = DEMO.workspaceId;
    people = { owner: await signUp(h.app), editor: await signUp(h.app), approver: await signUp(h.app), viewer: await signUp(h.app) };
  });
  afterAll(async () => h?.close());
  const drain = () => runQueued(h.ai!, h.ai!.memQueue.drain());
  const team = async () => {
    const t = await teamWorkspace(h.db.db, people);
    const as = (role: Role) => {
      const a = new Agent(h.app);
      a.cookies = new Map(people[role].agent.cookies);
      a.workspace = t.ws.id;
      return a;
    };
    return { ...t, as };
  };

  it("Refresh: the learning job explains the demo's insights (the AI's words, checked by code); the weekly report says why", async () => {
    const before = AnalyticsSchema.parse((await demo.get("/v1/analytics")).json());
    expect(before.lessons).toEqual([]);
    expect(before.insights.find((i) => i.title.startsWith("Posts at 20:00"))?.key).toBe("hour:20:13");
    const res = await demo.post("/v1/analytics/learn", {});
    expect(res.statusCode).toBe(202);
    expect(AiJobSchema.parse(res.json()).task).toBe("learn.rebuild");
    expect(await drain()).toContain("done");
    const after = AnalyticsSchema.parse((await demo.get("/v1/analytics")).json());
    const active = after.insights.filter((i) => !i.undone);
    expect(active.length).toBeGreaterThan(0);
    for (const i of active) expect(i.explanation?.text.length).toBeGreaterThan(10);
    expect(active.some((i) => i.explanation?.by === "ai")).toBe(true);
    // two days later the seeded insights are in the report's week: the report explains the one it names
    h.clock.set("2026-04-08T15:00:00Z");
    try {
      const r = WeeklyReportSchema.parse((await demo.get("/v1/analytics/weekly-report")).json());
      expect(r.lines.some((l) => l.startsWith("💡 Learned:"))).toBe(true);
      expect(r.lines.some((l) => l.startsWith("🔎 Why: "))).toBe(true);
    } finally {
      h.clock.set("2026-04-06T15:00:00Z");
    }
  });

  it("two rejections for their timing at one hour: a lesson with evidence (the job starts by itself); Undo is audited and scoped", async () => {
    const t = await team();
    const at = new Date("2026-04-09T17:00:00Z");
    const a = await makePost(h.db.db, t.ws.id, "review", { title: "Linen dress", scheduledAt: at, platforms: ["facebook"] });
    const b = await makePost(h.db.db, t.ws.id, "review", { title: "Scarf colours", scheduledAt: new Date("2026-04-10T17:00:00Z"), platforms: ["facebook"] });
    expect((await t.as("approver").post(`/v1/posts/${a.id}/reject`, { reason: "Timing" })).statusCode).toBe(200);
    expect((await t.as("approver").post(`/v1/posts/${b.id}/reject`, { reason: "Timing, Tone, lunch never works for us" })).statusCode).toBe(200);
    const signals = await withWorkspace(h.db.db, t.ws.id, (s) => learningRepo.signalsSince(s, new Date(0)));
    expect(signals.map((x) => x.detail)).toEqual(expect.arrayContaining([expect.objectContaining({ title: "Scarf colours", reasons: ["Tone", "Timing"], note: "lunch never works for us" })]));
    expect(await drain()).toContain("done");
    const an = AnalyticsSchema.parse((await t.as("viewer").get("/v1/analytics")).json());
    const lesson = an.lessons.find((l) => l.area === "timing")!;
    expect(lesson).toMatchObject({ by: "rules", undone: false, effect: { kind: "avoid_hour" } });
    expect(lesson.evidence.map((e) => e.title).sort()).toEqual(["Linen dress", "Scarf colours"]);

    expect((await t.as("viewer").put(`/v1/analytics/lessons/${lesson.id}/undone`, { undone: true })).statusCode).toBe(403);
    const undo = await t.as("editor").put(`/v1/analytics/lessons/${lesson.id}/undone`, { undone: true });
    expect(undo.statusCode).toBe(200);
    expect(LessonSchema.parse(undo.json())).toMatchObject({ id: lesson.id, undone: true });
    const what = (await withWorkspace(h.db.db, t.ws.id, (s) => auditRepo.list(s))).map((e) => (e.detail as { what: string }).what);
    expect(what).toContain(`Undid the lesson “${lesson.text}”`);
    // another workspace's lesson is not found here
    expect((await demo.put(`/v1/analytics/lessons/${lesson.id}/undone`, { undone: false })).statusCode).toBe(404);
    expect((await t.as("editor").put(`/v1/analytics/lessons/${lesson.id}/undone`, { undone: false })).json().undone).toBe(false);
  });

  it("an edit of the AI's caption is a signal (before and after); a person's own text is not", async () => {
    const t = await team();
    const ai = "Meet the Linen Dress: light, breathable and made for long spring days! Pair it with sandals or a denim jacket. Which way would you wear it? Tell us below! 🌿✨";
    const p = await makePost(h.db.db, t.ws.id, "draft", { title: "Linen dress", scheduledAt: new Date("2026-04-09T17:00:00Z"), platforms: ["facebook"], ai: { runId: null, promptVersion: "caption-7", model: "fake", provider: "fake", at: "2026-04-06T15:00:00Z", fallback: null, fixes: [], versions: { facebook: { captions: { en: { options: [{ text: ai, reason: "Warm and short." }], best: 0 } }, hashtags: [] } } } as never });
    await withSystem(h.db.db, (s) => s.tx.update(postVersions).set({ captions: { en: ai } }).where(eq(postVersions.postId, p.id)));
    const wall = "2026-04-09T17:00";
    const save = (text: string) => t.as("editor").put(`/v1/posts/${p.id}`, { title: "Linen dress", platforms: ["facebook"], versions: { facebook: { captions: { en: text }, hashtags: [], ratio: "" } }, scheduledAt: wall });
    const first = await save("The Linen Dress, light for spring days.");
    expect(first.statusCode, first.body).toBe(200);
    expect((await save("The Linen Dress, light for spring days. Ours.")).statusCode).toBe(200);
    const signals = await withWorkspace(h.db.db, t.ws.id, (s) => learningRepo.signalsSince(s, new Date(0)));
    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({ kind: "edit", postId: p.id, detail: expect.objectContaining({ before: ai, after: "The Linen Dress, light for spring days.", lang: "en" }) });
  });
});
