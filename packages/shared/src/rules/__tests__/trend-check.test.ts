/* (R3) The trend analyst and the twice-weekly trend check: windows in the workspace's own time zone, candidate strength
   (fresh, enough posts, a clear lead, plannable, supported), the decision's skips, duplicates of the week's plan, the
   slot, the idea check, Autopilot's refusal, and how research labels and shows browser-derived evidence. */
import { describe, expect, it } from "vitest";
import { autopilotDecision, TREND_APPROVAL_REASON } from "../automation";
import { basisFor, labelFor, originsOf, sourcesFor, type EvidenceContext } from "../research";
import { instantToWallTime, wallTimeToInstant } from "../format";
import {
  duplicatesPlan,
  ruleTrendIdea,
  sameIdea,
  TREND_CHECK,
  TREND_CHECK_WHY,
  trendCandidates,
  trendCheckDecision,
  trendCheckDue,
  trendCheckViewOf,
  trendEvidence,
  trendIdeaProblem,
  trendPlanOf,
  trendPostLine,
  trendSlot,
  trendWhy,
  trendWindow,
  type CandidateContext,
  type TrendCandidate,
} from "../trend-check";
import { signalGroups, type TrendSignalRow } from "../trends";

const NOW = Date.parse("2026-12-23T12:00:00Z");
const day = 864e5;

function rows(platform: string, kind: "hashtag" | "explore" | "competitor", target: string, formats: string[], readAt = new Date(NOW - 3600_000).toISOString()): TrendSignalRow[] {
  return formats.map((format, i) => ({ id: `${target}-${i}`, platform, kind, target, url: `https://www.instagram.com/p/${target}${i}/`, format, likes: 100 + i, comments: i, views: null, snippet: "", hook: i === 0 ? "Three ways to wear it" : "", hashtags: [], sound: i === 0 ? "Original audio" : null, readAt }));
}
const ctx = (o: Partial<CandidateContext> = {}): CandidateContext => ({ now: NOW, formats: { instagram: ["image", "carousel", "reel", "story"], facebook: ["text", "image", "video", "reel"] }, name: (p) => (p === "instagram" ? "Instagram" : "Facebook"), findings: [], insights: [], ...o });

describe("(R3) check windows, twice a week in the workspace's own time zone", () => {
  it("windows start on week start + 1 and + 4 days, due from 10:00 local (Monday week: Tuesday and Friday)", () => {
    // Wednesday 23 Dec 2026 in Chicago: the current window started Tuesday 22nd, the next is Friday 25th
    const w = trendWindow(NOW, "America/Chicago", "monday");
    expect(w.key).toBe("2026-12-22");
    expect(instantToWallTime(w.dueAt, "America/Chicago")).toBe("2026-12-22T10:00");
    expect(instantToWallTime(w.nextDueAt, "America/Chicago")).toBe("2026-12-25T10:00");
  });

  it("follows the region's week start: a Saturday week (Dhaka) has Sunday and Wednesday windows, a Sunday week Monday and Thursday", () => {
    const dhaka = trendWindow(NOW, "Asia/Dhaka", "saturday");
    expect(dhaka.key).toBe("2026-12-23");
    expect(instantToWallTime(dhaka.dueAt, "Asia/Dhaka")).toBe("2026-12-23T10:00");
    const us = trendWindow(NOW, "America/New_York", "sunday");
    expect(us.key).toBe("2026-12-21");
    expect(instantToWallTime(us.nextDueAt, "America/New_York")).toBe("2026-12-24T10:00");
  });

  it("the same instant is a different local day in another zone (never a fixed zone)", () => {
    const late = Date.parse("2026-12-21T23:30:00Z");
    expect(trendWindow(late, "Pacific/Auckland", "monday").key).toBe("2026-12-22");
    expect(trendWindow(late, "America/Los_Angeles", "monday").key).toBe("2026-12-18");
  });

  it("is due only from its hour and only once (checked windows never run again)", () => {
    const tz = "Europe/Lisbon";
    const before = wallTimeToInstant("2026-12-22T09:00", tz).getTime();
    const w = trendWindow(before, tz, "monday");
    expect(w.key).toBe("2026-12-22");
    expect(trendCheckDue(before, w, false)).toBe(false);
    const after = wallTimeToInstant("2026-12-22T10:05", tz).getTime();
    expect(trendCheckDue(after, trendWindow(after, tz, "monday"), false)).toBe(true);
    expect(trendCheckDue(after, trendWindow(after, tz, "monday"), true)).toBe(false);
  });

  it("TREND_CHECK_FAST: a window every 15 minutes, due at once", () => {
    const w = trendWindow(NOW + 7 * 60_000, "Asia/Dhaka", "saturday", { fast: true });
    expect(w.dueAt).toBe(NOW);
    expect(w.nextDueAt - w.dueAt).toBe(TREND_CHECK.fastWindowMin * 60_000);
    expect(w.key).toBe(instantToWallTime(NOW, "Asia/Dhaka"));
  });
});

describe("(R3) candidates and their strength (code decides)", () => {
  it("two pages agreeing on Reels with 60 %+ of the top posts and fresh reads are strong", () => {
    const g = signalGroups([...rows("instagram", "hashtag", "linen", ["reel", "reel", "reel", "image", "carousel"]), ...rows("instagram", "explore", "explore", ["reel", "reel", "reel", "image"])]);
    const [c] = trendCandidates(g, ctx());
    expect(c.key).toBe("instagram:reel");
    expect(c.strength).toBe("strong");
    expect(c.support.pages).toBe(1);
    expect(c.title).toContain("Reels lead the top posts on #linen on Instagram");
  });

  it("one page alone is medium (no support), and becomes strong with a web finding or the own insights naming the format", () => {
    const g = signalGroups(rows("instagram", "hashtag", "linen", ["reel", "reel", "reel", "image", "image"]));
    expect(trendCandidates(g, ctx())[0].strength).toBe("medium");
    expect(trendCandidates(g, ctx())[0].weak).toEqual(["no_support"]);
    const web = trendCandidates(g, ctx({ findings: [{ id: "f1", label: "estimated", title: "Short reels of the fabric work well", detail: "" }] }))[0];
    expect(web.strength).toBe("strong");
    expect(web.support.web?.id).toBe("f1");
    // an AI suggestion is never support
    expect(trendCandidates(g, ctx({ findings: [{ id: "f2", label: "ai", title: "Reels", detail: "" }] }))[0].strength).toBe("medium");
    const own = trendCandidates(g, ctx({ insights: [{ id: "i1", key: "audience:format:instagram:reel", title: "Reels bring 58 % of your reach" }] }))[0];
    expect(own.strength).toBe("strong");
    // an undone insight is no support
    expect(trendCandidates(g, ctx({ insights: [{ id: "i1", key: "audience:format:instagram:reel", title: "x", undone: true }] }))[0].strength).toBe("medium");
  });

  it("stale reads, too few posts, no clear lead or a format the platform can't post are weak", () => {
    const old = new Date(NOW - TREND_CHECK.freshMs - 3600_000).toISOString();
    const stale = trendCandidates(signalGroups([...rows("instagram", "hashtag", "a", ["reel", "reel", "reel"], old), ...rows("instagram", "hashtag", "b", ["reel", "reel", "reel"], old)]), ctx())[0];
    expect(stale.strength).toBe("weak");
    expect(stale.weak).toContain("stale");
    const few = trendCandidates(signalGroups(rows("instagram", "hashtag", "a", ["reel", "reel"])), ctx({ insights: [{ id: "i", key: "audience:format:instagram:reel", title: "t" }] }))[0];
    expect(few.weak).toContain("few_posts");
    const mixed = trendCandidates(signalGroups(rows("instagram", "hashtag", "a", ["reel", "image", "carousel", "story", "image", "reel"])), ctx())[0];
    expect(mixed.strength).toBe("weak");
    const notConnected = trendCandidates(signalGroups([...rows("facebook", "competitor", "x", ["video", "video", "video"]), ...rows("facebook", "competitor", "y", ["video", "video", "video"])]), ctx({ formats: { instagram: ["reel"] } }))[0];
    expect(notConnected.weak).toContain("not_plannable");
  });
});

describe("(R3) the decision: never a post for a weak, stale, duplicate or impossible trend", () => {
  const strong = trendCandidates(signalGroups([...rows("instagram", "hashtag", "linen", ["reel", "reel", "reel", "image"]), ...rows("instagram", "explore", "explore", ["reel", "reel", "reel", "image"])]), ctx());
  const base = { on: true, candidates: strong, signalCount: 2, paused: false, postsLeft: null, recentTrendKeys: [] as string[] };
  it("goes with at most TREND_CHECK.maxCandidates strong candidates", () => {
    const d = trendCheckDecision(base);
    expect(d.go).toBe(true);
    if (d.go) expect(d.candidates.map((c) => c.key)).toEqual(["instagram:reel"]);
  });
  it.each([
    ["off", { on: false }],
    ["no_signals", { signalCount: 0, candidates: [] }],
    ["paused", { paused: true }],
    ["no_posts_left", { postsLeft: 0 }],
    ["duplicate", { recentTrendKeys: ["instagram:reel"] }],
  ] as const)("skips: %s", (skip, patch) => {
    const d = trendCheckDecision({ ...base, ...patch });
    expect(d.go).toBe(false);
    if (!d.go) {
      expect(d.skip).toBe(skip);
      expect(d.why).toBe(TREND_CHECK_WHY[skip]);
    }
  });
  it("stale and weak trends make no post; a strong trend on a platform that isn't connected says so", () => {
    const old = new Date(NOW - 6 * day).toISOString();
    const stale = trendCandidates(signalGroups(rows("instagram", "hashtag", "a", ["reel", "reel", "reel"], old)), ctx());
    expect(trendCheckDecision({ ...base, candidates: stale })).toMatchObject({ go: false, skip: "stale" });
    const medium = trendCandidates(signalGroups(rows("instagram", "hashtag", "a", ["reel", "reel", "reel", "image"])), ctx());
    expect(trendCheckDecision({ ...base, candidates: medium })).toMatchObject({ go: false, skip: "weak" });
    const fb = trendCandidates(signalGroups([...rows("facebook", "competitor", "x", ["video", "video", "video"]), ...rows("facebook", "competitor", "y", ["video", "video", "video"])]), ctx({ formats: { instagram: ["reel"] } }));
    expect(trendCheckDecision({ ...base, candidates: fb })).toMatchObject({ go: false, skip: "no_platform" });
  });
  it("every reason is a plain sentence and none promises reach", () => {
    for (const t of Object.values(TREND_CHECK_WHY)) expect(t).not.toMatch(/guarantee|will reach|go viral/i);
  });
});

describe("(R3) the idea: duplicates of the week's plan, offers and fit are checked by code", () => {
  const planned = [{ title: "Linen dress styling carousel" }, { title: "Behind the scenes at the studio" }];
  it("sameIdea ignores format words and filler, in any registered language", () => {
    expect(sameIdea("Linen dress styling reel", "Linen dress styling carousel")).toBe(true);
    expect(sameIdea("Cotton tunic up close", "Linen dress styling carousel")).toBe(false);
    expect(duplicatesPlan("Linen Dress styling video", planned)).toBe(true);
    // short words don't make two ideas the same
    expect(sameIdea("How to style the Cotton Tunic", "How to style the Linen Dress")).toBe(false);
  });
  it("the AI's idea: unknown trend, off-brand, an offer nobody set, a bad title or a duplicate are refused", () => {
    const candidates = [{ key: "instagram:reel" }];
    const ok = { key: "instagram:reel", title: "Cotton tunic up close", productId: "p2", reason: "", fitsBusiness: true };
    expect(trendIdeaProblem(ok, { candidates, planned, offers: [] })).toBeNull();
    expect(trendIdeaProblem({ ...ok, key: "instagram:story" }, { candidates, planned, offers: [] })).toBe("unknown_trend");
    expect(trendIdeaProblem({ ...ok, fitsBusiness: false }, { candidates, planned, offers: [] })).toBe("off_brand");
    expect(trendIdeaProblem({ ...ok, title: "Giveaway: win a tunic" }, { candidates, planned, offers: [] })).toBe("offer_or_title");
    expect(trendIdeaProblem({ ...ok, title: "Linen dress styling" }, { candidates, planned, offers: [] })).toBe("duplicate");
  });
  it("code's own idea uses a product not in the plan yet", () => {
    const r = ruleTrendIdea({ format: "reel" }, [{ id: "p1", name: "Linen Dress" }, { id: "p2", name: "Cotton Tunic" }], planned);
    expect(r).toEqual({ title: "Cotton Tunic up close", productId: "p2" });
    expect(ruleTrendIdea({ format: "reel" }, [], planned).productId).toBeNull();
  });
});

describe("(R3) the slot: in the workspace's wall time, never too soon, never a full day or an hour taken", () => {
  it("is at least leadHours ahead, inside 08–22, on a day under the daily limit", () => {
    const s = trendSlot(undefined, "2026-12-23T12:00", [])!;
    expect(Date.parse(`${s}:00Z`) - Date.parse("2026-12-23T12:00:00Z")).toBeGreaterThanOrEqual(TREND_CHECK.leadHours * 3600_000);
    expect(Number(s.slice(11, 13))).toBeGreaterThanOrEqual(8);
    expect(Number(s.slice(11, 13))).toBeLessThanOrEqual(22);
  });
  it("skips full days and taken hours, respects a pause, and gives null when nothing fits", () => {
    const full = ["2026-12-24T10:00", "2026-12-24T18:00"];
    expect(trendSlot(undefined, "2026-12-23T12:00", full)!.slice(0, 10)).toBe("2026-12-25");
    expect(trendSlot(undefined, "2026-12-23T12:00", [], { pausedUntil: "2026-12-26T00:00" })!.slice(0, 10)).toBe("2026-12-26");
    const all = Array.from({ length: 8 }, (_, i) => [`2026-12-${23 + i}T09:00`, `2026-12-${23 + i}T19:00`]).flat();
    expect(trendSlot(undefined, "2026-12-23T12:00", all)).toBeNull();
  });
});

describe("(R3) what a trend post carries and says", () => {
  const [c] = trendCandidates(signalGroups([...rows("instagram", "hashtag", "linen", ["reel", "reel", "reel", "image"]), ...rows("instagram", "explore", "explore", ["reel", "reel", "reel", "image"])]), ctx({ insights: [{ id: "i1", key: "audience:format:instagram:reel", title: "Reels bring 58 % of your reach" }] })) as TrendCandidate[];
  it("evidence lines say where it was seen (from your browser, web research), the why never promises reach", () => {
    const ev = trendEvidence(c, (p) => p);
    expect(ev[0]).toMatch(/^From your browser: 6 of 8 top posts/);
    expect(ev[1]).toBe("From your browser: Reels bring 58 % of your reach");
    const why = trendWhy(c, (d) => d, "It shows the fabric.");
    expect(why).toContain("Worth trying; reach isn't promised.");
    expect(why.length).toBeLessThanOrEqual(400);
    const plan = trendPlanOf(c, "2026-12-22", (p) => p);
    expect(plan).toMatchObject({ key: "instagram:reel", platform: "instagram", format: "reel", strength: "strong", window: "2026-12-22" });
    expect(trendPostLine(plan)).toContain("You approve it first");
  });
  it("the view hides a running check and the next time when off", () => {
    expect(trendCheckViewOf({ on: false, last: null, next: "2026-12-25T10:00" }).next).toBeNull();
    expect(trendCheckViewOf({ on: true, last: { at: "2026-12-22T10:00", outcome: "running", text: "", postId: null, trend: null }, next: null }).last).toBeNull();
    expect(trendCheckViewOf({ on: true, last: { at: "2026-12-22T10:00", outcome: "suggested", text: "t", postId: "p", trend: { title: "Reels lead" } }, next: null }).last?.trend).toBe("Reels lead");
  });
});

describe("(R3) Autopilot never approves the trend check's extra post", () => {
  it("refuses it on a platform on Autopilot with a perfect score", () => {
    const post = { format: "image" as const, score: 99, title: "Cotton tunic up close", captions: { en: "Hello" }, step: null, review: { needsPerson: false, reasons: [], by: "ai" as const }, ai: null };
    const rules = { formats: { image: true, carousel: true, reel: true, story: true, video: true, text: true }, minScore: 80, alwaysAsk: [] } as unknown as Parameters<typeof autopilotDecision>[3];
    expect(autopilotDecision(post, { id: "instagram", name: "Instagram" }, "autopilot", rules).auto).toBe(true);
    expect(autopilotDecision({ ...post, trend: true }, { id: "instagram", name: "Instagram" }, "autopilot", rules)).toEqual({ auto: false, reason: TREND_APPROVAL_REASON });
  });
});

describe("(R3) the trend analyst's labels and origins (research)", () => {
  const signals = signalGroups(rows("instagram", "hashtag", "linen", ["reel", "reel", "reel", "image"]));
  const ctxR: EvidenceContext = {
    insights: [{ id: "own", label: "verified", title: "Reels get 2× the reach of photos" }, { id: "br", label: "verified", title: "Your followers are online most around 7–9 PM", browser: true }],
    results: [{ url: "https://example.com/a", title: "A", date: null, text: "Reels grew 40% this year." }],
    holidays: [],
    pages: [{ url: "https://example.com/a", text: "Reels grew 40% this year.", published: null }],
    signals,
  };
  const web = { kind: "web" as const, url: "https://example.com/a", quote: "Reels grew 40% this year." };
  it("a verified web quote alone stays verified; with a platform signal or a browser insight it is ESTIMATED at most", () => {
    expect(labelFor([web], ctxR, { claim: "Reels grew 40% this year" })).toBe("verified");
    expect(labelFor([web, { kind: "platform", signalId: signals[0].id }], ctxR, { claim: "Reels grew 40% this year" })).toBe("estimated");
    expect(labelFor([{ kind: "own", insightId: "own" }], ctxR)).toBe("verified");
    expect(labelFor([{ kind: "own", insightId: "br" }], ctxR)).toBe("estimated");
    expect(labelFor([web, { kind: "own", insightId: "br" }], ctxR, { claim: "Reels grew 40% this year" })).toBe("estimated");
  });
  it("sources say where each piece came from; origins list browser, web, own and calendar once each", () => {
    const sources = sourcesFor([web, { kind: "platform", signalId: signals[0].id }, { kind: "own", insightId: "br" }, { kind: "own", insightId: "own" }], ctxR);
    expect(sources.map((s) => s.title)).toEqual(["A", "From your browser: #linen on Instagram", "From your browser: Your followers are online most around 7–9 PM", "Your results: Reels get 2× the reach of photos"]);
    expect(originsOf(sources, "estimated")).toEqual(["web", "browser", "own"]);
    expect(originsOf(sources, "ai")).toEqual([]);
    expect(basisFor([{ kind: "own", insightId: "br" }], ctxR, "estimated")).toContain("From your browser");
    expect(basisFor([web, { kind: "platform", signalId: signals[0].id }], ctxR, "estimated", "Reels grew 40% this year")).toMatch(/Read in your own browser: .* Also on the web: Quoted from example\.com/);
  });
  it("without signals or browser insights nothing changes (the A4 labels)", () => {
    const plain: EvidenceContext = { ...ctxR, insights: [ctxR.insights[0]], signals: [] };
    expect(labelFor([web], plain, { claim: "Reels grew 40% this year" })).toBe("verified");
    expect(labelFor([web, { kind: "own", insightId: "own" }], plain, { claim: "Reels grew 40% this year" })).toBe("verified");
  });
});
