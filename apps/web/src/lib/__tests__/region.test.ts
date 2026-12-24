import { describe, expect, it } from "vitest";
import { setupSteps } from "@/components/home/setup-checklist";
import { regionOptions } from "@contentbee/shared/fixtures";
import { aboutText, audienceText, initialsOf } from "@contentbee/shared/rules/onboarding";
import { addDays, greeting, pauseOptions, pauseUntil, regionFmt, weekDates } from "@contentbee/shared/rules/region";

const us = regionOptions.find((r) => r.weekStart === "monday")!;
const sundayFirst = regionOptions.find((r) => r.weekStart === "sunday")!;
const MON = "2026-04-06T10:00";

describe("region helpers", () => {
  it("adds days across month ends", () => {
    expect(addDays("2026-03-30", 3)).toBe("2026-04-02");
    expect(addDays("2026-04-06T10:00", -1)).toBe("2026-04-05");
  });

  it("builds the week from the region's first weekday", () => {
    expect(weekDates("2026-04-08", "monday")).toEqual(["2026-04-06", "2026-04-07", "2026-04-08", "2026-04-09", "2026-04-10", "2026-04-11", "2026-04-12"]);
    expect(weekDates("2026-04-08", "sunday")[0]).toBe("2026-04-05");
    expect(weekDates("2026-04-08", "saturday")[0]).toBe("2026-04-04");
  });

  it("greets by the workspace hour", () => {
    expect(greeting(9)).toBe("Good morning");
    expect(greeting(14)).toBe("Good afternoon");
    expect(greeting(21)).toBe("Good evening");
  });

  it("works out when a pause ends", () => {
    expect(pauseUntil("hour", MON, us)).toBe("2026-04-06T11:00");
    expect(pauseUntil("tomorrow", MON, us)).toBe("2026-04-07T08:00");
    expect(pauseUntil("week", MON, us)).toBe("2026-04-13T08:00");
    expect(pauseUntil("week", MON, sundayFirst)).toBe("2026-04-12T08:00");
    expect(pauseUntil("forever", MON, us)).toBe("forever");
  });

  it("labels the pause options in the region's words", () => {
    const labels = pauseOptions(us, MON).map((o) => o.label);
    expect(labels[2]).toBe("Until Monday");
    expect(pauseOptions(sundayFirst, MON)[2].label).toBe("Until Sunday");
  });

  it("formats money with the region's currency", () => {
    const eur = regionOptions.find((r) => r.currency === "EUR")!;
    expect(regionFmt(eur, MON).money(54)).toMatch(/€/);
    expect(regionFmt(us, MON).today).toBe("2026-04-06");
  });
});

describe("onboarding text", () => {
  it("makes initials, the about line and the audience line from the answers", () => {
    expect(initialsOf("Fashion Store")).toBe("FS");
    expect(initialsOf("  bee  ")).toBe("B");
    expect(aboutText({ special: ["Online shop", "Free delivery"] } as never)).toBe("Online shop · Free delivery");
    expect(audienceText({ who: "Women", ages: ["18–24", "25–34"], buyers: ["Students"] } as never, ["Under 18", "18–24", "25–34", "35–44"])).toMatch(/^Women · 18.*34 · Students$/);
  });
});

describe("setup checklist", () => {
  it("ticks the steps the workspace already has", () => {
    const ws = (tone: string) => ({ name: "A", about: "x", brand: { colors: [], tone }, modes: { facebook: "approval" } }) as never;
    const steps = setupSteps(ws("Friendly"), [], [], false);
    expect(steps.map((s) => s.done)).toEqual([true, true, false, false, false, false, false]);
    // step 2 is the tone alone: brand colours aren't asked in setup
    expect(steps[1].label).toBe("Pick your tone of voice");
    expect(setupSteps(ws(""), [], [], false)[1].done).toBe(false);
  });
});
