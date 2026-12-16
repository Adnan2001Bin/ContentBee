import { describe, expect, it } from "vitest";
import { formatCompact, formatDateRange, formatMoney, formatNumber, formatPercent, formatTime, formatWhen, instantToWallTime, wallTimeToInstant } from "../format";

const us = { locale: "en-US", timezone: "America/Chicago", timeFormat: "12-hour" as const, currency: "USD" };
const de = { locale: "de-DE", timezone: "Europe/Berlin", timeFormat: "24-hour" as const, currency: "EUR" };
const bd = { locale: "en-BD", timezone: "Asia/Dhaka", timeFormat: "12-hour" as const, currency: "BDT" };

describe("region-aware formatters", () => {
  it("formats money in the workspace currency and locale", () => {
    expect(formatMoney(49, us)).toBe("$49");
    expect(formatMoney(49.5, us)).toBe("$49.50");
    expect(formatMoney(1234.5, de)).toMatch(/1\.234,50\s€/);
    expect(formatMoney(2500, bd)).toContain("2,500");
  });

  it("formats numbers, compact numbers and percents by locale", () => {
    expect(formatNumber(48200, "en-US")).toBe("48,200");
    expect(formatNumber(48200, "de-DE")).toBe("48.200");
    expect(formatCompact(48200, "en-US")).toBe("48.2K");
    expect(formatPercent(4.6, "en-US")).toBe("4.6%");
  });

  it("converts workspace wall time to an instant and back, across time zones", () => {
    const i = wallTimeToInstant("2026-04-06T20:00", us.timezone);
    expect(i.toISOString()).toBe("2026-04-07T01:00:00.000Z");
    expect(instantToWallTime(i, us.timezone)).toBe("2026-04-06T20:00");
    expect(instantToWallTime(i, de.timezone)).toBe("2026-04-07T03:00");
    expect(instantToWallTime(i, bd.timezone)).toBe("2026-04-07T07:00");
  });

  it("follows the 12/24-hour setting", () => {
    const i = wallTimeToInstant("2026-04-06T20:00", us.timezone);
    expect(formatTime(i, us)).toBe("8:00 PM");
    // (A6 fix) no leading zero on a 12-hour clock, whatever the locale writes after it
    expect(formatTime(i, { ...us, locale: "es-US" })).not.toMatch(/^0/);
    expect(formatTime(i, { ...us, locale: "en-CA" })).toMatch(/^8:00/);
    expect(formatTime(i, { ...us, timeFormat: "24-hour" })).toBe("20:00");
  });

  it("says Today / Tomorrow / Yesterday in the workspace time zone", () => {
    const r = { ...us, timeFormat: "24-hour" as const };
    const now = wallTimeToInstant("2026-04-06T10:00", r.timezone);
    expect(formatWhen(wallTimeToInstant("2026-04-06T20:00", r.timezone), now, r)).toBe("Today 20:00");
    expect(formatWhen(wallTimeToInstant("2026-04-07T13:00", r.timezone), now, r)).toBe("Tomorrow 13:00");
    expect(formatWhen(wallTimeToInstant("2026-04-05T09:00", r.timezone), now, r)).toBe("Yesterday 09:00");
    expect(formatWhen(wallTimeToInstant("2026-04-09T19:00", r.timezone), now, r)).toBe("Thu, Apr 9 · 19:00");
  });
});

describe("dates read the same on the server and in the browser", () => {
  it("date ranges and times use plain spaces, whatever the runtime's ICU", () => {
    const from = wallTimeToInstant("2026-04-06T12:00", us.timezone);
    const to = wallTimeToInstant("2026-04-12T12:00", us.timezone);
    expect(formatDateRange(from, to, us)).toBe("April 6 – 12");
    expect(formatDateRange(from, to, de)).toMatch(/^6\.\s?[–-]\s?12\. April$/);
    expect(formatTime(from, us)).toBe("12:00 PM");
    for (const s of [formatDateRange(from, to, us), formatTime(from, us), formatTime(from, bd)]) expect(s).not.toMatch(/[\u2009\u202f]/);
  });
});
