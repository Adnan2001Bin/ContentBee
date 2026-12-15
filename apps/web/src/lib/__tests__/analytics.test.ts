import { beforeEach, describe, expect, it } from "vitest";
import { mockApi as api } from "@/mocks/api";
import { resetDemo } from "@/mocks/scenario";
import { getDb } from "@/mocks/state";

/* F11 (testing.md): charts render from fixtures; date range filter. */

describe("analytics periods", () => {
  beforeEach(() => resetDemo());

  it("30 days uses the fixture numbers and the last 5 weeks", async () => {
    const r = await api.analytics.period(30);
    const a = getDb().analytics;
    expect(r.kpis.map((k) => k.value)).toEqual(a.kpis.map((k) => k.value));
    expect(r.step).toBe("week");
    expect(r.points).toEqual(a.weeks.slice(-5));
    expect(r.reach.instagram).toEqual(a.reach.instagram!.slice(-5));
    expect(r.markers.map((m) => m.label)).toEqual(["Spring Clearance", "Summer teaser"]);
  });

  it("7 days has a point per day and smaller totals", async () => {
    const r = await api.analytics.period(7);
    expect(r.step).toBe("day");
    expect(r.points).toHaveLength(7);
    expect(r.points[0]).toBe(getDb().analytics.weeks.at(-1));
    const reach30 = (await api.analytics.period(30)).kpis.find((k) => k.key === "reach")!.value;
    expect(r.kpis.find((k) => k.key === "reach")!.value).toBeLessThan(reach30);
    expect(r.markers).toEqual([]);
  });

  it("90 days has 13 weeks, the fixture at the end, and markers shifted", async () => {
    const r = await api.analytics.period(90);
    const a = getDb().analytics;
    expect(r.points).toHaveLength(13);
    expect(r.points.slice(-8)).toEqual(a.weeks);
    expect(r.points[0] < r.points[1]).toBe(true);
    expect(r.reach.facebook!.slice(-8)).toEqual(a.reach.facebook);
    expect(r.markers[0].index).toBe(a.markers[0].index + 5);
    expect(r.kpis.find((k) => k.key === "posts_published")!.value).toBeGreaterThan(60);
  });

  it("a platform filter keeps only its series and its share of the counts", async () => {
    const all = await api.analytics.period(30);
    const fb = await api.analytics.period(30, ["facebook"]);
    expect(Object.keys(fb.reach)).toEqual(["facebook"]);
    const reach = (r: typeof all) => r.kpis.find((k) => k.key === "reach")!.value;
    expect(reach(fb)).toBeGreaterThan(0);
    expect(reach(fb)).toBeLessThan(reach(all));
    expect(fb.kpis.find((k) => k.key === "engagement_rate")!.value).toBe(all.kpis.find((k) => k.key === "engagement_rate")!.value);
  });

  it("every series matches its labels for each period", async () => {
    for (const p of [7, 30, 90] as const) {
      const r = await api.analytics.period(p);
      for (const id of ["facebook", "instagram"] as const) {
        expect(r.reach[id]).toHaveLength(r.points.length);
        expect(r.engagement[id]).toHaveLength(r.points.length);
      }
    }
  });

  it("an insight's plan change can be undone and brought back", async () => {
    const ins = await api.analytics.undoInsight(0);
    expect(ins.undone).toBe(true);
    expect(getDb().audit[0].what).toBe("Undid the plan change “Added 2 styling reels to next week”");
    expect((await api.analytics.undoInsight(0, false)).undone).toBe(false);
    await expect(api.analytics.undoInsight(99)).rejects.toMatchObject({ code: "not_found" });
  });

  it("first-week progress counts published days", async () => {
    const fw = await api.analytics.firstWeek();
    expect(fw.day).toBeGreaterThanOrEqual(1);
    expect(fw.day).toBeLessThanOrEqual(7);
    expect(fw.published).toBeGreaterThan(0);
  });
});
