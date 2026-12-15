/* B10 on the real API: the analytics overview, periods, first week, weekly report, insight undo (audited, scoped to
   the workspace), and the CSV and PDF downloads. The demo's charts match the mock's fixture week for week. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { analyticsRepo, auditRepo, runSeed, DEMO, SEED_SIGN_IN, withWorkspace } from "@contentbee/db";
import { AnalyticsSchema, FirstWeekSchema, InsightSchema, PeriodResultsSchema, WeeklyReportSchema } from "@contentbee/shared/contract";
import * as F from "@contentbee/shared/fixtures";
import { Agent, makeHarness, signUp, teamWorkspace, type Harness, type Role } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";

describe.skipIf(!run)("analytics (B10)", () => {
  let h: Harness;
  let demo: Agent;
  beforeAll(async () => {
    h = await makeHarness();
    await runSeed(h.db.db, "demo", "test");
    demo = new Agent(h.app);
    expect((await demo.post("/v1/auth/sign-in/email", { email: F.members[0].email, password: SEED_SIGN_IN })).statusCode).toBe(200);
    demo.workspace = DEMO.workspaceId;
  });
  afterAll(async () => h?.close());

  it("the overview: 30-day KPIs, 8 weeks per platform shaped like the fixture, insights with ids, the best-time grid", async () => {
    const res = await demo.get("/v1/analytics");
    expect(res.statusCode).toBe(200);
    const a = AnalyticsSchema.parse(res.json());
    expect(a.kpis.map((k) => k.key)).toEqual(["reach", "engagement_rate", "link_clicks", "followers_gained", "posts_published"]);
    expect(a.weeks).toHaveLength(8);
    expect(a.weeks.at(-1)).toBe("2026-03-30"); // the last full week: today (6 April) starts a new one
    // The fixture's weeks (Feb 9 – Mar 30) line up with the seeded account days, to within rounding.
    for (const p of ["facebook", "instagram"] as const) {
      const fixture = F.analytics.reach[p]!;
      const i = a.weeks.indexOf(F.analytics.weeks.at(-1)!);
      expect(a.reach[p]![i]).toBeCloseTo(fixture.at(-1)!, 0);
      expect(a.engagement[p]![i]).toBeCloseTo(F.analytics.engagement[p]!.at(-1)!, 0);
    }
    expect(a.insights.map((x) => x.title)).toEqual(expect.arrayContaining(F.analytics.insights.map((x) => x.title)));
    expect(a.insights.every((x) => typeof x.id === "string")).toBe(true);
    expect(a.bestTime.instagram).toEqual(F.analytics.bestTime.instagram);
    const k = Object.fromEntries(a.kpis.map((x) => [x.key, x]));
    expect(k.reach.value).toBeGreaterThan(30_000);
    expect(k.followers_gained.value).toBeGreaterThan(0);
    expect(k.reach.spark).toHaveLength(5);
  });

  it("periods: days for 7, weeks for 30 and 90, platform filter, a wrong period refused", async () => {
    const p7 = PeriodResultsSchema.parse((await demo.get("/v1/analytics/period?period=7")).json());
    expect(p7).toMatchObject({ period: 7, step: "day" });
    expect(p7.points).toHaveLength(7);
    const p90 = PeriodResultsSchema.parse((await demo.get("/v1/analytics/period?period=90")).json());
    expect(p90.points).toHaveLength(13);
    expect(p90.kpis[0].value).toBeGreaterThan(p7.kpis[0].value);
    const fb = PeriodResultsSchema.parse((await demo.get("/v1/analytics/period?period=30&platform=facebook")).json());
    expect(Object.keys(fb.reach)).toEqual(["facebook"]);
    const all = PeriodResultsSchema.parse((await demo.get("/v1/analytics/period?period=30")).json());
    expect(fb.kpis[0].value).toBeLessThan(all.kpis[0].value);
    const bad = await demo.get("/v1/analytics/period?period=14");
    expect(bad.statusCode).toBe(422);
    expect(bad.json().error.code).toBe("invalid");
  });

  it("the weekly report and first week", async () => {
    const r = WeeklyReportSchema.parse((await demo.get("/v1/analytics/weekly-report")).json());
    expect(r.title).toMatch(/^Your week \(/);
    expect(r.lines.some((l) => l.includes("people reached"))).toBe(true);
    expect(r.lines.at(-1)).toMatch(/^⏭️ Next 7 days: \d+ posts? planned$/);
    expect(FirstWeekSchema.parse((await demo.get("/v1/analytics/first-week")).json()).day).toBeGreaterThanOrEqual(1);
  });

  it("CSV and PDF downloads: right type, attachment, private", async () => {
    const csv = await demo.get("/v1/analytics/export.csv?period=30");
    expect(csv.statusCode).toBe(200);
    expect(csv.headers["content-type"]).toMatch(/^text\/csv/);
    expect(csv.headers["content-disposition"]).toBe('attachment; filename="contentbee-results-30-days-2026-04-06.csv"');
    expect(csv.headers["cache-control"]).toBe("private, no-store");
    expect(csv.body.startsWith("\uFEFF\"Metric\",\"Value\"")).toBe(true);
    expect(csv.body).toContain('"Facebook reach"');
    const pdf = await demo.get("/v1/analytics/weekly-report.pdf");
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers["content-type"]).toBe("application/pdf");
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
    const out = await new Agent(h.app).get("/v1/analytics/export.csv?period=30", { workspace: DEMO.workspaceId });
    expect(out.statusCode).toBe(401);
  });

  describe("in a team workspace", () => {
    let people: Record<Role, Awaited<ReturnType<typeof signUp>>>;
    beforeAll(async () => {
      people = { owner: await signUp(h.app), editor: await signUp(h.app, { name: "Ed Editor" }), approver: await signUp(h.app), viewer: await signUp(h.app) };
    });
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

    it("a new workspace shows the first-week state, not empty charts", async () => {
      const t = await team();
      const a = AnalyticsSchema.parse((await t.as("viewer").get("/v1/analytics")).json());
      expect(a.kpis).toEqual([]);
      expect(a.reach).toEqual({});
      expect((await t.as("viewer").get("/v1/analytics/first-week")).json()).toEqual({ day: 1, published: 0 });
    });

    it("undo an insight: editors can, it is audited, and another workspace's insight is not found", async () => {
      const t = await team();
      const id = await withWorkspace(h.db.db, t.ws.id, async (s) => {
        await analyticsRepo.replaceRuleInsights(s, [{ key: "format:reel", label: "verified", title: "Reels get 2× the reach", evidence: "5 reels", change: "Suggest more reels when planning" }], h.clock.now());
        return (await analyticsRepo.listInsights(s))[0].id;
      });
      const res = await t.as("editor").put(`/v1/analytics/insights/${id}/undone`, { undone: true });
      expect(res.statusCode).toBe(200);
      expect(InsightSchema.parse(res.json())).toMatchObject({ id, undone: true });
      expect((await t.as("viewer").put(`/v1/analytics/insights/${id}/undone`, { undone: false })).statusCode).toBe(403);
      const what = (await withWorkspace(h.db.db, t.ws.id, (s) => auditRepo.list(s))).map((e) => (e.detail as { what: string }).what);
      expect(what).toContain("Undid the plan change “Suggest more reels when planning”");
      // The demo's insight, asked for from this workspace: it doesn't exist here.
      const demoInsight = AnalyticsSchema.parse((await demo.get("/v1/analytics")).json()).insights[0].id!;
      expect((await t.as("owner").put(`/v1/analytics/insights/${demoInsight}/undone`, { undone: true })).statusCode).toBe(404);
      expect(AnalyticsSchema.parse((await demo.get("/v1/analytics")).json()).insights[0].undone).toBeFalsy();
    });
  });
});
