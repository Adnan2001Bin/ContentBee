/* A5: the strategy agent on FakeLlm. The model's answer is only a suggestion: code checks days, hours, limits,
   platforms, formats, products, offers, seasons and every reason. */
import { describe, expect, it } from "vitest";
import { stepFitsDate } from "@contentbee/shared/rules/strategy";
import { proposeSequence } from "@contentbee/shared/rules/campaign-plan";
import type { Meter } from "../meter";
import { cleanWhy, fakeCampaignAnswer, fakeWeekAnswer, fitFormat, planCampaignAi, planWeekAi, toWeekPlan, type CampaignFacts, type StrategyFacts, type WeekFacts } from "../agents/strategy";
import { FakeLlm } from "../providers/fake";
import { fakeHandlers } from "../runtime";
import { AiError, type Usage } from "../types";

function memMeter(o: { refuse?: boolean } = {}) {
  const log: { reserved: number[]; recorded: Usage[] } = { reserved: [], recorded: [] };
  const meter = {
    reserve: async (_r: unknown, _t: unknown, _p: unknown, _m: unknown, est: number) => {
      if (o.refuse) throw new AiError("cap", "This month's AI budget for this workspace is used up.", { retryable: false });
      log.reserved.push(est);
      return `r${log.reserved.length}`;
    },
    record: async (_r: unknown, _id: unknown, _m: unknown, u: Usage) => void log.recorded.push(u),
    release: async () => {},
  } as unknown as Meter;
  return { meter, log };
}
const ref = { workspaceId: "w", memberId: "m" };

const BASE: StrategyFacts = {
  today: "2026-12-16",
  nowWall: "2026-12-16T09:00",
  uiLanguage: "en",
  country: "US",
  seasons: "north",
  season: "winter",
  fmtDate: (d) => d,
  weekdays: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
  platforms: ["facebook", "instagram"],
  grids: {},
  mix: [],
  products: [
    { id: "p-coat", name: "Wool Coat", category: "Outerwear" },
    { id: "p-scarf", name: "Knit Scarf", category: "Accessories" },
  ],
  insights: [],
  findings: [{ id: "f1", label: "verified", title: "Searches for wool coats rose 40%", detail: "In the last four weeks." }],
  ideas: ["Gift wrapping reel"],
  holidays: [{ id: "christmas", name: "Christmas Day", date: "2026-12-25" }],
  farHolidays: ["Black Friday"],
  campaigns: [],
  offers: [],
};
const WEEK: WeekFacts = {
  ...BASE,
  days: [
    { date: "2026-12-14", room: 0, why: "in the past" },
    { date: "2026-12-15", room: 0, why: "in the past" },
    { date: "2026-12-16", room: 2 },
    { date: "2026-12-17", room: 2 },
    { date: "2026-12-18", room: 1 },
    { date: "2026-12-19", room: 2 },
    { date: "2026-12-20", room: 2 },
  ],
  existing: [{ date: "2026-12-18", hour: 19, title: "Already there", pillar: "Product", format: "image" }],
  maxNew: 10,
};

describe("the week plan (plan.week) on FakeLlm", () => {
  it("one metered call; code keeps only valid days, allowed platforms, no offer nobody set, no other season, and cleans each why", async () => {
    const { meter, log } = memMeter();
    const r = await planWeekAi({ provider: new FakeLlm(fakeHandlers()), meter }, ref, WEEK, "BRAIN");
    expect(log.reserved).toHaveLength(1);
    expect(log.recorded).toHaveLength(1);
    const titles = r.value.map((x) => x.title);
    expect(titles).toContain("Close-up of the fabric");
    expect(titles).toContain("Three ways to wear it");
    expect(titles).toContain("How an order is packed");
    // The offer nobody set, the summer topic, and the day that isn't there are refused.
    expect(titles.some((t) => /30% off|Summer|isn't there/.test(t))).toBe(false);
    for (const x of r.value) {
      // Days with room, after now, on platforms the business may post to, at most 2 a day.
      expect(x.at > WEEK.nowWall).toBe(true);
      expect((x.platforms ?? []).every((p) => BASE.platforms.includes(p))).toBe(true);
      expect(x.plan).toMatchObject({ by: "ai" });
      expect(x.plan!.why.length).toBeGreaterThan(5);
    }
    const perDay = new Map<string, number>();
    for (const x of [...r.value.map((v) => v.at.slice(0, 10)), "2026-12-18"]) perDay.set(x, (perDay.get(x) ?? 0) + 1);
    expect(perDay.get("2026-12-18")).toBeLessThanOrEqual(2);
    // A figure that isn't in the cited evidence leaves the why; a claim about customers without an own result too.
    const styled = r.value.find((x) => x.title === "Three ways to wear it")!;
    expect(styled.plan!.why).not.toMatch(/99%/);
    expect(styled.plan!.why).toMatch(/keeps the mix going/);
    const packed = r.value.find((x) => x.title === "How an order is packed")!;
    expect(packed.plan!.why).not.toMatch(/customers/i);
    // The product comes from the list (by ref), never invented.
    expect(r.value.find((x) => x.title === "Close-up of the fabric")!.productId).toBe("p-coat");
  });

  it("an offer the owner set may be planned, and the post joins its campaign", () => {
    const offers = [{ text: "Winter sale: 30% off everything", campaignId: "c-sale" }];
    const plan = toWeekPlan({ slots: [{ day: "D4", platforms: [], pillar: "Promotion", format: "image", topic: "Flash sale: 30% off everything", product: "", why: "The sale is on.", basis: ["C1"] }] }, { ...WEEK, offers, campaigns: [{ id: "c-sale", name: "Winter sale", start: "2026-12-16", end: "2026-12-24", offer: offers[0].text }] });
    expect(plan).toHaveLength(1);
    expect(plan[0].campaignId).toBe("c-sale");
  });

  it("stops at the week's limit and takes no day without room", () => {
    const slots = Array.from({ length: 8 }, (_, i) => ({ day: `D${(i % 7) + 1}`, platforms: [], pillar: "Tips", format: "image", topic: `Tip number ${i + 1}`, product: "", why: "A useful tip.", basis: [] }));
    const plan = toWeekPlan({ slots }, { ...WEEK, maxNew: 3 });
    expect(plan.length).toBeLessThanOrEqual(3);
    expect(plan.every((x) => !["2026-12-14", "2026-12-15"].includes(x.at.slice(0, 10)))).toBe(true);
  });

  it("a reached cap stops before any call", async () => {
    const fake = new FakeLlm(fakeHandlers());
    await expect(planWeekAi({ provider: fake, meter: memMeter({ refuse: true }).meter }, ref, WEEK, "B")).rejects.toMatchObject({ kind: "cap" });
  });
});

describe("the campaign plan (plan.campaign) on FakeLlm", () => {
  const slots = proposeSequence({ type: "Sale", name: "Winter sale", start: "2026-12-18", end: "2026-12-24", products: BASE.products, today: "2026-12-16" }, undefined);
  const facts: CampaignFacts = { ...BASE, campaign: { id: null, name: "Winter sale", type: "Sale", goal: "Sell more coats", start: "2026-12-18", end: "2026-12-24", platforms: ["instagram"], offer: null, giveaway: null, notes: "" }, slots };

  it("the AI fills the slots; code keeps the steps on their dates, refuses an offer the campaign doesn't set, and keeps formats the platforms take", async () => {
    const { meter, log } = memMeter();
    const r = await planCampaignAi({ provider: new FakeLlm(fakeHandlers()), meter }, ref, facts, "BRAIN");
    expect(log.recorded).toHaveLength(1);
    expect(r.value).toHaveLength(slots.length);
    r.value.forEach((p, i) => {
      expect(p.step).toBe(slots[i].step);
      expect(p.date).toBe(slots[i].date);
      expect(stepFitsDate(p.step, p.date, "2026-12-18", "2026-12-24")).toBe(true);
      expect(p.why).toBeTruthy();
    });
    // The fake's "Free gift with every order" slot keeps the rule planner's version.
    expect(r.value.some((p) => /Free gift/.test(p.title))).toBe(false);
    expect(r.value[1]).toMatchObject({ by: "rules" });
    expect(r.value.filter((p) => p.by === "ai").length).toBeGreaterThan(1);
    expect(r.value.find((p) => p.step === "Launch")!.date).toBe("2026-12-18");
    expect(r.value.find((p) => p.step === "Last chance")!.date).toBe("2026-12-24");
  });

  it("the fake answers are built from the input", () => {
    const req = { task: "plan.campaign" as const, model: "writer" as const, system: "", input: [{ text: "- S1: Teaser on x\n- S2: Launch on y\n- P1: Coat" }], schema: null as never, maxOutputTokens: 1 };
    expect(fakeCampaignAnswer(req).slots.map((s) => s.slot)).toEqual(["S1", "S2"]);
    expect(fakeWeekAnswer({ ...req, task: "plan.week", input: [{ text: "- D1: Mon: no room" }] }).slots).toEqual([]);
  });
});

describe("code's checks", () => {
  it("cleanWhy keeps figures only from the cited evidence and drops customer claims without an own result", () => {
    expect(cleanWhy("Searches rose 40% this month.", BASE, { text: "Searches for wool coats rose 40%", own: false })).toBe("Searches rose 40% this month.");
    expect(cleanWhy("Searches rose 70% this month.", BASE, { text: "Searches for wool coats rose 40%", own: false })).toBeNull();
    expect(cleanWhy("Your customers love reels. Reels show the coat moving.", BASE, { text: "", own: false })).toBe("Reels show the coat moving.");
    expect(cleanWhy("Your customers love reels.", BASE, { text: "", own: true })).toBe("Your customers love reels.");
    expect(cleanWhy("Great for a 20% off sale.", BASE, { text: "", own: false })).toBeNull();
    expect(cleanWhy("Summer is the time for linen.", BASE, { text: "", own: false })).toBeNull();
  });
  it("the content mix's shares may be named in a reason (the business's own plan)", () => {
    const plan = toWeekPlan({ slots: [{ day: "D4", platforms: [], pillar: "Styling", format: "image", topic: "Layering a scarf", product: "", why: "Styling makes up 30% of the content mix.", basis: [] }] }, { ...WEEK, mix: [{ pillar: "Styling", percent: 30 }] });
    expect(plan[0].plan!.why).toBe("Styling makes up 30% of the content mix.");
  });
  it("fitFormat keeps a format every chosen platform takes", () => {
    expect(fitFormat("image", ["instagram"])).toBe("image");
    expect(fitFormat("hologram", ["instagram"])).not.toBe("hologram");
  });
});
