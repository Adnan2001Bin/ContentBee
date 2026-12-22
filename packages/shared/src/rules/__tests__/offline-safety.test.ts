/* (R0) Offline safety, pure parts: the next good time after a miss, the skip transition, the before-post reminder's
   words (platform names from the registry, the time as given) and the three choices' buttons. */
import { describe, expect, it } from "vitest";
import { BROWSER_REMIND_BEFORE_MS, isRemindCode, missedButtons, reminderText } from "../browser-route";
import { browserTexts } from "../browser-texts";
import { nextGoodTime, nextStatus } from "../posts";
import { registry } from "../../platforms/registry";
import { browserPlatforms } from "../browser-route";

// a grid whose best hours are 19, then 12 (every day)
const grid = Array.from({ length: 7 }, () => Array.from({ length: 24 }, (_, h) => (h === 19 ? 9 : h === 12 ? 5 : h === 9 ? 1 : 0)));

describe("nextGoodTime", () => {
  it("picks today's best hour at least an hour ahead", () => {
    expect(nextGoodTime(grid, "2026-12-22T10:30", [])).toBe("2026-12-22T19:00");
  });
  it("needs at least the lead time: 18:10 can't use 19:00 with a 60-minute lead (19:10 is the earliest)", () => {
    expect(nextGoodTime(grid, "2026-12-22T18:10", [])).toBe("2026-12-22T20:00");
  });
  it("after the last hour of the day it goes to tomorrow's best hour", () => {
    expect(nextGoodTime(grid, "2026-12-22T22:30", [])).toBe("2026-12-23T19:00");
  });
  it("never an hour to avoid, never an hour that has a post", () => {
    expect(nextGoodTime(grid, "2026-12-22T08:00", [], [19])).toBe("2026-12-22T12:00");
    expect(nextGoodTime(grid, "2026-12-22T08:00", ["2026-12-22T19:00", "2026-12-22T12:00"])).toBe("2026-12-22T09:00");
  });
  it("without data it still finds a free hour; null when nothing fits for 8 days", () => {
    expect(nextGoodTime(undefined, "2026-12-22T08:00", [])).toMatch(/^2026-12-22T\d\d:00$/);
    expect(nextGoodTime(grid, "2026-12-22T08:00", [], Array.from({ length: 24 }, (_, h) => h))).toBeNull();
  });
});

describe("skip", () => {
  it("only a failed post can be skipped, and it becomes a draft", () => {
    expect(nextStatus("failed", "skip")).toBe("draft");
    for (const s of ["idea", "draft", "review", "approved", "scheduled", "publishing", "published", "reconnect"] as const) expect(nextStatus(s, "skip")).toBeNull();
  });
});

describe("before-post reminder", () => {
  const [first] = browserPlatforms();
  it("an hour before, only for codes opening a browser can fix", () => {
    expect(BROWSER_REMIND_BEFORE_MS).toBe(3_600_000);
    expect(isRemindCode("browser_offline")).toBe(true);
    expect(isRemindCode("account_not_in_browser")).toBe(true);
    for (const c of ["browser_paused", "browser_off", "paused", "daily_cap", null]) expect(isRemindCode(c)).toBe(false);
  });
  it("names the platform from the registry and keeps the given time", () => {
    const text = reminderText({ code: "browser_offline", platforms: [first], account: "Bee", time: "6:00 PM" });
    expect(text).toContain(registry.manifest(first).name);
    expect(text).toContain("6:00 PM");
    expect(text).toMatch(/^Open Chrome or Brave/);
    const acc = reminderText({ code: "account_not_in_browser", platforms: [first], account: "Bee Bakery", time: "18:00" });
    expect(acc).toContain("Bee Bakery");
    expect(acc).toContain("18:00");
  });
  it("joins several platforms with the list formatter it is given", () => {
    const all = browserPlatforms();
    const text = reminderText({ code: "browser_offline", platforms: all, account: "", time: "9:00", list: (n) => n.join(" + ") });
    expect(text).toContain(all.map((p) => registry.manifest(p).name).join(" + "));
  });
});

describe("three choices after a miss", () => {
  it("Telegram's buttons say the same words as the app", () => {
    const t = browserTexts("en").missed;
    const b = missedButtons("en");
    expect(b.map((x) => x.action)).toEqual(["missed_now", "missed_next", "missed_skip"]);
    expect(b[0].label).toContain(t.postNow);
    expect(b[1].label).toContain(t.nextTime);
    expect(b[2].label).toContain(t.skip);
  });
  it("an unknown language falls back to English", () => {
    expect(browserTexts("xx").missed.postNow).toBe("Post now");
    expect(browserTexts("en").keepRunningSteps.length).toBeGreaterThanOrEqual(2);
  });
});
