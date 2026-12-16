/* A5 browser re-test: the planning rules behind the fixes (unsourced claims about people, the posting limits for
   campaign posts, a reason's format, product colours, pillar names, plurals, the starting-guess best times, products
   in season and in turn). */
import { describe, expect, it } from "vitest";
import { gridsWithStart, startingGrid, startingTimeNote, weekendFor } from "../../markets/best-times";
import { placeNote, placeStep, productsForSteps, proposeSequence, type BusySlot } from "../campaign-plan";
import { foreignColorWord, otherFormatIn, unbackedPeopleClaim } from "../facts";
import { fillSlotIdeas, planWeek } from "../posts";
import { normalizeMix } from "../research";
import { countText, normalizePillar, PLAN_MAX_PER_DAY, stepFitsDate } from "../strategy";

describe("claims about people say only what the evidence measured", () => {
  const own = "Posts at 20:00 reach more people · 6 posts at 20:00 averaged 1,240 reach against 610 at other hours";
  it("the browser test's own-result finding: device and shopping habits aren't in the evidence", () => {
    expect(unbackedPeopleClaim("Your customers shop on their phones in the evening.", own)).toBeTruthy();
    expect(unbackedPeopleClaim("Your customers shop on their phones in the evening…", own)).toBeTruthy();
  });
  it("the browser test's campaign reason: the evening time shoppers use the phone most", () => {
    expect(unbackedPeopleClaim("Planned for the evening time shoppers use the phone most.", own)).toBeTruthy();
  });
  it("what the evidence measured passes; a sentence about nobody passes", () => {
    expect(unbackedPeopleClaim("Posts at 20:00 reach more people.", own)).toBeNull();
    expect(unbackedPeopleClaim("The coat is warm and soft.", own)).toBeNull();
  });
  it("a motive needs evidence that names it; it works in the registry's other languages", () => {
    expect(unbackedPeopleClaim("People love seeing how orders are packed.", own)).toBe("love");
    expect(unbackedPeopleClaim("People love seeing how orders are packed.", "Followers say they love seeing how orders are packed")).toBeNull();
    expect(unbackedPeopleClaim("Los clientes compran desde el móvil por la noche.", own)).toBeTruthy();
    expect(unbackedPeopleClaim("Die Kunden kaufen abends am Handy.", own)).toBeTruthy();
  });
});

describe("a reason names only its post's format (A5 re-test: a reel in an image post's reason)", () => {
  it("another format is caught; the post's own, a comparison, and video for a reel pass", () => {
    expect(otherFormatIn("A short reel shows the fabric moving.", "image")).toBe("reel");
    expect(otherFormatIn("A carousel lets people swipe through the colours.", "image")).toBeTruthy();
    expect(otherFormatIn("A photo of the coat outdoors.", "image")).toBeNull();
    expect(otherFormatIn("Reels reached twice the people of photos.", "reel")).toBeNull();
    expect(otherFormatIn("A short video of the fabric.", "reel")).toBeNull();
    expect(otherFormatIn("Tells the story behind the coat.", "image")).toBeNull();
  });
});

describe("a product's colour comes only from the product (A5 re-test: Ochre for a mustard scarf)", () => {
  it("a colour word the product doesn't use is caught", () => {
    expect(foreignColorWord("The Ochre Knit Scarf for cold days", "Knit Scarf · mustard · knit · winter")).toBe("Ochre");
    expect(foreignColorWord("The mustard Knit Scarf for cold days", "Knit Scarf · mustard · knit · winter")).toBeNull();
    expect(foreignColorWord("Three ways to wear the Knit Scarf", "Knit Scarf · mustard")).toBeNull();
  });
});

describe("pillars and plurals", () => {
  it("pillars take the registry's names and case; the research mix too", () => {
    expect(normalizePillar("styling")).toBe("Styling");
    expect(normalizePillar("behind the scenes")).toBe("Behind the scenes");
    expect(normalizePillar("seasonal edit")).toBe("Seasonal edit");
    expect(normalizePillar("")).toBe("Product");
    expect(normalizeMix([{ pillar: "styling", percent: 50 }, { pillar: "Styling", percent: 10 }, { pillar: "product", percent: 40 }]).map((m) => m.pillar)).toEqual(["Styling", "Product"]);
  });
  it("counts read right in the singular and plural (Intl.PluralRules)", () => {
    expect(countText(1, { one: "post", other: "posts" })).toBe("1 post");
    expect(countText(3, { one: "post", other: "posts" })).toBe("3 posts");
    expect(countText(0, { one: "post", other: "posts" })).toBe("0 posts");
  });
});

describe("starting-guess best times (no own data yet)", () => {
  it("2–3 likely hours a day per business type, not one hour all week, inside the planner's hours", () => {
    const g = startingGrid("fashion", "United States");
    const bests = g.map((row) => row.indexOf(Math.max(...row)));
    expect(new Set(bests).size).toBeGreaterThan(1);
    for (const row of g) {
      const hours = row.map((v, h) => (v > 0 ? h : -1)).filter((h) => h >= 0);
      expect(hours.length).toBeGreaterThanOrEqual(2);
      expect(hours.length).toBeLessThanOrEqual(3);
      expect(hours.every((h) => h >= 8 && h <= 22)).toBe(true);
    }
    expect(startingGrid("food", "United States")).not.toEqual(g);
  });
  it("the weekend comes from the market pack's region (Saturday and Sunday when not set)", () => {
    expect(weekendFor("Nowhere")).toEqual([5, 6]);
  });
  it("a platform with its own data keeps it; the others are guessed, and the note says so", () => {
    const mine = Array.from({ length: 7 }, () => Array.from({ length: 24 }, (_, h) => (h === 15 ? 9 : 0)));
    const r = gridsWithStart({ facebook: mine }, ["facebook", "instagram"], "fashion", "United States");
    expect(r.grids.facebook).toBe(mine);
    expect(r.guessed).toEqual(["instagram"]);
    expect(startingTimeNote("fashion")).toMatch(/common good time for clothing shops; we'll learn yours/);
  });
  it("the rule planner's week says when its time is the guess", () => {
    const w = planWeek({ date: "2026-12-21", weekStart: "monday", now: "2026-12-16T09:00", posts: [], products: [], grid: startingGrid("fashion", "US"), timeNote: startingTimeNote("fashion") });
    expect(w.every((x) => x.plan!.why.includes("we'll learn yours"))).toBe(true);
    expect(new Set(w.map((x) => x.at.slice(11))).size).toBeGreaterThan(1);
  });
});

describe("campaign posts keep the limits (A5 re-test: same-hour clashes and 3 posts a day)", () => {
  const grid = startingGrid("fashion", "US");
  const base = { type: "Sale" as const, name: "Winter sale", start: "2026-12-18", end: "2026-12-24", today: "2026-12-16", products: [{ id: "a", name: "Coat" }, { id: "b", name: "Scarf" }], platforms: ["instagram"] };
  const perDay = (posts: { date: string }[], busy: BusySlot[]) => {
    const n = new Map<string, number>();
    for (const x of [...posts, ...busy]) n.set(x.date, (n.get(x.date) ?? 0) + 1);
    return n;
  };
  it("a showcase or reminder whose day is full moves to a day its rule allows and says so", () => {
    const free = proposeSequence(base, grid);
    const mid = free.find((p) => p.step === "Showcase")!;
    const busy: BusySlot[] = [{ date: mid.date, hour: 9, platforms: ["facebook"] }, { date: mid.date, hour: 10, platforms: ["facebook"] }];
    const plan = proposeSequence({ ...base, busy }, grid);
    for (const [, n] of perDay(plan, busy)) expect(n).toBeLessThanOrEqual(PLAN_MAX_PER_DAY);
    const moved = plan.find((p) => p.step === "Showcase")!;
    expect(moved.date).not.toBe(mid.date);
    expect(stepFitsDate("Showcase", moved.date, base.start, base.end)).toBe(true);
    expect(moved.why).toMatch(/^.*Moved to .* because .* already has 2 posts\./);
  });
  it("never two posts at one hour on one platform: the next best free hour, with the reason", () => {
    const free = proposeSequence(base, grid);
    const launch = free.find((p) => p.step === "Launch")!;
    const plan = proposeSequence({ ...base, busy: [{ date: launch.date, hour: launch.hour, platforms: ["instagram"] }] }, grid);
    const l2 = plan.find((p) => p.step === "Launch")!;
    expect(l2.date).toBe(base.start);
    expect(l2.hour).not.toBe(launch.hour);
    expect(l2.why).toMatch(/Set for .* because .* already has a post on the same platform\./);
    // Another platform at that hour is no clash.
    const other = proposeSequence({ ...base, busy: [{ date: launch.date, hour: launch.hour, platforms: ["facebook"] }] }, grid);
    expect(other.find((p) => p.step === "Launch")!.hour).toBe(launch.hour);
  });
  it("a launch stays on the start date even on a full day, and its reason says the day now has more", () => {
    const busy: BusySlot[] = [{ date: base.start, hour: 9, platforms: ["facebook"] }, { date: base.start, hour: 11, platforms: ["facebook"] }];
    const l = proposeSequence({ ...base, busy }, grid).find((p) => p.step === "Launch")!;
    expect(l.date).toBe(base.start);
    expect(l.why).toMatch(/already had 2 posts/);
  });
  it("placeStep: a teaser only moves earlier, at most 3 days before the start; nothing fits → null", () => {
    const full = (d: string): BusySlot[] => [{ date: d, hour: 9, platforms: [] }, { date: d, hour: 10, platforms: [] }];
    const r = placeStep("Teaser", "2026-12-17", { start: "2026-12-18", end: "2026-12-24", today: "2026-12-10", grid, busy: full("2026-12-17"), platforms: [] })!;
    expect(r.date < "2026-12-17").toBe(true);
    expect(placeNote(r)).toMatch(/^Moved to/);
    expect(placeStep("Teaser", "2026-12-17", { start: "2026-12-18", end: "2026-12-24", today: "2026-12-17", grid, busy: full("2026-12-17"), platforms: [] })).toBeNull();
  });
  it("fill empty slots counts the posts already there", () => {
    const busy: BusySlot[] = [{ date: "2026-12-20", hour: 9, platforms: ["instagram"] }, { date: "2026-12-20", hour: 10, platforms: ["instagram"] }];
    const made = fillSlotIdeas({ id: "c", name: "Winter sale", start: "2026-12-18", end: "2026-12-24", sequence: ["Teaser", "Launch", "Showcase", "Reminder", "Last chance"], platforms: ["instagram"], productIds: ["a"] }, [], [{ id: "a", name: "Coat", stock: null }], "2026-12-16", grid, null, { busy });
    const n = perDay(made.map((x) => ({ date: x.at.slice(0, 10) })), busy);
    for (const [, v] of n) expect(v).toBeLessThanOrEqual(PLAN_MAX_PER_DAY);
  });
});

describe("products in season and in turn (A5 re-test: an out-of-season pick took 2 of 7 slots incl. Last chance)", () => {
  it("in-season ones first and each once before repeats; an out-of-season pick at most once, on the last showcase", () => {
    const steps = ["Teaser", "Launch", "Showcase", "Reminder", "Showcase", "Reminder", "Last chance"] as const;
    const picks = productsForSteps(steps, [{ id: "dress", offSeason: true }, { id: "coat" }, { id: "scarf" }]);
    expect(picks.filter((p) => p?.id === "dress")).toHaveLength(1);
    expect(picks[4]?.id).toBe("dress");
    expect(picks[6]?.id).not.toBe("dress");
    const counts = ["coat", "scarf"].map((id) => picks.filter((p) => p?.id === id).length);
    expect(Math.abs(counts[0] - counts[1])).toBeLessThanOrEqual(1);
  });
  it("with only out-of-season products, they are used (the owner picked them)", () => {
    expect(productsForSteps(["Launch", "Showcase"], [{ id: "dress", offSeason: true }]).map((p) => p?.id)).toEqual(["dress", "dress"]);
  });
});
