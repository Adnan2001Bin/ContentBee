/* A9: the learning loop's rules (lessons from signals, the hours they avoid, explanations, the weekly experiment) and
   the five follow-ups (visible details, idea titles, format words in titles, one tone verdict). Pure code. */
import { describe, expect, it } from "vitest";
import {
  aiLessonProblem, avoidHours, captionLessons, editSummary, editTeaches, experimentKindFor, experimentLine, explanationProblem, hookExperiment, parseRejectReason, pickExperiment, ruleExplanation, ruleLessons, sameLesson, weekNumber, type LearnSignal,
} from "../rules/learning";
import { fitTitleToFormat, ideaTitleCheck, pushyIn, visualDetailIn } from "../rules/facts";
import { checkCaption, VISUAL_FIX } from "../rules/captions";
import { cleanIdeas } from "../rules/research";
import { qualityChecks, toneCheck } from "../rules/quality";
import { aiToneFor, reviewChecks, captionsHash, type ReviewItem } from "../rules/review";
import { ideaFields, bestFreeHour, planWeek } from "../rules/posts";
import { registry } from "../platforms/registry";
import { weeklyReport } from "../rules/analytics";
import type { WallTime } from "../types";

const NOW = "2026-04-08T10:00" as WallTime;
const fmt = { hour: (h: number) => `${String(h).padStart(2, "0")}:00` };
const reject = (id: string, reasons: string[], hour: number | null, at = "2026-04-07T09:00", note = ""): LearnSignal => ({ id, kind: "reject", postId: `p${id}`, at: at as WallTime, detail: { title: `Post ${id}`, reasons, note, hour, format: "image", pillar: "Product", platforms: ["facebook"] } });
const edit = (id: string, before: string, after: string, at = "2026-04-07T09:00"): LearnSignal => ({ id, kind: "edit", postId: `p${id}`, at: at as WallTime, detail: { title: `Post ${id}`, platform: "instagram", lang: "en", before, after } });
const LONG = "Meet the linen midi dress in sage: light, breathable and made for long spring days. Pair it with sandals for the market or a denim jacket for cool evenings! Which way would you wear it? Tell us below! 🌿✨";

describe("signals", () => {
  it("reads the reject chips and the note from the reason the app sends", () => {
    expect(parseRejectReason("Timing, Tone")).toEqual({ reasons: ["Tone", "Timing"], note: "" });
    expect(parseRejectReason("Tone, too salesy for us")).toEqual({ reasons: ["Tone"], note: "too salesy for us" });
    expect(parseRejectReason("not on brand")).toEqual({ reasons: [], note: "not on brand" });
    expect(parseRejectReason("")).toEqual({ reasons: [], note: "" });
  });
  it("an edit teaches only when it changed something real", () => {
    expect(editTeaches(LONG, LONG.replace("sage", "Sage"))).toBe(false);
    expect(editTeaches(LONG, "The linen midi dress in sage: light and made for spring.")).toBe(true);
    expect(editSummary(LONG, "The linen midi dress in sage.")).toMatch(/shortened from \d+ to \d+ characters.*emojis removed.*fewer exclamation marks/);
  });
});

describe("rule lessons", () => {
  it("two rejections at the same hour for their timing: avoid that hour (with evidence)", () => {
    const l = ruleLessons([reject("1", ["Timing"], 13), reject("2", ["Timing", "Tone"], 13), reject("3", ["Timing"], 9)], NOW, fmt);
    const timing = l.find((x) => x.key === "timing:hour:13")!;
    expect(timing.effect).toEqual({ kind: "avoid_hour", hour: 13 });
    expect(timing.text).toContain("13:00");
    expect(timing.evidence.map((e) => e.postId)).toEqual(["p1", "p2"]);
    expect(l.some((x) => x.key === "timing:hour:9")).toBe(false);
    expect(l.some((x) => x.key === "reject:tone")).toBe(false);
  });
  it("one signal teaches nothing; signals older than 60 days don't count", () => {
    expect(ruleLessons([reject("1", ["Tone"], 10)], NOW, fmt)).toEqual([]);
    expect(ruleLessons([reject("1", ["Tone"], 10, "2026-01-01T10:00"), reject("2", ["Tone"], 11, "2026-01-02T10:00")], NOW, fmt)).toEqual([]);
  });
  it("edits that cut the AI's captions down make a caption lesson", () => {
    const l = ruleLessons([edit("1", LONG, "The linen midi dress in sage."), edit("2", LONG, "Light linen for spring days.")], NOW, fmt);
    expect(l.map((x) => x.key).sort()).toEqual(["edit:emoji", "edit:exclaim", "edit:shorter"]);
    expect(l[0].evidence[0].before).toBe(LONG);
    expect(captionLessons(l.map((x) => ({ ...x, undone: x.key === "edit:emoji" })))).toHaveLength(2);
  });
  it("an AI lesson needs two real signals, a known area, no offer and no number the signals don't hold", () => {
    const ev = [edit("1", LONG, "Short."), edit("2", LONG, "Short too.")];
    expect(aiLessonProblem({ area: "caption", text: "Keep captions short and clear." }, ev)).toBeNull();
    expect(aiLessonProblem({ area: "caption", text: "Keep captions short and clear." }, ev.slice(0, 1))).toBe("evidence");
    expect(aiLessonProblem({ area: "offer", text: "Mention the 20% discount more." }, ev)).toBe("offer");
    expect(aiLessonProblem({ area: "caption", text: "Keep captions under 50 words." }, ev)).toBe("numbers");
    expect(aiLessonProblem({ area: "caption", text: "Customers love short captions on their phones." }, ev)).toBe("people");
    expect(sameLesson("Write shorter captions: the team cut them down.", "Keep captions shorter.")).toBe(true);
    expect(sameLesson("Avoid posting at 13:00.", "Use fewer emojis.")).toBe(false);
  });
});

describe("effects: an undone lesson or insight changes nothing", () => {
  const lessons = [{ undone: false, effect: { kind: "avoid_hour" as const, hour: 13 } }, { undone: true, effect: { kind: "avoid_hour" as const, hour: 9 } }];
  it("avoids the hours of active lessons and the weaker hour of an active best-time insight", () => {
    expect(avoidHours(lessons, [{ undone: false, key: "hour:20:11" }, { undone: true, key: "hour:19:8" }, { undone: false, key: "format:reel" }])).toEqual([11, 13]);
    expect(avoidHours(lessons.map((l) => ({ ...l, undone: true })), [])).toEqual([]);
  });
  it("the planner uses another free hour while one is left", () => {
    const grid = Array.from({ length: 7 }, () => Array.from({ length: 24 }, (_, h) => (h === 13 ? 100 : h === 20 ? 90 : 10)));
    expect(bestFreeHour(grid, "2026-04-13", [])).toBe(13);
    expect(bestFreeHour(grid, "2026-04-13", [], [13])).toBe(20);
    expect(bestFreeHour(grid, "2026-04-13", [8, 9, 10, 11, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22], [13])).toBe(13);
    const week = (avoid: number[]) => planWeek({ date: "2026-04-13", weekStart: "monday", now: NOW, posts: [], products: [{ id: "x", name: "Dress", stock: 3, promote: true }], grid, avoid }).map((x) => Number(x.at.slice(11, 13)));
    expect(week([])).toContain(13);
    expect(week([13])).not.toContain(13);
  });
});

describe("insight explanations", () => {
  const ins = { title: "Posts at 20:00 beat posts at 13:00", evidence: "13:00 posts get 40% less engagement (18 posts compared)", change: "Suggest 20:00 first when scheduling" };
  it("code refuses numbers the insight doesn't state, claims about people, and long text", () => {
    expect(explanationProblem("Across 18 posts, the ones at 13:00 got 40% less engagement than those at 20:00.", ins)).toBeNull();
    expect(explanationProblem("Evening posts get 3 times more engagement than lunch posts.", ins)).toMatch(/number/);
    expect(explanationProblem("Your customers love scrolling on their phones in the evening after work.", ins)).toMatch(/people/);
    expect(explanationProblem("x".repeat(400), ins)).toBe("too long");
  });
  it("code's own explanation says how sure the label is", () => {
    expect(ruleExplanation({ label: "verified", key: "hour:20:13" })).toMatch(/one hour.*5 or more posts on each side/);
    expect(ruleExplanation({ label: "estimated", key: "format:reel" })).toMatch(/hint/);
  });
  it("the weekly report says why, the lesson and the experiment", () => {
    const r = weeklyReport({ title: "Your week", week: { period: 7, kpis: [], points: [], step: "day", reach: {}, engagement: {}, markers: [], updatedAt: NOW }, failed: 0, best: null, learned: "posts at 20:00 beat posts at 13:00", why: "Evening posts did better.", lesson: "Write shorter captions.", experiments: ["🧪 Experiment: x"], upcoming: 3, fmt: { number: String, compact: String, percent: (n) => `${n}%` } });
    expect(r.lines).toEqual(expect.arrayContaining(["🔎 Why: Evening posts did better.", "📝 From your edits and rejections: Write shorter captions.", "🧪 Experiment: x"]));
  });
});

describe("the weekly experiment", () => {
  const posts = [
    { title: "Linen dress up close", at: "2026-04-13T20:00" as WallTime, format: "image" as const, plan: { why: "Product post", by: "rules" } },
    { title: "Summer sale", at: "2026-04-14T19:00" as WallTime, format: "carousel" as const, campaignId: "c1", plan: { why: "Campaign", by: "ai" } },
    { title: "Styling tips", at: "2026-04-15T20:00" as WallTime, format: "carousel" as const, plan: { why: "Tips", by: "ai" } },
  ];
  it("rotates hook, time and format by week, and labels one post", () => {
    const kinds = [0, 1, 2].map((k) => experimentKindFor(weekNumber("2026-04-13") + k));
    expect(new Set(kinds).size).toBe(3);
    for (let k = 0; k < 3; k++) {
      const r = pickExperiment(posts, { week: weekNumber("2026-04-13") + k, fmt })!;
      expect(r.post.plan!.experiment!.kind).toBe(experimentKindFor(weekNumber("2026-04-13") + k));
      expect(r.post.campaignId).toBeUndefined();
      expect(r.post.plan!.why).toBe(posts[r.index].plan.why);
    }
  });
  it("time: a free hour 3+ hours away, never an avoided one; format: image and carousel only, never a video", () => {
    const time = [0, 1, 2].map((k) => weekNumber("2026-04-13") + k).find((w) => experimentKindFor(w) === "time")!;
    const r = pickExperiment(posts, { week: time, fmt, avoid: [9, 10, 11, 12, 13, 14, 15, 16] })!;
    const h = Number(r.post.at.slice(11, 13));
    expect(Math.abs(h - 20)).toBeGreaterThanOrEqual(3);
    expect([9, 10, 11, 12, 13, 14, 15, 16]).not.toContain(h);
    expect(r.post.plan!.experiment!.what).toMatch(/instead of 20:00/);
    const format = [0, 1, 2].map((k) => weekNumber("2026-04-13") + k).find((w) => experimentKindFor(w) === "format")!;
    const f = pickExperiment(posts, { week: format, fmt, used: { carousel: 5, image: 1 } })!;
    expect(f.post.format).toBe("image");
    const reels = pickExperiment([{ title: "Reel", at: "2026-04-13T20:00" as WallTime, format: "reel" as const }], { week: format, fmt, avoid: Array.from({ length: 24 }, (_, i) => i) });
    expect(reels?.post.plan?.experiment?.kind ?? "hook").not.toBe("format");
    expect(pickExperiment([posts[1]], { week: format, fmt })).toBeNull();
  });
  it("lines for the report and the hook instruction for the writer", () => {
    expect(experimentLine({ what: "A carousel instead of an image.", title: "Tips", result: { engagementRate: 6, average: 4 } }, { percent: (n) => `${n}%` })).toMatch(/6% engagement, above your average of 4%\. One post is a hint, not proof\./);
    expect(experimentLine({ what: "x.", title: "Tips", upcoming: true }, { percent: String })).toMatch(/This week's experiment/);
    expect(hookExperiment({ kind: "hook", what: "q" })).toMatch(/question/);
    expect(hookExperiment({ kind: "time", what: "t" })).toBeNull();
  });
});

describe("(follow-up 1) no visual detail the facts don't give", () => {
  it("finds an unbacked detail, accepts one the product's words give (stems too)", () => {
    expect(visualDetailIn("Its Roman numerals catch the light.", "Gold Link Watch\nwatch\ngold")).toBe("Roman numerals");
    expect(visualDetailIn("Its Roman numerals catch the light.", "Classic watch with roman numerals")).toBeNull();
    expect(visualDetailIn("A striped knit for cool days.", "Knit with stripes")).toBeNull();
    expect(visualDetailIn("Soft and light for spring.", "Linen dress")).toBeNull();
  });
  it("the caption check drops the AI's sentence that names one", () => {
    const c = checkCaption("Meet the Gold Link Watch. Its Roman numerals catch the light. Made to last.", { price: null, region: { currency: "USD", locale: "en-US" }, banned: [], sizes: "", languages: ["en"], visual: { backing: "Gold Link Watch gold" } } as never, { max: 2200, hashtags: [] });
    expect(c.text).not.toMatch(/Roman/);
    expect(c.fixes).toContain(VISUAL_FIX);
  });
});

describe("(follow-up 2) idea titles are post ideas", () => {
  it("a time or a call to action is not an idea", () => {
    expect(ideaTitleCheck("Gift post at 20:00")).toEqual({ problem: "time", cleaned: null });
    expect(ideaTitleCheck("DM us to order")).toEqual({ problem: "cta", cleaned: null });
    expect(ideaTitleCheck("Scarf gift styling at 8pm")).toEqual({ problem: "time", cleaned: "Scarf gift styling" });
    expect(ideaTitleCheck("Linen dress up close")).toEqual({ problem: null, cleaned: "Linen dress up close" });
    expect(ideaTitleCheck("Inside our shop")).toEqual({ problem: null, cleaned: "Inside our shop" });
  });
  it("cleanIdeas gives way to a code idea about a product", () => {
    expect(cleanIdeas(["Gift post at 20:00", "DM us to order", "Linen dress up close"], 4, null, ["Tie-dye scarf up close", "Ankle boots up close"])).toEqual(["Tie-dye scarf up close", "Ankle boots up close", "Linen dress up close"]);
  });
});

describe("(follow-up 3) a title names only the format the post has", () => {
  it("renames or drops another format's word", () => {
    expect(fitTitleToFormat("Scarf gift styling reel", "carousel")).toBe("Scarf gift styling carousel");
    expect(fitTitleToFormat("Scarf gift styling reel", "image")).toBe("Scarf gift styling photo");
    expect(fitTitleToFormat("Scarf gift styling reel", "reel")).toBe("Scarf gift styling reel");
    expect(fitTitleToFormat("Behind the scenes video", "reel")).toBe("Behind the scenes video");
    expect(fitTitleToFormat("Tie-dye Scarf gift guide Reel", "carousel")).toBe("Tie-dye Scarf gift guide Carousel");
  });
  it("every idea post gets it (research add-to-plan, planners)", () => {
    const f = ideaFields({ title: "Scarf gift styling reel", at: NOW, productId: null, format: "carousel" }, ["en"], ["facebook"]);
    expect(f.title).toBe("Scarf gift styling carousel");
  });
});

describe("(follow-up 4) one tone verdict, code deciding", () => {
  const ig = registry.manifest("instagram");
  const base = { manifest: ig, captions: { en: "Meet the linen dress, light for spring days." }, hashtags: [], ratio: "4:5", photo: null, product: null, region: { country: "US", currency: "USD", locale: "en-US", timezone: "America/New_York", weekStart: "sunday", languages: ["en"] }, banned: ["cheap"], tone: "Friendly" } as unknown as Parameters<typeof qualityChecks>[0];
  const tone = (i: Parameters<typeof qualityChecks>[0]) => qualityChecks(i).filter((c) => c.label.startsWith("Tone"));
  it("code's pushy phrase is a tip whatever the AI says; the AI's tip shows on the same line; else it passes", () => {
    expect(pushyIn("Act now, don't wait!")).toBe("Act now");
    expect(pushyIn("ORDER YOURS TODAY NOW")).toBeTruthy();
    expect(pushyIn("Message us to order.", "Message us to order")).toBeNull();
    expect(tone({ ...base, captions: { en: "Act now! You need this dress." }, aiTone: { status: "pass", note: "" } })).toEqual([expect.objectContaining({ status: "warn", note: expect.stringMatching(/Sounds pushy/) })]);
    expect(tone({ ...base, aiTone: { status: "warn", note: "A bit formal for a friendly brand." } })).toEqual([expect.objectContaining({ status: "warn", note: "The AI reviewer: A bit formal for a friendly brand." })]);
    expect(tone({ ...base, aiTone: { status: "pass", note: "" } })).toEqual([expect.objectContaining({ status: "pass" })]);
    expect(toneCheck("Friendly", "Act now!!").status).toBe("warn");
  });
  it("a banned word is its own line, not a tone problem", () => {
    const checks = qualityChecks({ ...base, captions: { en: "A cheap and cheerful dress for spring days." } });
    expect(checks.find((c) => c.label.startsWith("Tone"))!.status).toBe("pass");
    expect(checks.some((c) => c.status !== "pass" && !c.label.startsWith("Tone"))).toBe(true);
  });
  it("the review list has no second tone line; the AI's verdict counts only while fresh", () => {
    const items: ReviewItem[] = [{ platform: "instagram", lang: "en", kind: "tone", status: "warn", note: "Too formal." }, { platform: "instagram", lang: "en", kind: "language", status: "pass", note: "" }];
    expect(reviewChecks(items, (id) => id).some((c) => /tone/i.test(c.label))).toBe(false);
    const versions = { instagram: { en: "Hello" } };
    const review = { items, textHash: captionsHash(versions) };
    expect(aiToneFor(review, "instagram", versions)).toEqual({ status: "warn", note: "Too formal." });
    expect(aiToneFor(review, "instagram", { instagram: { en: "Changed" } })).toBeNull();
  });
});
