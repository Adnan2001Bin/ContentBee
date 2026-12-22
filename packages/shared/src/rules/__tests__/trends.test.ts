/* (R1) Platform trend signals: picks, targets, the human-pace planner, stop signs, what is kept of a post, and how
   signals reach research (ESTIMATED at most, never a promise of reach). */
import { describe, expect, it } from "vitest";
import { ReadTrendsJob, RESULT_SCHEMA, TREND_HARD } from "../browser-protocol";
import { evidenceLabel, labelFor, sourcesFor, standInResearch, basisFor } from "../research";
import {
  checkPicks,
  cleanTrendItem,
  competitorCandidates,
  hookOf,
  isTrendStop,
  jobGap,
  normalizeHandle,
  normalizeHashtag,
  pageGap,
  pendingTargets,
  planNextRead,
  researchWaitsForSignals,
  ruleSuggestions,
  signalGroups,
  signalLine,
  stopNoticeText,
  stopSign,
  stripMentions,
  targetTitle,
  targetUrl,
  TREND_DEFAULTS,
  trendPace,
  trendPlatforms,
  trendTargets,
  type PlanInput,
  type TrendSignalRow,
} from "../trends";
import { PAGE_LIMITS } from "../trend-page";

const H = 3600_000;
const NOW = Date.parse("2026-12-21T10:00:00Z");

describe("picks", () => {
  it("hashtags and handles are normalised; any script is fine", () => {
    expect(normalizeHashtag("#SourDough")).toBe("sourdough");
    expect(normalizeHashtag("##খাবার")).toBe("খাবার");
    expect(normalizeHashtag("two words")).toBe("");
    expect(normalizeHandle("@Rival.Bakery")).toBe("Rival.Bakery");
    expect(normalizeHandle("https://www.instagram.com/rival_bakery/?hl=en")).toBe("rival_bakery");
    expect(normalizeHandle("facebook.com/rivalpage")).toBe("rivalpage");
    expect(normalizeHandle("not a handle!")).toBe("");
  });

  it("platforms come from the registry: Instagram reads hashtags, Explore and competitors; Facebook competitors", () => {
    expect(trendPlatforms("hashtag")).toEqual(["instagram"]);
    expect(trendPlatforms("explore")).toEqual(["instagram"]);
    expect(trendPlatforms("competitor").sort()).toEqual(["facebook", "instagram"]);
  });

  it("checks counts only when turning on; drops duplicates and platforms that can't read competitors", () => {
    const raw = { hashtags: ["#a1", "A1", "b2"], competitors: [{ platform: "instagram", handle: "@x" }, { platform: "instagram", handle: "X" }, { platform: "tiktok", handle: "y" }] };
    expect(checkPicks(raw)).toEqual({ picks: { hashtags: ["a1", "b2"], competitors: [{ platform: "instagram", handle: "x" }] }, problems: [] });
    expect(checkPicks(raw, true).problems).toEqual(["Pick at least 5 hashtags to turn trend reading on.", "Pick at least 2 competitors to turn trend reading on."]);
    expect(checkPicks({ hashtags: Array.from({ length: 11 }, (_, i) => `t${i}`) }).problems).toEqual(["Pick at most 10 hashtags."]);
  });

  it("targets: each hashtag on Instagram, Explore once, each competitor on its platform", () => {
    const t = trendTargets({ hashtags: ["bread", "cake"], competitors: [{ platform: "facebook", handle: "Rival" }, { platform: "instagram", handle: "rival_ig" }] });
    expect(t.map((x) => x.key)).toEqual(["instagram:hashtag:bread", "instagram:hashtag:cake", "instagram:explore:explore", "facebook:competitor:rival", "instagram:competitor:rival_ig"]);
    expect(trendTargets({ hashtags: [], competitors: [] })).toEqual([]);
  });

  it("suggestions without AI: brand hashtags, category, products and city; competitors only from research's found pages", () => {
    const candidates = competitorCandidates([
      { name: "Rival", url: "https://www.instagram.com/rival_bakery/" },
      { name: "Rival FB", url: "https://facebook.com/rivalpage" },
      { name: "Blog", url: "https://example.com/rival" },
      { name: "No link" },
    ]);
    expect(candidates).toEqual([
      { platform: "instagram", handle: "rival_bakery", name: "Rival" },
      { platform: "facebook", handle: "rivalpage", name: "Rival FB" },
    ]);
    const s = ruleSuggestions({ brandHashtags: ["#BeeBakery"], category: "Bakery", products: ["Sourdough Bread", "Honey Cake"], city: "Lisbon", candidates });
    expect(s.hashtags).toEqual(["beebakery", "bakery", "sourdoughbread", "honeycake", "lisbonbakery"]);
    expect(s.competitors).toHaveLength(2);
  });
});

describe("human pace", () => {
  const targets = trendTargets({ hashtags: ["a", "b"], competitors: [{ platform: "facebook", handle: "r" }] }).map((t) => ({ ...t, lastReadAt: null as number | null }));
  const base: PlanInput = { now: NOW, hour: 11, on: true, targets, stopped: [], pagesToday: {}, pace: trendPace(), nextAt: null, openJob: false, publishSoon: false, browserOnline: true };

  it("defaults: 30 pages a day, 4 per job, pauses of 4–60 s, an hour or two between jobs, 08–22; env may only lower or raise within the hard limit", () => {
    expect(trendPace()).toMatchObject({ dailyPages: 30, pagesPerJob: 4, pauseMinMs: 4_000, pauseMaxMs: 60_000, gapMinMs: 40 * 60_000, gapMaxMs: 150 * 60_000, hours: [8, 22] });
    expect(trendPace({ dailyPages: 500 }).dailyPages).toBe(TREND_HARD.dailyPages);
    expect(trendPace({ fast: true })).toMatchObject({ pauseMinMs: 2_000, gapMinMs: 60_000, hours: [0, 24], dailyPages: 30 });
  });

  it("pauses between pages are random within the job's range and never outside the hard limits", () => {
    expect(pageGap(0, 4_000, 60_000)).toBe(4_000);
    expect(pageGap(0.5, 4_000, 60_000)).toBe(18_000);
    expect(pageGap(0.9999999, 4_000, 60_000)).toBeLessThanOrEqual(60_000);
    expect(pageGap(0, 0, 0)).toBe(TREND_HARD.pauseMinMs);
    expect(pageGap(0.99, 1_000_000, 2_000_000)).toBeLessThanOrEqual(TREND_HARD.pauseMaxMs);
    expect(jobGap(0, trendPace())).toBe(40 * 60_000);
  });

  it("the stalest due target first, at most the job's pages and what is left today", () => {
    const r = planNextRead({ ...base, targets: targets.map((t, i) => ({ ...t, lastReadAt: i === 0 ? NOW - 7 * 24 * H : null })) });
    expect(r).toEqual({ read: expect.objectContaining({ key: "facebook:competitor:r" }), maxPages: 4 });
    expect(planNextRead({ ...base, pagesToday: { facebook: 29, instagram: 30 } })).toEqual({ read: expect.objectContaining({ platform: "facebook" }), maxPages: 1 });
  });

  it("waits: off, nothing picked, all read this week, a read running, the night, a post soon, no browser, the gap, the limit, a stop", () => {
    expect(planNextRead({ ...base, on: false })).toEqual({ wait: "off" });
    expect(planNextRead({ ...base, targets: [] })).toEqual({ wait: "no_picks" });
    expect(planNextRead({ ...base, targets: targets.map((t) => ({ ...t, lastReadAt: NOW - H })) })).toEqual({ wait: "done" });
    expect(planNextRead({ ...base, openJob: true })).toEqual({ wait: "open_job" });
    expect(planNextRead({ ...base, hour: 23 })).toEqual({ wait: "hours" });
    expect(planNextRead({ ...base, hour: 7 })).toEqual({ wait: "hours" });
    expect(planNextRead({ ...base, publishSoon: true })).toEqual({ wait: "publish_soon" });
    expect(planNextRead({ ...base, browserOnline: false })).toEqual({ wait: "offline" });
    expect(planNextRead({ ...base, nextAt: NOW + 1 })).toEqual({ wait: "gap" });
    expect(planNextRead({ ...base, pagesToday: { instagram: 30, facebook: 30 } })).toEqual({ wait: "limit" });
    expect(planNextRead({ ...base, stopped: ["instagram", "facebook"] })).toEqual({ wait: "stopped" });
    // a stop on one platform leaves the other reading
    expect(planNextRead({ ...base, stopped: ["instagram"] })).toEqual({ read: expect.objectContaining({ platform: "facebook" }), maxPages: 4 });
  });

  it("catch-up: what was missed while no browser was online is each due once; research waits a capped time, never for ever", () => {
    const missed = targets.map((t) => ({ ...t, lastReadAt: NOW - 8 * 24 * H }));
    expect(pendingTargets(missed, NOW, [])).toBe(4);
    expect(pendingTargets(missed, NOW, ["instagram"])).toBe(1);
    const dueAt = NOW - H;
    expect(researchWaitsForSignals({ on: true, pending: 3, now: NOW, dueAt })).toBe(true);
    expect(researchWaitsForSignals({ on: true, pending: 3, now: dueAt + TREND_DEFAULTS.researchWaitMs, dueAt })).toBe(false);
    expect(researchWaitsForSignals({ on: true, pending: 0, now: NOW, dueAt })).toBe(false);
    expect(researchWaitsForSignals({ on: false, pending: 3, now: NOW, dueAt })).toBe(false);
  });
});

describe("stops and what is kept", () => {
  it("a checkpoint, a warning, a login wall or a block is a stop sign; a caption is never read for one", () => {
    expect(stopSign("/challenge/abc/", "")).toMatch(/^url:/);
    expect(stopSign("/accounts/login/?next=/explore/", "")).toMatch(/^url:/);
    expect(stopSign("/checkpoint/1501092823525282/", "")).toMatch(/^url:/);
    expect(stopSign("/explore/tags/x/", "Help us confirm it’s you")).toBe("text:help us confirm it’s you");
    expect(stopSign("/explore/tags/x/", "Try Again Later\nWe restrict certain activity")).toMatch(/^text:/);
    expect(stopSign("/explore/tags/x/", "Log in to see photos and videos from friends")).toMatch(/^text:/);
    expect(stopSign("/explore/tags/bread/", "#bread\nTop posts")).toBeNull();
    expect(isTrendStop("checkpoint") && isTrendStop("not_logged_in") && isTrendStop("blocked_by_platform")).toBe(true);
    expect(isTrendStop("ui_changed") || isTrendStop("timeout") || isTrendStop(null)).toBe(false);
  });

  it("people are never kept: mentions become @…, only allowed fields, short snippet, hashtags normalised, sound name only", () => {
    expect(stripMentions("Thanks @anna.b and @Bob_1! mail@shop")).toBe("Thanks @… and @…! mail@shop");
    const long = `${"word ".repeat(60)}@someone #Tag`;
    const item = cleanTrendItem({ url: "https://www.instagram.com/p/X/", format: "reel", likes: 12.4, comments: -1, views: 1000, caption: long, sound: "rival_baker · Original audio", postedAt: "2026-12-20T09:00:00Z", ...({ commenters: ["jane"], author: "rival_baker" } as object) });
    expect(Object.keys(item).sort()).toEqual(["format", "hashtags", "likes", "postedAt", "snippet", "sound", "url", "views"]);
    expect(item.snippet.length).toBeLessThanOrEqual(TREND_HARD.snippet);
    expect(item.likes).toBe(12);
    expect(item.sound).toBe("Original audio");
    expect(item.hashtags).toEqual(["tag"]);
    expect(JSON.stringify(item)).not.toContain("jane");
    expect(JSON.stringify(item)).not.toContain("rival_baker");
    expect(hookOf("Fresh bread at 6! Come early.\n#bakery @anna")).toBe("Fresh bread at 6!");
    expect(PAGE_LIMITS).toEqual({ snippet: TREND_HARD.snippet, hashtags: TREND_HARD.hashtags, sound: TREND_HARD.sound });
  });

  it("the protocol refuses too many pages, pauses past the hard limit and too much text", () => {
    const job = { kind: "readTrends", platform: "instagram", target: { kind: "hashtag", value: "bread" }, maxPages: 4, pauseMs: { min: 4000, max: 60000 }, dailyPages: 30 };
    expect(ReadTrendsJob.safeParse(job).success).toBe(true);
    expect(ReadTrendsJob.safeParse({ ...job, maxPages: 7 }).success).toBe(false);
    expect(ReadTrendsJob.safeParse({ ...job, dailyPages: 61 }).success).toBe(false);
    expect(ReadTrendsJob.safeParse({ ...job, target: { kind: "hashtag", value: "../login" } }).success).toBe(false);
    expect(RESULT_SCHEMA.readTrends.safeParse({ items: [{ url: "https://www.instagram.com/p/X/", format: "image", snippet: "x".repeat(151) }], pages: 2 }).success).toBe(false);
    expect(RESULT_SCHEMA.readTrends.safeParse({ items: [{ url: "https://evil.example/p/X/", format: "image" }], pages: 2 }).success).toBe(false);
    expect(RESULT_SCHEMA.readTrends.safeParse({ items: [], pages: 1, commenters: ["x"] }).success).toBe(false);
  });

  it("the stop notice names the platform from the registry and says how to resume", () => {
    expect(stopNoticeText("instagram")).toBe("Trend reading stopped on Instagram: the page showed a checkpoint, a warning or a login page. Check Instagram in your browser, then resume it in Settings → Trend reading.");
  });
});

describe("signals in research", () => {
  const row = (i: number, o: Partial<TrendSignalRow> = {}): TrendSignalRow => ({ id: `s${i}`, platform: "instagram", kind: "hashtag", target: "bread", url: `https://www.instagram.com/p/${i}/`, format: i < 4 ? "reel" : "image", likes: 100 * i, comments: i, views: i < 4 ? 1000 * i : null, snippet: "", hook: `Hook ${i % 2}`, hashtags: [], sound: i === 1 ? "Original audio" : null, readAt: `2026-12-2${i % 2}T09:00:00.000Z`, ...o });
  const groups = signalGroups([1, 2, 3, 4, 5].map((i) => row(i)).concat(row(9, { platform: "facebook", kind: "competitor", target: "rival", format: "text" })));

  it("groups by page with counts made by code", () => {
    expect(groups[0]).toMatchObject({ id: "instagram:hashtag:bread", title: "#bread on Instagram", posts: 5, formats: [{ format: "reel", count: 3 }, { format: "image", count: 2 }], medianLikes: 300, medianViews: 2000, hooks: ["Hook 1", "Hook 0"], sounds: ["Original audio"], readAt: "2026-12-21T09:00:00.000Z", url: "https://www.instagram.com/explore/tags/bread/" });
    expect(groups[1].title).toBe("@rival on Facebook");
    expect(targetTitle("instagram", "explore", "explore")).toBe("Instagram Explore");
    expect(targetUrl("facebook", "competitor", "rival")).toBe("https://www.facebook.com/rival/");
    expect(signalLine("P1", groups[0], (d) => d.slice(0, 10))).toBe('P1: #bread on Instagram, read 2026-12-21: 5 top posts (3 Reels, 2 photos); typical post: 300 likes, 3 comments, 2000 views; opening lines: "Hook 1" | "Hook 0"; sounds: "Original audio"');
  });

  it("platform evidence is ESTIMATED at most, shown as from your browser with its date, and says it is not a promise", () => {
    const ctx = { insights: [], results: [], holidays: [], signals: groups };
    const ev = [{ kind: "platform" as const, signalId: groups[0].id }];
    expect(evidenceLabel(ev[0], ctx)).toBe("estimated");
    expect(labelFor(ev, ctx, { proposed: "verified" })).toBe("estimated");
    expect(evidenceLabel({ kind: "platform", signalId: "nope" }, ctx)).toBe("ai");
    expect(sourcesFor(ev, ctx)).toEqual([{ kind: "platform", title: "From your browser: #bread on Instagram", url: "https://www.instagram.com/explore/tags/bread/", date: "2026-12-21" }]);
    expect(basisFor(ev, ctx, "estimated")).toContain("not a promise of reach");
  });

  it("the simple version names the leading format on a niche page as an estimate", () => {
    const r = standInResearch({ country: "Portugal", today: "2026-12-21", fmtDate: (d) => d, products: [], holidays: [], insights: [], signals: groups });
    const f = r.findings.find((x) => x.topic === "Trends");
    expect(f).toMatchObject({ label: "estimated", title: "Reels are 3 of the 5 top posts on #bread on Instagram" });
    expect(f!.detail).toMatch(/reach isn't promised/);
    expect(f!.sources?.[0]).toMatchObject({ kind: "platform" });
  });
});
