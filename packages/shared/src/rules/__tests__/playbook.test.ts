/* (R4) The reach playbook: hooks and hashtag mixes checked by code, formats by evidence (own videos first), labels,
   no promises, the rhythm warning, and defaults without signals. */
import { describe, expect, it } from "vitest";
import {
  applyPlaybook,
  checkMix,
  choiceLabel,
  cleanChoice,
  clickbaitIn,
  evidenceFormat,
  firstLine,
  hookCharsOf,
  hookProblem,
  localTags,
  localWords,
  mixHashtags,
  playbookSummary,
  promiseIn,
  rhythmCheck,
  rhythmText,
  tagSize,
  tagStats,
  withChoice,
  type PlaybookCtx,
  type PlaybookSpec,
} from "../playbook";
import type { Format, PlatformId } from "../../platforms/types";

const fmt = { hour: (h: number) => `${h}:00` };

describe("hooks", () => {
  it("the fold comes from the manifest", () => {
    expect(hookCharsOf("instagram")).toBe(125);
    expect(hookCharsOf("facebook")).toBe(125);
    expect(hookCharsOf("nope")).toBe(90);
  });
  it("the first line leaves hashtags and empty lines out", () => {
    expect(firstLine("\n#tag\nSoft linen for hot days. #linen\nMore")).toBe("Soft linen for hot days.");
  });
  it("a short concrete first line passes", () => {
    expect(hookProblem("Hand-thrown mugs, glazed in small batches.\nMore text", { lang: "en", max: 125 })).toBeNull();
  });
  it("clickbait, promises, shouting, length and empty are caught", () => {
    expect(hookProblem("You won't believe this mug", { lang: "en", max: 125 })?.code).toBe("clickbait");
    expect(hookProblem("This post will go viral", { lang: "en", max: 125 })?.code).toBe("promise");
    expect(hookProblem("Guaranteed results for your skin", { lang: "en", max: 125 })?.code).toBe("promise");
    expect(hookProblem("HUGE NEWS TODAY friends", { lang: "en", max: 125 })?.code).toBe("shouting");
    expect(hookProblem("New mugs!!", { lang: "en", max: 125 })?.code).toBe("shouting");
    expect(hookProblem("x".repeat(130), { lang: "en", max: 125 })?.code).toBe("long");
    expect(hookProblem("#onlytags", { lang: "en", max: 125 })?.code).toBe("empty");
  });
  it("Spanish words come from the registry too; a language without words checks length only", () => {
    expect(clickbaitIn("No vas a creer esto", "es")).toBeTruthy();
    expect(promiseIn("Resultados garantizados", "es")).toBeTruthy();
    expect(hookProblem("You won't believe", { lang: "bn", max: 125 })).toBeNull();
  });
});

describe("labels and promises", () => {
  it("browser evidence caps at estimated, own verified stays verified, nothing is a default", () => {
    expect(choiceLabel([])).toBe("default");
    expect(choiceLabel([{ label: "verified" }])).toBe("verified");
    expect(choiceLabel([{ label: "verified" }, { label: "estimated", browser: true }])).toBe("estimated");
    expect(choiceLabel([{ label: "ai" }])).toBe("default");
  });
  it("a reason never keeps a promise", () => {
    const c = cleanChoice({ kind: "format", what: "reel", why: "Reels work here. This will go viral for sure.", label: "default" });
    expect(c.why).toBe("Reels work here.");
    expect(cleanChoice({ kind: "format", what: "reel", why: "Guaranteed more reach.", label: "default" }).why).toMatch(/sensible starting point/);
  });
});

describe("hashtag mix", () => {
  const rows = [
    { hashtags: ["ceramics", "handmademugs"] },
    { hashtags: ["ceramics", "pottery"] },
    { hashtags: ["ceramics", "pottery", "love"] },
  ];
  const groups = [{ kind: "hashtag" as const, target: "pottery", medianLikes: 900 }, { kind: "competitor" as const, target: "rival", medianLikes: 50 }];
  const stats = tagStats(rows, groups);
  const region = { city: "Porto", country: "Portugal" };
  const lw = localWords(region);

  it("counts tags seen on top posts and their own hashtag page", () => {
    expect(stats.get("ceramics")).toEqual({ posts: 3, pageLikes: null });
    expect(stats.get("pottery")).toEqual({ posts: 2, pageLikes: 900 });
    expect(stats.get("handmademugs")?.posts).toBe(1);
  });
  it("sizes: broad from the registry, local from the region, medium/niche from the signals", () => {
    const o = { lang: "en", local: lw, stats, picks: [] };
    expect(tagSize("#love", o)).toBe("broad");
    expect(tagSize("#portoceramics", o)).toBe("local");
    expect(tagSize("#ceramics", o)).toBe("medium");
    expect(tagSize("#pottery", o)).toBe("medium");
    expect(tagSize("#handmademugs", o)).toBe("niche");
  });
  it("without signals: the owner's picks and long tags are niche, short ones medium", () => {
    const o = { lang: "en", local: lw, stats: new Map(), picks: ["glaze"] };
    expect(tagSize("glaze", o)).toBe("niche");
    expect(tagSize("SlowCoffeeMornings", o)).toBe("niche");
    expect(tagSize("mugs", o)).toBe("medium");
  });
  it("local tags come from the workspace's city (no hard-coded place)", () => {
    expect(localTags(region, "Ceramics studio")).toEqual(["porto", "portoceramics"]);
    expect(localTags({ city: "", country: "Kenya" })).toEqual([]);
    expect(localWords({ city: "São Paulo", country: "Brazil" })).toEqual(["saopaulo", "brazil"]);
  });
  it("brand first, then local + niche + medium; never a broad tag; within the advised count", () => {
    const mix = mixHashtags({ brand: ["#MugHouse"], candidates: ["#love", "#ceramics", "#handmademugs", "#pottery", "#instagood"], picks: [], local: localTags(region, "ceramics"), localWords: lw, stats, max: 5, lang: "en", signals: true });
    expect(mix.tags[0]).toBe("#MugHouse");
    expect(mix.tags).toHaveLength(5);
    expect(mix.tags).not.toContain("#love");
    expect(mix.tags).not.toContain("#instagood");
    expect(mix.tags).toContain("#porto");
    expect(mix.tags).toContain("#handmademugs");
    expect(mix.tags).toContain("#ceramics");
    expect(mix.problems).toEqual([]);
    expect(mix.choice.label).toBe("estimated");
    expect(mix.choice.why).toMatch(/your browser saw/);
  });
  it("Facebook's 3 slots: one brand tag, then local, niche", () => {
    const mix = mixHashtags({ brand: ["#MugHouse", "#MugHouseStudio"], candidates: ["#ceramics", "#handmademugs"], picks: [], local: ["porto"], localWords: lw, stats, max: 3, lang: "en", signals: true });
    expect(mix.tags).toEqual(["#MugHouse", "#porto", "#handmademugs"]);
  });
  it("without signals the mix is a labelled default", () => {
    const mix = mixHashtags({ brand: [], candidates: ["#mugs", "#SlowCoffeeMornings"], picks: [], local: [], localWords: [], stats: new Map(), max: 5, lang: "en", signals: false });
    expect(mix.choice.label).toBe("default");
    expect(mix.choice.why).toMatch(/default/);
    expect(mix.tags).toEqual(["#SlowCoffeeMornings", "#mugs"]);
  });
  it("checkMix names what is missing", () => {
    expect(checkMix(["#a", "#b"], { "#a": "medium", "#b": "broad" }, { localAvailable: true, max: 1 })).toEqual(["no_niche", "no_local", "broad", "too_many"]);
    expect(checkMix([], {}, { localAvailable: false })).toEqual([]);
  });
});

describe("format by evidence", () => {
  const ins = (key: string, label: "verified" | "estimated" = "verified") => ({ key, label, title: "Carousels get 1.8× the reach of your other posts", evidence: "6 carousels in 4 weeks" });
  it("own results first, then the audience, then the niche's signals", () => {
    expect(evidenceFormat(["instagram"], { insights: [ins("format:carousel")], signals: [], ownVideos: 0 })).toMatchObject({ format: "carousel", label: "verified" });
    expect(evidenceFormat(["instagram"], { insights: [ins("audience:format:instagram:reel", "estimated")], signals: [], ownVideos: 0 })).toMatchObject({ format: "reel", label: "estimated" });
    expect(evidenceFormat(["facebook"], { insights: [ins("audience:format:instagram:reel", "estimated")], signals: [], ownVideos: 0 })).toBeNull();
    const sig = { platform: "instagram", title: "#pottery on Instagram", posts: 5, formats: [{ format: "reel", count: 4 }, { format: "image", count: 1 }], readAt: "" };
    const e = evidenceFormat(["instagram"], { insights: [], signals: [sig], ownVideos: 0 });
    expect(e).toMatchObject({ format: "reel", label: "estimated" });
    expect(e?.why).toMatch(/4 of the 5 top posts/);
    expect(evidenceFormat(["instagram"], { insights: [], signals: [{ ...sig, formats: [{ format: "reel", count: 2 }, { format: "image", count: 3 }] }], ownVideos: 0 })).toMatchObject({ format: "image" });
    expect(evidenceFormat(["instagram"], { insights: [], signals: [{ ...sig, formats: [{ format: "reel", count: 1 }, { format: "image", count: 2 }, { format: "carousel", count: 2 }] }], ownVideos: 0 })).toBeNull();
  });
});

const spec = (n: number, format: Format, extra: Partial<PlaybookSpec> = {}): PlaybookSpec => ({ title: `Post ${n}`, at: `2027-01-0${n}T18:00`, format, productId: "p1", plan: { why: "Because." }, ...extra });
const ctx = (o: Partial<PlaybookCtx> = {}): PlaybookCtx => ({
  insights: [],
  signals: [],
  ownVideos: 0,
  platforms: ["instagram", "facebook"] as PlatformId[],
  accepts: () => true,
  photos: { p1: 4 },
  audienceHours: {},
  fmt,
  lang: "en",
  ...o,
});

describe("applyPlaybook (golden cases)", () => {
  it("no signals: a carousel for saves where a product has 3+ photos, hooks everywhere, defaults only", () => {
    const { posts, reelFromVideo } = applyPlaybook([spec(1, "image"), spec(2, "image"), spec(3, "text")], ctx());
    expect(posts.map((p) => p.format)).toEqual(["carousel", "image", "text"]);
    expect(reelFromVideo).toEqual([]);
    for (const p of posts) {
      const cs = p.plan!.playbook!.choices;
      expect(cs.find((c) => c.kind === "hook")).toBeTruthy();
      expect(cs.every((c) => c.label === "default")).toBe(true);
      expect(cs.every((c) => !promiseIn(c.why, "en"))).toBe(true);
    }
    expect(posts[0].plan!.playbook!.choices[0]).toMatchObject({ kind: "carousel", label: "default" });
    expect(posts[0].plan!.why).toBe("Because.");
  });
  it("own videos: up to two Reels from them, first; reasons carry the evidence label", () => {
    const sig = { platform: "instagram", title: "#pottery on Instagram", posts: 5, formats: [{ format: "reel", count: 4 }], readAt: "" };
    const { posts, reelFromVideo } = applyPlaybook([spec(1, "image"), spec(2, "image"), spec(3, "image")], ctx({ ownVideos: 3, signals: [sig] }));
    expect(posts.map((p) => p.format)).toEqual(["reel", "reel", "carousel"]);
    expect(reelFromVideo).toEqual([0, 1]);
    expect(posts[0].plan!.playbook!.choices[0]).toMatchObject({ kind: "format", what: "reel", label: "estimated" });
    expect(posts[0].plan!.playbook!.choices[0].why).toMatch(/your own video \(you have 3/);
  });
  it("own videos but the evidence points to carousels: no Reel; the verified format wins", () => {
    const { posts } = applyPlaybook([spec(1, "image"), spec(2, "image")], ctx({ ownVideos: 2, insights: [{ key: "format:carousel", label: "verified", title: "Carousels get 1.8× the reach of your other posts", evidence: "6 carousels in 4 weeks" }] }));
    expect(posts.map((p) => p.format)).toEqual(["carousel", "carousel"]);
    expect(posts[0].plan!.playbook!.choices[0]).toMatchObject({ kind: "format", label: "verified" });
  });
  it("never a Reel without own videos (TrendBerry never films); a platform that can't take the format keeps it", () => {
    const sig = { platform: "instagram", title: "Instagram Explore", posts: 6, formats: [{ format: "reel", count: 6 }], readAt: "" };
    const { posts } = applyPlaybook([spec(1, "image")], ctx({ signals: [sig], accepts: (_p, f) => f !== "carousel" }));
    expect(posts[0].format).toBe("image");
  });
  it("campaign, experiment and trend posts keep their format", () => {
    const { posts } = applyPlaybook([spec(1, "image", { campaignId: "c1" }), spec(2, "image", { plan: { why: "x", experiment: { kind: "format" } } }), spec(3, "image", { plan: { why: "x", trend: { id: "t" } } })], ctx({ ownVideos: 5 }));
    expect(posts.map((p) => p.format)).toEqual(["image", "image", "image"]);
    expect((posts[1].plan as { experiment?: unknown }).experiment).toEqual({ kind: "format" });
  });
  it("the audience's online hours explain the time (estimated)", () => {
    const { posts } = applyPlaybook([spec(1, "text")], ctx({ audienceHours: { instagram: { title: "Your Instagram followers are online most 18:00–21:00", evidence: "From your browser, 2 Jan" } } }));
    expect(posts[0].plan!.playbook!.choices.find((c) => c.kind === "time")).toMatchObject({ label: "estimated", what: "18:00" });
  });
  it("withChoice replaces a kind; the summary names the choices", () => {
    const p = withChoice(withChoice(null, { kind: "hashtags", what: "#a", why: "x", label: "default" }), { kind: "hashtags", what: "#b", why: "y", label: "estimated" });
    expect(p.choices).toHaveLength(1);
    expect(playbookSummary({ choices: [{ kind: "format", what: "reel", why: "", label: "default" }, ...p.choices] })).toBe("Reach playbook: a Reel from your own video · a niche + medium + local hashtag mix");
    expect(playbookSummary(null)).toBeNull();
    expect(playbookSummary({ choices: [{ kind: "time", what: "19:00", why: "", label: "default" }] })).toBe("Reach playbook: a common good time");
    expect(playbookSummary({ choices: [{ kind: "time", what: "19:00", why: "", label: "estimated" }] })).toBe("Reach playbook: your audience's hours");
  });
});

describe("rhythm", () => {
  const now = Date.parse("2027-02-01T12:00:00Z");
  const day = 864e5;
  const at = (daysAgo: number) => now - daysAgo * day;
  it("a drop: usual 3 a week, 1 last week, nothing lined up", () => {
    const published = [at(2), ...[8, 10, 12, 15, 17, 19, 22, 24, 26, 29, 31, 33].map(at)];
    const r = rhythmCheck({ now, published, upcoming: 0 });
    expect(r).toEqual({ drop: true, last7: 1, usual: 3, upcoming: 0 });
    expect(rhythmText(r)).toMatch(/1 post went out in the last 7 days.*about 3 a week.*Nothing is lined up/);
    expect(rhythmText(r)).not.toMatch(/guarantee/i);
  });
  it("no drop when the coming week makes up, when the usual is low, or when steady", () => {
    const published = [...[8, 10, 12, 15, 17, 19, 22, 24, 26, 29, 31, 33].map(at)];
    expect(rhythmCheck({ now, published, upcoming: 3 }).drop).toBe(false);
    expect(rhythmCheck({ now, published: [at(9), at(20), at(30)], upcoming: 0 }).drop).toBe(false);
    expect(rhythmCheck({ now, published: [at(1), at(3), at(5), ...published], upcoming: 0 }).drop).toBe(false);
  });
});
