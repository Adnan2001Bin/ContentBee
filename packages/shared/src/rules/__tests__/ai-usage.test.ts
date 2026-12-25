/* (AD2) The AI cost page's date range, its daily series, and which alerts a day's spend passes. */
import { describe, expect, it } from "vitest";
import { AI_RANGE_MAX_DAYS, aiCostAlerts, aiRange, aiTaskLabel, fillDays } from "../ai-usage";

const now = new Date("2026-04-06T15:00:00Z");

describe("the range", () => {
  it("defaults to the last 30 days, both ends included, in UTC days", () => {
    expect(aiRange({}, now)).toEqual({ from: "2026-03-08", to: "2026-04-06", days: 30 });
    expect(aiRange({ from: "2026-04-06" }, now)).toEqual({ from: "2026-04-06", to: "2026-04-06", days: 1 });
    expect(aiRange({ to: "2026-03-01" }, now)).toEqual({ from: "2026-01-31", to: "2026-03-01", days: 30 });
  });
  it("refuses a date that doesn't exist, a range backwards or too long", () => {
    expect(aiRange({ from: "2026-02-30" }, now)).toEqual({ problem: expect.stringMatching(/start date/) });
    expect(aiRange({ to: "2026-13-01" }, now)).toEqual({ problem: expect.stringMatching(/end date/) });
    expect(aiRange({ from: "2026-04-07" }, now)).toEqual({ problem: expect.stringMatching(/before the end/) });
    expect(aiRange({ from: "2024-01-01" }, now)).toEqual({ problem: expect.stringContaining(String(AI_RANGE_MAX_DAYS)) });
  });
  it("fills the quiet days with 0", () => {
    expect(fillDays("2026-04-04", "2026-04-06", [{ day: "2026-04-05", cost: 1.5 }])).toEqual([{ day: "2026-04-04", cost: 0 }, { day: "2026-04-05", cost: 1.5 }, { day: "2026-04-06", cost: 0 }]);
  });
});

describe("cost alerts", () => {
  const spend = { totalUsd: 9, workspaces: [{ id: "a", name: "A", usd: 1 }, { id: "b", name: "B", usd: 5 }, { id: "c", name: "C", usd: 3 }] };
  it("total first, then the workspaces at or over their limit, the biggest first", () => {
    const list = aiCostAlerts({ workspaceDailyUsd: 3, totalDailyUsd: 9 }, "2026-04-06", spend);
    expect(list.map((x) => [x.scope, x.name, x.spentUsd, x.limitUsd])).toEqual([["total", "All workspaces together", 9, 9], ["workspace", "B", 5, 3], ["workspace", "C", 3, 3]]);
    expect(list.every((x) => x.day === "2026-04-06")).toBe(true);
  });
  it("no threshold, no alert", () => {
    expect(aiCostAlerts({ workspaceDailyUsd: null, totalDailyUsd: null }, "2026-04-06", spend)).toEqual([]);
    expect(aiCostAlerts({ workspaceDailyUsd: 10, totalDailyUsd: 10 }, "2026-04-06", spend)).toEqual([]);
  });
});

describe("names", () => {
  it("an agent has a plain name; an unknown task shows its own id", () => {
    expect(aiTaskLabel("post.generate")).toBe("Writer: posts");
    expect(aiTaskLabel("brand.new")).toBe("brand.new");
  });
});
