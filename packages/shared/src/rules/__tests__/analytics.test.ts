import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import {
  bestTimeGrid, dailyRollups, engagementRate, firstWeek, insightRules, lift, mondayDow, periodPoints, periodResults, resultsCsv, weeklyReport, weeklyRollups,
  type AccountDay, type DayRollup, type MetricPost,
} from "../analytics";
import { pdfSafe, weeklyReportPdf } from "../report-pdf";
import { addDays } from "../region";

const post = (o: Partial<MetricPost>): MetricPost => ({
  postId: "p", title: "Post", platform: "instagram", format: "image", pillar: "Product", day: "2026-04-01", hour: 20, dow: mondayDow("2026-04-01"),
  reach: 1000, likes: 50, comments: 5, shares: 2, saves: 3, clicks: 0, ...o,
});
const fmt = { number: (n: number) => n.toLocaleString("en"), hour: (h: number) => `${String(h).padStart(2, "0")}:00` };

/** Days of steady numbers for one platform: `n` days ending on `last`. */
function days(platform: string, last: string, n: number, reach = 1000, er = 5, posts = 1): DayRollup[] {
  return Array.from({ length: n }, (_, i) => ({ platform, day: addDays(last, i - n + 1), reach, engagementRate: er, linkClicks: 10, followersGained: 2, postsPublished: posts }));
}

describe("engagement rate", () => {
  it("is interactions per person reached, and 0 with no reach", () => {
    expect(engagementRate({ reach: 1000, likes: 40, comments: 5, shares: 3, saves: 2 })).toBe(5);
    expect(engagementRate({ reach: 0, likes: 4, comments: 0, shares: 0, saves: 0 })).toBe(0);
  });
});

describe("daily rollups", () => {
  it("uses the account's own reach and engagement when the platform gives them, else the posts' sums", () => {
    const posts = [post({ day: "2026-04-01", reach: 800 }), post({ day: "2026-04-01", reach: 400 }), post({ day: "2026-04-02", reach: 500, likes: 25, comments: 0, shares: 0, saves: 0 })];
    const acc: AccountDay[] = [{ platform: "instagram", day: "2026-04-01", followers: 1010, reach: 1500, engagement: 75, linkClicks: 12 }, { platform: "instagram", day: "2026-03-31", followers: 1000, reach: 0, engagement: 0, linkClicks: 0 }];
    const r = dailyRollups(posts, acc);
    const d1 = r.find((x) => x.day === "2026-04-01")!;
    expect(d1).toMatchObject({ reach: 1500, engagementRate: 5, linkClicks: 12, followersGained: 10, postsPublished: 2 });
    const d2 = r.find((x) => x.day === "2026-04-02")!;
    expect(d2).toMatchObject({ reach: 500, engagementRate: 5, followersGained: 0, postsPublished: 1 });
    // An account day with no posts still gets a row (with 0 posts).
    expect(r.find((x) => x.day === "2026-03-31")).toMatchObject({ postsPublished: 0, reach: 0 });
  });

  it("weeks start on the region's first weekday and weigh engagement by reach", () => {
    const d: DayRollup[] = [
      { platform: "facebook", day: "2026-04-04", reach: 1000, engagementRate: 2, linkClicks: 1, followersGained: 1, postsPublished: 1 }, // Saturday
      { platform: "facebook", day: "2026-04-05", reach: 3000, engagementRate: 6, linkClicks: 2, followersGained: 2, postsPublished: 2 }, // Sunday
    ];
    expect(weeklyRollups(d, "monday")).toEqual([{ platform: "facebook", day: "2026-03-30", reach: 4000, engagementRate: 5, linkClicks: 3, followersGained: 3, postsPublished: 3 }]);
    // Week starting Sunday: the two days fall in different weeks.
    expect(weeklyRollups(d, "sunday").map((w) => w.day)).toEqual(["2026-03-29", "2026-04-05"]);
    expect(weeklyRollups(d, "saturday").map((w) => w.day)).toEqual(["2026-04-04"]);
  });
});

describe("period results", () => {
  const today = "2026-04-06";
  it("compares with the period before: percent for counts, points for engagement, a count for posts", () => {
    const rows = [...days("instagram", addDays(today, -30), 30, 500, 4, 1), ...days("instagram", today, 30, 1000, 5, 2)];
    const r = periodResults({ period: 30, today, weekStart: "monday", days: rows, updatedAt: `${today}T06:00` });
    const k = Object.fromEntries(r.kpis.map((x) => [x.key, x]));
    expect(k.reach).toMatchObject({ value: 30000, delta: { value: 100, unit: "percent" }, up: true });
    expect(k.engagement_rate).toMatchObject({ value: 5, delta: { value: 1, unit: "points" } });
    expect(k.posts_published).toMatchObject({ value: 60, delta: { value: 30, unit: "count" } });
    expect(r.step).toBe("week");
    expect(r.points).toHaveLength(5);
    expect(r.points.at(-1)).toBe("2026-03-30"); // the last full week (today is a Monday)
    expect(r.reach.instagram).toHaveLength(5);
  });

  it("uses days for 7, 13 weeks for 90, and honours the week start", () => {
    expect(periodPoints(7, today, "monday").map((p) => p.label)).toEqual(Array.from({ length: 7 }, (_, i) => addDays(today, i - 7)));
    expect(periodPoints(90, today, "monday")).toHaveLength(13);
    expect(periodPoints(30, today, "sunday").at(-1)!.label).toBe("2026-03-29");
  });

  it("filters by platform and places campaign markers on their point", () => {
    const rows = [...days("instagram", today, 40), ...days("facebook", today, 40, 3000)];
    const r = periodResults({ period: 30, today, weekStart: "monday", days: rows, platforms: ["facebook"], markers: [{ day: "2026-03-25", label: "Spring" }, { day: "2025-01-01", label: "Old" }], updatedAt: today });
    expect(Object.keys(r.reach)).toEqual(["facebook"]);
    expect(r.markers).toEqual([{ index: 3, label: "Spring" }]); // the week of 23 March
  });

  it("shows nothing until a week of data, and counts the first week", () => {
    const rows = days("instagram", today, 3);
    expect(periodResults({ period: 30, today, weekStart: "monday", days: rows, updatedAt: today }).kpis).toEqual([]);
    expect(firstWeek(rows, today)).toEqual({ day: 3, published: 3 });
    expect(firstWeek([], today)).toEqual({ day: 1, published: 0 });
  });
});

describe("best time grid", () => {
  it("needs enough posts, scores 0–100 and peaks where posts did best", () => {
    expect(bestTimeGrid([post({}), post({})])).toEqual({});
    const ps = [
      ...[0, 1, 2, 3].map((i) => post({ postId: `a${i}`, hour: 20, dow: i, likes: 120 })),
      ...[0, 1, 2, 3].map((i) => post({ postId: `b${i}`, hour: 9, dow: i, likes: 10 })),
    ];
    const g = bestTimeGrid(ps).instagram;
    expect(g).toHaveLength(7);
    expect(g.every((row) => row.length === 24 && row.every((v) => v >= 0 && v <= 100))).toBe(true);
    expect(g[0][20]).toBeGreaterThan(g[0][9]);
    expect(Math.max(...g.flat())).toBe(100);
  });
});

describe("rule insights", () => {
  it("finds a format with clearly more reach, with the evidence written out", () => {
    const ps = [
      ...Array.from({ length: 5 }, (_, i) => post({ postId: `r${i}`, format: "reel", reach: 4000, day: addDays("2026-03-01", i * 7) })),
      ...Array.from({ length: 5 }, (_, i) => post({ postId: `i${i}`, format: "image", reach: 1000, day: addDays("2026-03-02", i * 7) })),
    ];
    const ins = insightRules(ps, fmt);
    const f = ins.find((x) => x.key === "format:reel")!;
    expect(f.label).toBe("verified");
    expect(f.title).toBe("Reels get 4× the reach of your other posts");
    expect(f.evidence).toBe("5 reels in 5 weeks · average 4,000 reach vs 1,000");
    expect(f.change).toMatch(/Suggest more reels/);
  });

  it("labels small groups 'estimated', and says nothing with too few posts", () => {
    const ps = [...Array.from({ length: 3 }, (_, i) => post({ postId: `r${i}`, format: "reel", reach: 4000 })), ...Array.from({ length: 4 }, (_, i) => post({ postId: `i${i}`, reach: 1000 }))];
    expect(insightRules(ps, fmt).find((x) => x.key === "format:reel")!.label).toBe("estimated");
    expect(insightRules(ps.slice(0, 4), fmt)).toEqual([]);
  });

  it("compares hours by engagement", () => {
    const ps = [...Array.from({ length: 3 }, (_, i) => post({ postId: `e${i}`, hour: 20, likes: 100 })), ...Array.from({ length: 3 }, (_, i) => post({ postId: `m${i}`, hour: 13, likes: 20 }))];
    const h = insightRules(ps, fmt).find((x) => x.key.startsWith("hour:"))!;
    expect(h.title).toBe("Posts at 20:00 beat posts at 13:00");
    expect(h.evidence).toMatch(/^13:00 posts get \d+% less engagement \(6 posts compared\)$/);
  });
});

describe("reach by group", () => {
  it("compares each group's average reach with the average post", () => {
    expect(lift([post({ format: "reel", reach: 3000 }), post({ format: "image", reach: 1000 })], (p) => p.format)).toEqual([{ key: "reel", value: 1.5 }, { key: "image", value: 0.5 }]);
    expect(lift([], (p) => p.format)).toEqual([]);
  });
});

describe("weekly report, CSV and PDF", () => {
  const today = "2026-04-06";
  const week = periodResults({ period: 7, today, weekStart: "monday", days: [...days("instagram", addDays(today, -7), 7, 800), ...days("instagram", today, 7, 1000)], updatedAt: today });
  const f = { number: (n: number) => n.toLocaleString("en"), compact: (n: number) => n.toLocaleString("en"), percent: (n: number) => `${n}%` };

  it("writes the week's lines from the numbers", () => {
    const r = weeklyReport({ title: "Your week", week, failed: 1, best: { title: "Scarf colours", engagementRate: 13.1 }, learned: "reels get 2× reach", upcoming: 9, fmt: f });
    expect(r.lines).toEqual([
      "📣 7 posts published, 1 failed",
      "👀 7,000 people reached (+25%)",
      "💬 5% engagement",
      "🏆 Best post: “Scarf colours” (13.1% engagement)",
      "💡 Learned: reels get 2× reach",
      "⏭️ Next 7 days: 9 posts planned",
    ]);
  });

  it("exports raw numbers, one row per point, safe from spreadsheet formulas", () => {
    const csv = resultsCsv({ ...week, kpis: [{ ...week.kpis[0], label: "=HYPERLINK()" }] }, [{ id: "instagram", name: "Instagram" }]);
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe('"Metric","Value","Change","Change unit"');
    expect(lines[1]).toBe(`"'=HYPERLINK()","7000","25","percent"`);
    expect(lines).toContain('"Day","Instagram reach","Instagram engagement rate (%)"');
    expect(lines.at(-1)).toBe(`"${addDays(today, -1)}","1000","5"`); // the last full day
  });

  it("makes a one-page PDF, dropping what the standard font can't draw", async () => {
    const bytes = await weeklyReportPdf({ workspace: "Fashion Store", report: { title: "Your week", lines: ["📣 7 posts published", "Bangla: ধন্যবাদ"] }, kpis: week.kpis, value: (k) => String(k.value), delta: (k) => String(k.delta.value), madeOn: "Made today" });
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getTitle()).toBe("Your week · Fashion Store");
    const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
    expect(pdfSafe("📣 7 posts", font)).toBe("7 posts");
    expect(pdfSafe("Café ধ", font)).toBe("Café ?");
  });
});
