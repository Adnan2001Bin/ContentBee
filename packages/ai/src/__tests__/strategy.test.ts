/* A5: the strategy agent on FakeLlm. The model's answer is only a suggestion: code checks days, hours, limits,
   platforms, formats, products, offers, seasons and every reason. */
import { describe, expect, it } from "vitest";
import { stepFitsDate } from "@contentbee/shared/rules/strategy";
import { proposeSequence } from "@contentbee/shared/rules/campaign-plan";
import type { Meter } from "../meter";
import { cleanWhy, fakeCampaignAnswer, fakeWeekAnswer, fitFormat, joinWhy, planCampaignAi, planWeekAi, toCampaignPlan, toWeekPlan, type CampaignFacts, type StrategyFacts, type WeekFacts } from "../agents/strategy";
import { toDraft } from "../agents/research";
import { firstWeekFacts } from "../plan-run";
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
    // (A5 re-test) An own result backs what it measured, not a motive ("love") it doesn't name.
    expect(cleanWhy("Your customers love reels.", BASE, { text: "Reels get twice the reach of photos", own: true })).toBeNull();
    expect(cleanWhy("Reels reached twice the people of photos.", BASE, { text: "Reels get twice the reach of photos", own: true })).toBe("Reels reached twice the people of photos.");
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

/* A5 browser re-test: what the real model wrote that code must not let through, as recorded cases. */
describe("(A5 re-test) code's checks on the browser test's sentences", () => {
  const OWN = { text: "Posts at 20:00 reach more people · 6 posts at 20:00 averaged 1,240 reach against 610 at other hours", own: true };
  it("a reason about customers' devices or habits that an own result doesn't measure is dropped", () => {
    expect(cleanWhy("Your customers shop on their phones in the evening, so a reel at 20:00 fits.", BASE, OWN)).toBeNull();
    expect(cleanWhy("The Launch goes out in the evening time shoppers use the phone most.", BASE, OWN)).toBeNull();
    expect(cleanWhy("Posts at 20:00 reach more people. Your customers shop on their phones in the evening.", BASE, OWN)).toBe("Posts at 20:00 reach more people.");
  });
  it("a reason that names another format than the post's loses that sentence", () => {
    expect(cleanWhy("A reel shows the coat moving. The coat suits cold days.", BASE, { text: "", own: false }, { format: "image" })).toBe("The coat suits cold days.");
  });
  it("a reason or title that renames a product's colour is refused (Ochre for a mustard scarf)", () => {
    const f: WeekFacts = { ...WEEK, products: [{ id: "p-scarf", name: "Knit Scarf", category: "Accessories", words: "Knit Scarf · mustard · knit" }] };
    const plan = toWeekPlan({ slots: [
      { day: "D4", platforms: [], pillar: "Product", format: "image", topic: "The Ochre Knit Scarf for cold days", product: "P1", why: "Knits sell in winter.", basis: [] },
      { day: "D5", platforms: [], pillar: "Product", format: "image", topic: "The Knit Scarf up close", product: "P1", why: "The ochre tone suits winter. Close-ups show the knit.", basis: [] },
    ] }, f);
    expect(plan.map((x) => x.title)).toEqual(["The Knit Scarf up close"]);
    expect(plan[0].plan!.why).toBe("Close-ups show the knit.");
  });
  it("(A6 browser test) a tips post links a product only when its topic is about it", () => {
    const plan = toWeekPlan({ slots: [
      { day: "D4", platforms: [], pillar: "Tips", format: "image", topic: "Hair-care tips for dry winter days", product: "P1", why: "The Wool Coat keeps you warm.", basis: [] },
      { day: "D5", platforms: [], pillar: "Tips", format: "image", topic: "Three ways to tie a scarf", product: "P2", why: "A styling idea for cold days.", basis: [] },
      { day: "D6", platforms: [], pillar: "Product", format: "image", topic: "New in this week", product: "P1", why: "Shows the newest piece.", basis: [] },
    ] }, WEEK);
    const by = (t: string) => plan.find((x) => x.title.startsWith(t))!;
    expect(by("Hair-care").productId).toBeNull();
    expect(by("Hair-care").plan!.why).not.toMatch(/Wool Coat/);
    expect(by("Three ways").productId).toBe("p-scarf");
    expect(by("New in").productId).toBe("p-coat");
  });
  it("pillars take the registry's names and case", () => {
    const plan = toWeekPlan({ slots: [{ day: "D4", platforms: [], pillar: "styling", format: "image", topic: "Layering a scarf", product: "", why: "A styling idea for cold days.", basis: [] }] }, WEEK);
    expect(plan[0].pillar).toBe("Styling");
  });
  it("posts spread over the week: no second post on a day while another day with room has none", () => {
    const f: WeekFacts = { ...WEEK, existing: [], days: WEEK.days.map((d) => (d.room > 0 ? { ...d, room: 2 } : d)) };
    // The model asked for 6 posts on three days (as in the browser test: Thu/Sat/Sun only).
    const slots = ["D4", "D4", "D6", "D6", "D7", "D7"].map((day, i) => ({ day, platforms: [], pillar: "Product", format: "image", topic: `Idea number ${["one", "two", "three", "four", "five", "six"][i]}`, product: "", why: "Keeps the week going.", basis: [] }));
    const plan = toWeekPlan({ slots }, f);
    const days = plan.map((x) => x.at.slice(0, 10));
    expect(new Set(days).size).toBe(5);
    expect(Math.max(...[...new Set(days)].map((d) => days.filter((x) => x === d).length))).toBeLessThanOrEqual(2);
  });
  it("a post about a holiday keeps its day", () => {
    const f: WeekFacts = { ...WEEK, existing: [{ date: "2026-12-20", hour: 9, title: "Sunday post", pillar: "Product", format: "image" }], holidays: [{ id: "x", name: "A Holiday", date: "2026-12-20" }] };
    const plan = toWeekPlan({ slots: [{ day: "D7", platforms: [], pillar: "Product", format: "image", topic: "A Holiday gift ideas", product: "", why: "A Holiday is on Sunday.", basis: ["H1"] }] }, f);
    expect(plan[0].at.slice(0, 10)).toBe("2026-12-20");
  });
  it("the starting-guess note joins every reason, within 300 characters", () => {
    const plan = toWeekPlan({ slots: [{ day: "D4", platforms: [], pillar: "Product", format: "image", topic: "The coat up close", product: "P1", why: "Searches for wool coats rose 40%. ".repeat(8), basis: ["F1"] }] }, { ...WEEK, timeNote: "The time is a common good time for clothing shops; we'll learn yours from your results." });
    expect(plan[0].plan!.why).toMatch(/we'll learn yours/);
    expect(plan[0].plan!.why.length).toBeLessThanOrEqual(300);
    expect(joinWhy("A.", ["B note."], 300)).toBe("A. B note.");
  });
});

describe("(A5 re-test) the campaign plan: products in season and in turn, code's notes kept", () => {
  const slots = proposeSequence({ type: "Sale", name: "Winter sale", start: "2026-12-18", end: "2026-12-24", products: [{ id: "p-coat", name: "Wool Coat" }, { id: "p-scarf", name: "Knit Scarf" }], today: "2026-12-16" });
  const f: CampaignFacts = {
    ...BASE,
    products: [{ id: "p-coat", name: "Wool Coat", category: "Outerwear" }, { id: "p-scarf", name: "Knit Scarf", category: "Accessories" }, { id: "p-dress", name: "Linen Sundress", category: "Dress", offSeason: true }],
    campaign: { id: null, name: "Winter sale", type: "Sale", goal: "", start: "2026-12-18", end: "2026-12-24", platforms: ["instagram"], offer: null, giveaway: null, notes: "" },
    slots,
    slotNotes: slots.map((_, i) => (i === 2 ? "Moved to Monday because Sunday already has 2 posts." : "")),
  };
  it("an out-of-season pick never takes the last chance; products are balanced; a moved slot's note stays", () => {
    // The model put the summer dress on two slots, the last chance among them.
    const answer = { slots: slots.map((s, i) => ({ slot: `S${i + 1}`, product: s.step === "Last chance" || i === 2 ? "P3" : "P1", format: "image", title: s.step === "Last chance" ? "Last day for the Linen Sundress" : `${s.step} for the coat`, why: "Fits this point of the campaign.", basis: [] })) };
    const plan = toCampaignPlan(answer, f);
    expect(plan.find((p) => p.step === "Last chance")!.productId).not.toBe("p-dress");
    expect(plan.find((p) => p.step === "Last chance")!.title).not.toMatch(/Sundress/);
    expect(plan.filter((p) => p.productId === "p-dress").length).toBeLessThanOrEqual(1);
    const counts = ["p-coat", "p-scarf"].map((id) => plan.filter((p) => p.productId === id).length);
    expect(Math.abs(counts[0] - counts[1])).toBeLessThanOrEqual(1);
    expect(plan[2].why).toMatch(/Moved to Monday because Sunday already has 2 posts\./);
  });
  it("(A5 re-test 2) a reason never names another product than its post's", () => {
    // Browser re-test: the showcase kept the rule planner's reason ("Shows the Cotton Printed Scarf…") on a tunic post,
    // and a swapped last chance kept the AI's "features the dress".
    const answer = { slots: slots.map((s, i) => {
      const scarfFirst = slots.findIndex((x) => x.productId === "p-scarf");
      const pick = s.step === "Showcase" ? (slots[i].productId === "p-coat" ? "P2" : "P1") : s.step === "Last chance" ? "P3" : i === scarfFirst ? "P2" : "P1";
      const why = s.step === "Showcase" ? "A 300% jump nobody measured." : s.step === "Last chance" ? "The closing post features the dress." : "Fits this point of the campaign.";
      return { slot: `S${i + 1}`, product: pick, format: "image", title: `${s.step} post`, why, basis: [] };
    }) };
    const plan = toCampaignPlan(answer, f);
    const names: Record<string, string> = { "p-coat": "Wool Coat", "p-scarf": "Knit Scarf", "p-dress": "Linen Sundress" };
    for (const p of plan) {
      for (const [id, name] of Object.entries(names)) if (id !== p.productId) expect(p.why).not.toContain(name);
      expect(p.why).not.toMatch(/the dress/);
    }
    const show = plan.filter((p) => p.step === "Showcase" && p.productId);
    for (const p of show) expect(p.why).toContain(names[p.productId!]);
  });

  it("(A6 fix) a title must fit its step: a 'Thank you' Last chance keeps the rule planner's slot", () => {
    const answer = { slots: slots.map((s, i) => ({ slot: `S${i + 1}`, product: "", format: "image", title: s.step === "Last chance" ? "Thank you for an amazing week" : s.step === "Teaser" ? "Last chance to see it" : `${s.step} post`, why: "Fits this point of the campaign.", basis: [] })) };
    const plan = toCampaignPlan(answer, f);
    const last = plan.find((p) => p.step === "Last chance")!;
    expect(last.title).not.toMatch(/thank/i);
    expect(last.by).toBe("rules");
    const teaser = plan.find((p) => p.step === "Teaser");
    if (teaser) expect(teaser.title).not.toMatch(/last chance/i);
    expect(plan.find((p) => p.step === "Launch")!.title).toBe("Launch post");
  });
  it("(A6 browser test) a Reminder titled 'Last reminder: …' keeps the rule planner's slot", () => {
    const answer = { slots: slots.map((s, i) => ({ slot: `S${i + 1}`, product: "", format: "image", title: s.step === "Reminder" ? "Last reminder: the Winter sale" : `${s.step} post`, why: "Fits this point of the campaign.", basis: [] })) };
    const plan = toCampaignPlan(answer, f);
    const reminders = plan.filter((p) => p.step === "Reminder");
    expect(reminders.length).toBeGreaterThan(0);
    for (const r of reminders) {
      expect(r.title).not.toMatch(/last reminder/i);
      expect(r.by).toBe("rules");
    }
  });
});

describe("(A5 re-test) research: a VERIFIED label covers only what the evidence measured", () => {
  const insights = [{ id: "i1", label: "verified" as const, title: "Posts at 20:00 reach more people", evidence: "6 posts at 20:00 averaged 1,240 reach against 610 at other hours." }];
  const ctx = { results: [], insights, holidays: [], f: { today: "2026-12-16", country: "United States", uiLanguage: "en", language: "en", products: [], insights, holidays: [], campaigns: [], lastMix: [] } as never };
  it("the browser test's own-result finding keeps what was measured and loses the device and shopping claim", () => {
    const d = toDraft({ top: { title: "Post in the evening", ideas: [], evidence: [{ ref: "I1", quote: "", attributedTo: "" }], label: "verified" }, findings: [{ topic: "Trends", title: "Evening posts reach more people", detail: "Posts at 20:00 reach more people. Your customers shop on their phones in the evening…", evidence: [{ ref: "I1", quote: "", attributedTo: "" }], label: "verified", fitsBusiness: true, fitsSeason: true }], competitors: [], mix: [] }, ctx);
    expect(d.findings[0].label).toBe("verified");
    expect(d.findings[0].detail).toBe("Posts at 20:00 reach more people.");
  });
  it("a title that claims a device or a habit the evidence doesn't name is dropped", () => {
    const d = toDraft({ top: { title: "Post in the evening", ideas: [], evidence: [{ ref: "I1", quote: "", attributedTo: "" }], label: "verified" }, findings: [{ topic: "Audience", title: "Your customers shop on their phones in the evening", detail: "Post at 20:00.", evidence: [{ ref: "I1", quote: "", attributedTo: "" }], label: "verified", fitsBusiness: true, fitsSeason: true }], competitors: [], mix: [] }, ctx);
    expect(d.findings).toHaveLength(0);
  });
});

describe("(A5 re-test) the first week at the end of onboarding", () => {
  it("facts come from the draft: 7 days from today, one post a day, the starting-guess times and their note, products by draft key", () => {
    const { facts, brain } = firstWeekFacts({ name: "Shop", category: "fashion", about: "", audience: "", city: "", region: { market: "global", country: "United States", timezone: "America/Chicago", currency: "USD", locale: "en-US", timeFormat: "12-hour", weekStart: "sunday" }, captionLanguages: ["en"], tone: "Friendly", products: [{ key: "k1", name: "Wool Coat", category: "Outerwear", tags: ["winter"], description: "", colorName: "Camel" }], platforms: ["facebook"], nowWall: "2026-12-16T09:00" });
    expect(facts.days.map((d) => d.date)).toEqual(["2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22"]);
    expect(facts.days.every((d) => d.room === 1)).toBe(true);
    expect(facts.products[0]).toMatchObject({ id: "k1", name: "Wool Coat" });
    expect(facts.products[0].words).toContain("Camel");
    expect(facts.timeNote).toMatch(/clothing shops/);
    expect(facts.grids.facebook).toBeTruthy();
    expect(brain).toContain("Wool Coat");
  });
});
