/* A5: the rules the strategy agent's plans go through (code decides) and the A4 browser re-test fixes. */
import { describe, expect, it } from "vitest";
import { proposeSequence } from "../campaign-plan";
import { audienceWord, explicitOffer } from "../facts";
import { fillSlotIdeas, planWeek } from "../posts";
import { campaignOffer, campaignOffers, offerForIdea, offSeasonProduct, offSeasonTag, offSeasonWords, webBasis, webCheck, type EvidenceContext } from "../research";
import { alignCampaignDates, PLAN_MAX_PER_DAY, planFallbackText, planNote, stepFitsDate } from "../strategy";

describe("campaign dates line up with the campaign (A5 fix: a launch on Dec 20 for a sale from Dec 18)", () => {
  const steps = ["Teaser", "Launch", "Showcase", "Reminder", "Last chance"] as const;
  it("teaser the day before, launch on the start, last chance on the end, the rest between", () => {
    const d = alignCampaignDates(steps, "2026-12-18", "2026-12-24");
    expect(d).toEqual(["2026-12-17", "2026-12-18", expect.any(String), expect.any(String), "2026-12-24"]);
    expect(d[2]! > "2026-12-18" && d[2]! < "2026-12-24").toBe(true);
    expect(d[3]! >= d[2]! && d[3]! < "2026-12-24").toBe(true);
    steps.forEach((s, i) => expect(stepFitsDate(s, d[i]!, "2026-12-18", "2026-12-24")).toBe(true));
  });
  it("a teaser whose day has passed is left out; a short campaign keeps its middle steps inside it", () => {
    expect(alignCampaignDates(steps, "2026-12-18", "2026-12-24", "2026-12-18")[0]).toBeNull();
    const short = alignCampaignDates(steps, "2026-12-18", "2026-12-19");
    expect(short.slice(2, 4).every((x) => x! >= "2026-12-18" && x! <= "2026-12-19")).toBe(true);
  });
  it("stepFitsDate refuses a launch off the start date, a last chance off the end, and a teaser after the start", () => {
    expect(stepFitsDate("Launch", "2026-12-20", "2026-12-18", "2026-12-24")).toBe(false);
    expect(stepFitsDate("Last chance", "2026-12-23", "2026-12-18", "2026-12-24")).toBe(false);
    expect(stepFitsDate("Teaser", "2026-12-18", "2026-12-18", "2026-12-24")).toBe(false);
    expect(stepFitsDate("Showcase", "2026-12-25", "2026-12-18", "2026-12-24")).toBe(false);
  });
  it("the rule planner's proposal uses the aligned dates and says why", () => {
    const plan = proposeSequence({ type: "Sale", name: "Winter sale", start: "2026-12-18", end: "2026-12-24", products: [{ id: "p1", name: "Wool coat" }], today: "2026-12-10" }, undefined);
    const launch = plan.find((p) => p.step === "Launch");
    expect(launch?.date).toBe("2026-12-18");
    expect(plan.find((p) => p.step === "Last chance")?.date).toBe("2026-12-24");
    expect(plan.every((p) => p.why && p.by === "rules")).toBe(true);
    plan.forEach((p) => expect(stepFitsDate(p.step, p.date, "2026-12-18", "2026-12-24")).toBe(true));
  });
  it("filling slots skips a launch that has already passed instead of moving it", () => {
    const ideas = fillSlotIdeas({ id: "c1", name: "Winter sale", start: "2026-12-10", end: "2026-12-24", sequence: ["Launch", "Showcase", "Last chance"], platforms: ["instagram"], productIds: [] }, [], [], "2026-12-16", undefined, null);
    expect(ideas.some((x) => x.step === "Launch")).toBe(false);
    expect(ideas.find((x) => x.step === "Last chance")?.at.slice(0, 10)).toBe("2026-12-24");
    expect(ideas.every((x) => x.plan?.why)).toBe(true);
  });
});

describe("the week planner's limits and reasons", () => {
  it("at most PLAN_MAX_PER_DAY a day, after now, each with a why", () => {
    const made = planWeek({ date: "2026-12-21", weekStart: "monday", now: "2026-12-16T09:00", posts: [], products: [{ id: "p1", name: "Wool coat", stock: 3 }] });
    const per = new Map<string, number>();
    for (const x of made) per.set(x.at.slice(0, 10), (per.get(x.at.slice(0, 10)) ?? 0) + 1);
    expect(Math.max(...per.values())).toBeLessThanOrEqual(PLAN_MAX_PER_DAY);
    expect(made.every((x) => x.plan?.why && x.plan.by === "rules")).toBe(true);
  });
  it("says why the simple plan stood in", () => {
    expect(planFallbackText("off")).toMatch(/^Simple plan:/);
    expect(planFallbackText("cap")).not.toBe(planFallbackText("failed"));
  });
  it("(I1 fix round 1) the plan's note: 'Simple plan' only when the AI planned none; a count when the rules filled some", () => {
    const ai = { by: "ai" as const, fallback: null };
    const filled = { by: "rules" as const, fallback: "failed" as const };
    // the live campaign: Sonnet planned 5 of 6 steps, the Reminder was filled by rules
    expect(planNote([ai, ai, ai, ai, ai, filled])).toBe("The AI planned 5 of 6 posts; 1 follows your usual mix.");
    expect(planNote([ai, filled, filled])).toBe("The AI planned 1 of 3 posts; 2 follow your usual mix.");
    expect(planNote([ai, ai])).toBeNull();
    expect(planNote([filled, filled])).toBe(planFallbackText("failed"));
    expect(planNote([{ by: "rules", fallback: "off" }])).toMatch(/^Simple plan: the AI is off/);
    expect(planNote([{ by: "rules", fallback: "cap" }, { by: "rules", fallback: null }])).toBe(planFallbackText("cap"));
    // the demo's rule planner doesn't stand in for anything: no note; an empty plan: none
    expect(planNote([{ by: "rules", fallback: null }])).toBeNull();
    expect(planNote([{ fallback: "failed" }])).toBe(planFallbackText("failed"));
    expect(planNote([])).toBeNull();
  });
});

describe("offers: only explicit ones count, all of them, in a fixed order (A5 fix)", () => {
  it("explicitOffer needs a value: a percent, a value offer, or an amount with an offer word", () => {
    expect(explicitOffer("20% off winter coats")).toBe(true);
    expect(explicitOffer("Free shipping all week")).toBe(true);
    expect(explicitOffer("$10 off with this deal")).toBe(true);
    expect(explicitOffer("Holiday Sale")).toBe(false);
    expect(explicitOffer("Sell more of these")).toBe(false);
    expect(explicitOffer("Big deals")).toBe(false);
  });
  it("campaignOffers keeps explicit ones only, sorted by start, name, id; campaignOffer is the first", () => {
    const list = [
      { id: "c3", name: "Holiday Sale", goal: "Sell more of these", start: "2026-12-01" },
      { id: "c2", name: "Coats", goal: "20% off coats", start: "2026-12-10" },
      { id: "c1", name: "Boots", goal: "15% off boots", start: "2026-12-10" },
      { id: "c4", name: "Ship", goal: "Free shipping", start: "2026-12-05" },
    ];
    const offers = campaignOffers(list);
    expect(offers.map((o) => o.campaignId)).toEqual(["c4", "c1", "c2"]);
    expect(campaignOffers([...list].reverse())).toEqual(offers);
    expect(campaignOffer(list)?.campaignId).toBe("c4");
  });
  it("offerForIdea picks the offer an idea uses, among several", () => {
    const offers = campaignOffers([
      { id: "a", name: "Coats", goal: "20% off coats", start: "2026-12-01" },
      { id: "b", name: "Boots", goal: "15% off boots", start: "2026-12-02" },
    ]);
    expect(offerForIdea("15% off boots this week", offers)?.campaignId).toBe("b");
    expect(offerForIdea("20% off coats", offers)?.campaignId).toBe("a");
    expect(offerForIdea("50% off everything", offers)).toBeNull();
  });
});

describe("season-aware products and hashtags (A5 fix)", () => {
  it("a summer product is out of season in a northern December, in season in a southern one", () => {
    expect(offSeasonProduct({ name: "Summer Linen Dress" }, "2026-12-16", "north")).toBe(true);
    expect(offSeasonProduct({ name: "Summer Linen Dress" }, "2026-12-16", "south")).toBe(false);
    expect(offSeasonProduct({ name: "Wool coat", tags: ["winter"] }, "2026-12-16", "north")).toBe(false);
    expect(offSeasonProduct({ name: "Summer Linen Dress" }, "2026-12-16", null)).toBe(false);
  });
  it("a hashtag about another season, or a word only off-season products use, is out of season", () => {
    const words = offSeasonWords([{ name: "Summer Linen Dress" }, { name: "Wool Dress", tags: ["winter"] }], "2026-12-16", "north");
    expect(words.has("linen")).toBe(true);
    expect(words.has("dress")).toBe(false);
    expect(offSeasonTag("#SummerCollection", "2026-12-16", "north", words)).toBe(true);
    expect(offSeasonTag("#LinenLove", "2026-12-16", "north", words)).toBe(true);
    expect(offSeasonTag("#DressUp", "2026-12-16", "north", words)).toBe(false);
    const south = offSeasonWords([{ name: "Summer Linen Dress" }, { name: "Wool Dress", tags: ["winter"] }], "2026-12-16", "south");
    expect(offSeasonTag("#SummerCollection", "2026-12-16", "south", south)).toBe(false);
    expect(offSeasonTag("#WoolWeather", "2026-12-16", "south", south)).toBe(true);
  });
});

describe("research wording and audience claims (A5 fixes)", () => {
  it("the quote has figures but the finding states none: worded as such (the Adobe case)", () => {
    const url = "https://blog.adobe.com/holiday-forecast";
    const quote = "Online spending will reach $253 billion this season.";
    const ctx: EvidenceContext = { insights: [], holidays: [], results: [{ url, title: "Adobe forecast", date: null, text: quote }], pages: [{ url, text: `Forecast. ${quote}`, published: null }] };
    const c = webCheck({ kind: "web", url, quote }, ctx, "Holiday shopping online keeps growing");
    expect(c?.why).toBe("no_figure");
    expect(webBasis("blog.adobe.com", c!)).toMatch(/finding itself states no figure/);
    expect(webBasis("blog.adobe.com", c!)).not.toMatch(/they give no figure/);
  });
  it("audienceWord finds words for customers in the registry's languages", () => {
    expect(audienceWord("Your customers love behind-the-scenes posts")).toBe("customers");
    expect(audienceWord("Los clientes prefieren vídeos")).toBeTruthy();
    expect(audienceWord("Velvet is back this season")).toBeNull();
  });
});
