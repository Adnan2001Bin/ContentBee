import { cardRest, cardTotalOf, FEW_FOLLOWERS_TEXT } from "../insights-page";
import { nextReadingTime } from "../insights";
import { instantToWallTime, wallTimeToInstant } from "../format";
/* (R2) The page's own insights: labels → numbers, the "when your followers are online" chart → 24 scores, the
   human-pace planner (shared budget and stops with trend reads), what is kept (own platform only, nothing about
   people), the time-zone move, the best-time blend and the insights research and the plan read. */
import { describe, expect, it } from "vitest";
import { INSIGHTS_MIN_VERSION, InsightsData, ReadInsightsJob, RESULT_SCHEMA, versionAtLeast } from "../browser-protocol";
import { trendPace } from "../trends";
import {
  audienceGrid,
  audienceInsights,
  blendGrids,
  busyDays,
  cleanInsights,
  countOf,
  dayOf,
  daysFromPoints,
  formatShares,
  hasNumbers,
  hourOf,
  hoursFromPoints,
  INSIGHTS_DEFAULTS,
  insightField,
  insightsPlatforms,
  insightsStopNoticeText,
  nextReadAt,
  offsetMinutes,
  onlineText,
  peakWindow,
  periodDaysOf,
  planNextInsights,
  refreshMsOf,
  shiftHours,
  signedCountOf,
  splitFormatOf,
  type InsightsPlanInput,
} from "../insights";

describe("insights page parsing (R2)", () => {
  it("labels name numbers in Meta's several spellings; unknown labels are not read", () => {
    expect(insightField("Accounts reached")).toBe("reach");
    expect(insightField("  Viewers ")).toBe("reach");
    expect(insightField("Total followers")).toBe("followers");
    expect(insightField("Net follows")).toBe("followersChange");
    expect(insightField("Content interactions:")).toBe("engaged");
    expect(insightField("Facebook Page visits")).toBe("profileVisits");
    expect(insightField("Ad spend")).toBeNull();
    expect(insightField("Accounts reached by people who follow you and also some long text")).toBeNull();
  });

  it("counts, signed counts and the period", () => {
    expect(countOf("1.2K")).toBe(1200);
    expect(countOf("12,345 accounts")).toBe(12345);
    expect(signedCountOf("+1,234")).toBe(1234);
    expect(signedCountOf("−12")).toBe(-12);
    expect(signedCountOf("-3.4K")).toBe(-3400);
    expect(periodDaysOf("Last 28 days")).toBe(28);
    expect(periodDaysOf("Nov 25 – Dec 22")).toBeNull();
  });

  it("hour and day labels of a chart", () => {
    expect([hourOf("12a"), hourOf("3a"), hourOf("12p"), hourOf("9 PM"), hourOf("9pm"), hourOf("21:00"), hourOf("6"), hourOf("a.m."), hourOf("25")]).toEqual([0, 3, 12, 21, 21, 21, 6, null, null]);
    expect([dayOf("Mon"), dayOf("Tues"), dayOf("Thursday"), dayOf("Su"), dayOf("T"), dayOf("x")]).toEqual([0, 1, 3, 6, null, null]);
  });

  it("3-hour buckets fill every hour; the highest slot is 100; too few points say nothing", () => {
    const h = hoursFromPoints([0, 3, 6, 9, 12, 15, 18, 21].map((hour, i) => ({ hour, value: [10, 5, 20, 40, 60, 70, 100, 80][i] })))!;
    expect(h).toHaveLength(24);
    expect(h.slice(18, 21)).toEqual([100, 100, 100]);
    expect(h[0]).toBe(10);
    expect(h[23]).toBe(80);
    expect(hoursFromPoints([{ hour: 1, value: 3 }, { hour: 2, value: 4 }])).toBeNull();
    expect(hoursFromPoints([0, 1, 2].map((hour) => ({ hour, value: 0 })))).toBeNull();
    expect(daysFromPoints([0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, value: day + 1 })))).toEqual([14, 29, 43, 57, 71, 86, 100]);
    expect(daysFromPoints([{ day: 0, value: 1 }])).toBeNull();
  });

  it("content types become shares", () => {
    expect(splitFormatOf("Reels")).toBe("reel");
    expect(splitFormatOf("Posts")).toBe("image");
    expect(splitFormatOf("Stories")).toBe("story");
    expect(splitFormatOf("Lives")).toBeNull();
    expect(formatShares([{ format: "reel", value: 620 }, { format: "image", value: 280 }, { format: "story", value: 100 }])).toEqual([
      { format: "reel", share: 62 },
      { format: "image", share: 28 },
      { format: "story", share: 10 },
    ]);
    expect(formatShares([{ format: "reel", value: 5 }])).toBeNull();
  });
});

describe("insights protocol (R2)", () => {
  it("jobs carry the own account; only 1.0.22+ knows them (R2 fix); the answer is strict (no names, no captions)", () => {
    expect(versionAtLeast("1.0.22", INSIGHTS_MIN_VERSION)).toBe(true);
    expect(versionAtLeast("1.0.21", INSIGHTS_MIN_VERSION)).toBe(false);
    expect(ReadInsightsJob.safeParse({ kind: "readInsights", platform: "facebook", account: { id: "1", name: "P", handle: "", assetId: "9" }, maxPages: 5, pauseMs: { min: 2000, max: 6000 }, dailyPages: 30 }).success).toBe(true);
    expect(ReadInsightsJob.safeParse({ kind: "readInsights", platform: "facebook", maxPages: 5, pauseMs: { min: 2000, max: 6000 }, dailyPages: 30 }).success).toBe(false);
    const ok = { pages: 3, sources: ["insights", "profile"], reach: 1200, followers: 340, activeHours: { tz: "Asia/Dhaka", hours: Array(24).fill(50) }, topPosts: [{ url: "https://www.instagram.com/p/A1/", format: "reel", views: 900 }] };
    expect(RESULT_SCHEMA.readInsights.safeParse(ok).success).toBe(true);
    expect(InsightsData.safeParse({ ...ok, followerNames: ["jane"] }).success).toBe(false);
    expect(InsightsData.safeParse({ ...ok, topPosts: [{ url: "https://www.instagram.com/p/A1/", format: "reel", caption: "hi @jane" }] }).success).toBe(false);
    expect(InsightsData.safeParse({ ...ok, topPosts: [{ url: "https://evil.example/p/1", format: "reel" }] }).success).toBe(false);
    expect(InsightsData.safeParse({ ...ok, activeHours: { tz: "x; drop", hours: Array(24).fill(1) } }).success).toBe(false);
    expect(InsightsData.safeParse({ ...ok, activeHours: { tz: "UTC", hours: Array(23).fill(1) } }).success).toBe(false);
  });

  it("the server keeps only posts on the job's own platform, best first, and knows an empty answer", () => {
    const d = InsightsData.parse({ pages: 2, sources: ["profile"], followers: 10, topPosts: [{ url: "https://www.instagram.com/p/A/", format: "image", likes: 5 }, { url: "https://www.facebook.com/x/posts/1", format: "image", likes: 50 }, { url: "https://www.instagram.com/p/B/", format: "reel", views: 900 }, { url: "https://www.instagram.com/p/A/", format: "image", likes: 5 }] });
    expect(cleanInsights(d, "instagram").topPosts?.map((p) => p.url)).toEqual(["https://www.instagram.com/p/B/", "https://www.instagram.com/p/A/"]);
    expect(hasNumbers(InsightsData.parse({ pages: 1, sources: [] }))).toBe(false);
  });
});

describe("insights pace (R2)", () => {
  const base = (o: Partial<InsightsPlanInput> = {}): InsightsPlanInput => ({
    now: Date.parse("2026-12-23T10:00:00Z"),
    hour: 10,
    on: true,
    targets: [
      { platform: "facebook", accountId: "a1", externalId: "100", lastAttemptAt: null, inBrowser: true },
      { platform: "instagram", accountId: "a2", externalId: "bee", lastAttemptAt: Date.parse("2026-12-20T10:00:00Z"), inBrowser: true },
    ],
    stopped: [],
    pagesToday: {},
    pace: trendPace(),
    refreshMs: INSIGHTS_DEFAULTS.refreshMs,
    nextAt: null,
    openJob: false,
    publishSoon: false,
    browserOnline: true,
    ...o,
  });

  it("the platforms come from the registry", () => {
    expect(insightsPlatforms()).toEqual(expect.arrayContaining(["facebook", "instagram"]));
  });

  it("reads the account never read first, within the job's page cap", () => {
    expect(planNextInsights(base())).toEqual({ read: expect.objectContaining({ platform: "facebook" }), maxPages: 5 });
  });

  it("every reason to wait, in order", () => {
    expect(planNextInsights(base({ on: false }))).toEqual({ wait: "off" });
    expect(planNextInsights(base({ targets: [] }))).toEqual({ wait: "no_account" });
    const fresh = Date.parse("2026-12-23T09:00:00Z");
    expect(planNextInsights(base({ targets: base().targets.map((t) => ({ ...t, lastAttemptAt: fresh })) }))).toEqual({ wait: "done" });
    expect(planNextInsights(base({ openJob: true }))).toEqual({ wait: "open_job" });
    expect(planNextInsights(base({ hour: 23 }))).toEqual({ wait: "hours" });
    expect(planNextInsights(base({ publishSoon: true }))).toEqual({ wait: "publish_soon" });
    expect(planNextInsights(base({ browserOnline: false }))).toEqual({ wait: "offline" });
    expect(planNextInsights(base({ nextAt: Date.parse("2026-12-23T11:00:00Z") }))).toEqual({ wait: "gap" });
    expect(planNextInsights(base({ stopped: ["facebook", "instagram"] }))).toEqual({ wait: "stopped" });
    expect(planNextInsights(base({ pagesToday: { facebook: 30, instagram: 30 } }))).toEqual({ wait: "limit" });
    expect(planNextInsights(base({ targets: base().targets.map((t) => ({ ...t, inBrowser: false })) }))).toEqual({ wait: "not_in_browser" });
  });

  it("a stopped platform or one at its budget is skipped; the pages left cap the job", () => {
    expect(planNextInsights(base({ stopped: ["facebook"] }))).toEqual({ read: expect.objectContaining({ platform: "instagram" }), maxPages: 5 });
    expect(planNextInsights(base({ pagesToday: { facebook: 28 } }))).toEqual({ read: expect.objectContaining({ platform: "facebook" }), maxPages: 2 });
  });

  it("about every two days; 10 minutes in the dev test pace; the next read time", () => {
    expect(refreshMsOf(false)).toBe(46 * 3600_000);
    expect(refreshMsOf(true)).toBe(10 * 60_000);
    expect(nextReadAt(1000, 500, null)).toBe(1500);
    expect(nextReadAt(1000, 500, 9000)).toBe(9000);
    expect(nextReadAt(null, 500, null)).toBeNull();
  });
});

describe("insights in best times and planning (R2)", () => {
  const at = new Date("2026-12-23T12:00:00Z");
  it("hours move from the browser's time zone into the workspace's", () => {
    expect(offsetMinutes("Asia/Dhaka", at)).toBe(360);
    expect(offsetMinutes("UTC", at)).toBe(0);
    const hours = Array.from({ length: 24 }, (_, h) => (h === 20 ? 100 : 0));
    // 20:00 in Dhaka is 14:00 UTC
    expect(shiftHours(hours, "Asia/Dhaka", "UTC", at).indexOf(100)).toBe(14);
    expect(shiftHours(hours, "UTC", "UTC", at)).toEqual(hours);
  });

  it("the audience grid weighs days; the blend keeps own results heavier and never invents a platform", () => {
    const hours = Array.from({ length: 24 }, (_, h) => (h >= 19 && h <= 21 ? 100 : 10));
    const g = audienceGrid(hours, [100, 50, 50, 50, 50, 0, 0])!;
    expect(g[0][20]).toBe(100);
    expect(g[6][20]).toBe(50);
    expect(audienceGrid(hours.slice(1))).toBeNull();
    const own = { instagram: Array.from({ length: 7 }, () => Array.from({ length: 24 }, (_, h) => (h === 12 ? 100 : 0))) };
    const b = blendGrids(own, { instagram: g, facebook: g });
    expect(b.instagram[0][12]).toBe(Math.round(0.6 * 100 + 0.4 * 10));
    expect(b.instagram[0][20]).toBe(40);
    expect(b.facebook).toEqual(g);
    expect(Object.keys(blendGrids(own, {}))).toEqual(["instagram"]);
  });

  it("the online window and busy days; insights say what the platform's chart shows, ESTIMATED, with the read's date", () => {
    const hours = Array.from({ length: 24 }, (_, h) => (h >= 19 && h <= 21 ? 100 : 10));
    expect(peakWindow(hours)).toEqual({ from: 19, to: 21 });
    expect(busyDays([100, 90, 50, 40, 30, 20, 10])).toEqual([0, 1]);
    const fmt = { hour: (h: number) => `${String(h).padStart(2, "0")}:00`, day: (d: number) => ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][d], date: () => "22 Dec", number: String };
    expect(onlineText(hours, [100, 90, 50, 40, 30, 20, 10], fmt)).toBe("around 19:00–21:00 on Monday and Tuesday");
    const list = audienceInsights([{ platform: "instagram", readAt: new Date("2026-12-22T10:00:00Z"), periodDays: 30, hours, days: null, formats: [{ format: "reel", share: 62 }, { format: "image", share: 28 }, { format: "story", share: 10 }] }], at, fmt);
    expect(list).toEqual([
      { key: "audience:hours:instagram", label: "estimated", title: "Your Instagram followers are online most around 19:00–21:00", evidence: "From your browser: Instagram insights, read 22 Dec (last 30 days)", change: "Suggest 19:00–21:00 first when scheduling Instagram posts" },
      { key: "audience:format:instagram:reel", label: "estimated", title: "Reels bring 62% of your Instagram reach", evidence: "From your browser: Instagram insights, read 22 Dec (last 30 days): Reels 62%, Photo posts 28%, Stories 10%", change: "Suggest more reels for Instagram when planning" },
    ]);
    // a stale snapshot shapes nothing
    expect(audienceInsights([{ platform: "instagram", readAt: new Date("2026-10-01T10:00:00Z"), periodDays: null, hours, days: null, formats: [] }], at, fmt)).toEqual([]);
  });

  it("the stop notice names the platform", () => {
    expect(insightsStopNoticeText("instagram")).toBe("Reading your insights stopped on Instagram: the page showed a checkpoint, a warning or a login page. Check Instagram in your browser, then resume it in Settings → Trend reading.");
  });
});

/* (R2 fix, from the live Business Suite pages 2026-12-23) */
describe("R2 fix: Business Suite cards, few followers, the budget day, the next read time", () => {
  it("a card's total is the first standalone number after its filler words, never the axis numbers or timestamps", () => {
    expect(cardTotalOf("\u200b Export 38 100% Nov 22 Nov 27 0 5 10 15 20 1795334400")).toBe(38);
    expect(cardTotalOf("\u200b Export 1.2K 100% Nov 22")).toBe(1200);
    expect(cardTotalOf(" Export 1,234 12% 0 5")).toBe(1234);
    expect(cardTotalOf("\u200b Lifetime 0 You need 100 followers")).toBe(0);
    expect(cardTotalOf("\u200b Export +42 3%", true)).toBe(42);
    expect(cardTotalOf("\u200b Export")).toBeNull();
    expect(cardTotalOf("Viewers \u200b Export 1 100%")).toBeNull();
    expect(cardRest("\u200b Export")).toBe("");
    expect(insightField("Viewers\u200b")).toBe("reach");
    expect(insightField("Follows")).toBe("followersChange");
    expect(insightField("Visits")).toBe("profileVisits");
    expect(insightField("Content interactions")).toBe("engaged");
    expect(insightField("Views")).toBeNull();
    expect(insightField("Link clicks")).toBeNull();
    expect(periodDaysOf("Last 30 days: Nov 22, 2026 – Dec 21, 2026")).toBe(30);
  });

  it("'You need 100 followers' is recognised; notes are kept, refused when unknown, and few followers alone is worth storing", () => {
    expect(FEW_FOLLOWERS_TEXT.test("You need 100 followers who are not also friends to see this demographic data.")).toBe(true);
    expect(FEW_FOLLOWERS_TEXT.test("Age & genderYou need 100 followers who are not also friends")).toBe(true);
    expect(FEW_FOLLOWERS_TEXT.test("Followers Lifetime 0")).toBe(false);
    const d = InsightsData.parse({ pages: 2, sources: ["audience"], followers: 0, notes: ["few_followers", "viewers"] });
    expect(cleanInsights(d, "facebook").notes).toEqual(["few_followers", "viewers"]);
    expect(hasNumbers(InsightsData.parse({ pages: 1, sources: [], notes: ["few_followers"] }))).toBe(true);
    expect(InsightsData.safeParse({ pages: 1, sources: [], notes: ["top_followers"] }).success).toBe(false);
    expect(ReadInsightsJob.safeParse({ kind: "readInsights", platform: "facebook", account: { id: "1", name: "B", handle: "" }, maxPages: 3, pauseMs: { min: 4000, max: 60000 }, dailyPages: 30, day: "2026-12-23" }).success).toBe(true);
    expect(ReadInsightsJob.safeParse({ kind: "readInsights", platform: "facebook", account: { id: "1", name: "B", handle: "" }, maxPages: 3, pauseMs: { min: 4000, max: 60000 }, dailyPages: 30, day: "23/12/2026" }).success).toBe(false);
    expect(INSIGHTS_MIN_VERSION).toBe("1.0.22");
  });

  it("the next read is never in the past, waits for the next day's reading hours after today's limit, and stays inside reading hours", () => {
    const tz = "America/Chicago";
    const at = (w: string) => wallTimeToInstant(w, tz).getTime();
    const wall = (ms: number) => instantToWallTime(ms, tz);
    const now = at("2026-12-22T23:50");
    // a time already past → now, but 23:50 is outside 08–22 → tomorrow 08:00
    expect(wall(nextReadingTime(at("2026-12-22T23:42"), { now, tz, hours: [8, 22], limitReached: false }))).toBe("2026-12-23T08:00");
    // limit reached at 15:00 → tomorrow's 08:00
    expect(wall(nextReadingTime(at("2026-12-22T15:10"), { now: at("2026-12-22T15:00"), tz, hours: [8, 22], limitReached: true }))).toBe("2026-12-23T08:00");
    // before the reading hours → today at 08:00
    expect(wall(nextReadingTime(at("2026-12-22T05:00"), { now: at("2026-12-22T04:00"), tz, hours: [8, 22], limitReached: false }))).toBe("2026-12-22T08:00");
    // inside the hours, in the future: unchanged; the dev pace (0–24) only waits for the limit
    expect(wall(nextReadingTime(at("2026-12-22T16:00"), { now: at("2026-12-22T15:00"), tz, hours: [8, 22], limitReached: false }))).toBe("2026-12-22T16:00");
    expect(wall(nextReadingTime(at("2026-12-22T16:00"), { now: at("2026-12-22T15:00"), tz, hours: [0, 24], limitReached: true }))).toBe("2026-12-23T00:00");
  });
});
