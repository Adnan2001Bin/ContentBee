/* (AWP) The automatic weekly plan's pure decisions: which week is "next week" (from the region's week start), when the
   plan runs and why it skips, the room left in a week, the Telegram summary's platform counts and words, and the
   setting's audit line. */
import { describe, expect, it } from "vitest";
import { AUTO_PLAN_ENOUGH, AUTO_PLAN_WHY, autoPlanDecision, nextWeekStart, planNextWeekAudit, platformCounts, weekKey, weekRoom, type AutoPlanFacts } from "../auto-plan";
import { weekDates } from "../region";
import { chatTexts } from "../telegram-chat";

const days = weekDates("2026-04-13", "monday");
const facts = (o: Partial<AutoPlanFacts> = {}): AutoPlanFacts => ({ on: true, days, existing: [], planned: false, pausedForever: false, pausedUntil: null, connected: 2, postsLeft: 40, ...o });

describe("next week from the region's week start", () => {
  it("is the week after the one holding today, for Monday, Sunday and Saturday weeks", () => {
    expect(nextWeekStart("2026-04-06", "monday")).toBe("2026-04-13"); // a Monday
    expect(nextWeekStart("2026-04-12", "monday")).toBe("2026-04-13"); // the Sunday before
    expect(nextWeekStart("2026-04-06", "sunday")).toBe("2026-04-12");
    expect(nextWeekStart("2026-04-05", "sunday")).toBe("2026-04-12"); // a Sunday
    expect(nextWeekStart("2026-04-04", "saturday")).toBe("2026-04-11"); // a Saturday
    expect(nextWeekStart("2026-04-10", "saturday")).toBe("2026-04-11");
  });
  it("names a week by its first day whatever day of it is given (the button's key and ContentBee's are the same)", () => {
    for (const d of days) expect(weekKey(d, "monday")).toBe("2026-04-13");
    expect(weekKey("2026-04-15", "sunday")).toBe("2026-04-12");
  });
});

describe("the decision", () => {
  it("plans an empty next week when everything allows", () => {
    expect(autoPlanDecision(facts())).toEqual({ go: true });
  });
  it("skips with the reason, in order: setting off, paused, no platform, no posts left, already planned, enough posts", () => {
    const cases: [Partial<AutoPlanFacts>, string][] = [
      [{ on: false, pausedForever: true, connected: 0 }, "off"],
      [{ pausedForever: true }, "paused"],
      [{ pausedUntil: "2026-04-19T22:00" }, "paused"],
      [{ pausedUntil: "2026-04-30T09:00" }, "paused"],
      [{ connected: 0 }, "no_platform"],
      [{ postsLeft: 0 }, "no_posts_left"],
      [{ postsLeft: -3 }, "no_posts_left"],
      [{ planned: true }, "planned"],
      [{ existing: Array.from({ length: AUTO_PLAN_ENOUGH }, (_, i) => days[i]) }, "enough_posts"],
      [{ existing: days.flatMap((d) => [d, d]) }, "enough_posts"],
    ];
    for (const [o, skip] of cases) expect(autoPlanDecision(facts(o)), JSON.stringify(o)).toMatchObject({ go: false, skip, why: AUTO_PLAN_WHY[skip as keyof typeof AUTO_PLAN_WHY] });
  });
  it("a pause that ends before next week's last posting hour still plans (the planner leaves those days empty)", () => {
    expect(autoPlanDecision(facts({ pausedUntil: "2026-04-15T09:00" }))).toEqual({ go: true });
    expect(autoPlanDecision(facts({ pausedUntil: "2026-04-10T09:00" }))).toEqual({ go: true });
  });
  it("no known post limit never blocks; a few posts already there still plan", () => {
    expect(autoPlanDecision(facts({ postsLeft: null }))).toEqual({ go: true });
    expect(autoPlanDecision(facts({ existing: [days[0], days[2], days[2]] }))).toEqual({ go: true });
  });
  it("every skip has words for the log", () => {
    for (const w of Object.values(AUTO_PLAN_WHY)) expect(w.length).toBeGreaterThan(10);
  });
});

describe("room, counts and words", () => {
  it("room: two posts a day at most, posts already there count", () => {
    expect(weekRoom(days, [])).toBe(14);
    expect(weekRoom(days, [days[0], days[0], days[0], days[1]])).toBe(11);
  });
  it("platform counts follow the given (registry) order and leave out platforms without posts", () => {
    const posts = [{ platforms: ["instagram", "facebook"] }, { platforms: ["instagram"] }, { platforms: ["facebook", "instagram"] }];
    expect(platformCounts(posts, ["facebook", "instagram", "tiktok"])).toEqual([{ id: "facebook", count: 2 }, { id: "instagram", count: 3 }]);
  });
  it("the Telegram summary: count with its plural, each platform's count, the week, tap to review", () => {
    const t = chatTexts("en");
    const text = t.weekPlanned({ count: 5, range: "Apr 13 – Apr 19", platforms: [{ name: "Facebook", count: 3 }, { name: "Instagram", count: 4 }] });
    expect(text).toContain("Next week is planned: 5 posts (3 Facebook, 4 Instagram) for Apr 13 – Apr 19 · tap to review");
    expect(t.weekPlanned({ count: 1, range: "x", platforms: [{ name: "Instagram", count: 1 }] })).toContain("1 post (1 Instagram)");
    expect(t.reviewWeek).toBe("Review next week");
    // an interface language without its own texts uses English
    expect(chatTexts("xx").weekPlanned).toBe(t.weekPlanned);
  });
  it("the setting's audit line says what changed", () => {
    expect(planNextWeekAudit(true)).toBe("Turned on “Plan next week automatically”");
    expect(planNextWeekAudit(false)).toBe("Turned off “Plan next week automatically”");
  });
});
