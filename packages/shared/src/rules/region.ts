/* Formatters bound to one workspace region and the demo clock, so pages never pass the time zone around. */
import type { WorkspaceRegion } from "../markets/types";
import {
  formatCompact, formatDate, formatLongDate, formatMoney, formatNumber, formatPercent, formatTime, formatTimeZoneName, formatWeekday, formatWhen,
  instantToWallTime, wallTimeToInstant,
} from "./format";

export type RegionFmt = ReturnType<typeof regionFmt>;

/** `nowWall` is the workspace wall time of "now" (from the clock API). Dates without a time ("2026-04-06") are read as midday. */
export function regionFmt(region: WorkspaceRegion, nowWall: string) {
  const at = (wall: string) => wallTimeToInstant(wall.length === 10 ? `${wall}T12:00` : wall, region.timezone);
  const now = at(nowWall);
  return {
    region,
    nowWall,
    today: nowWall.slice(0, 10),
    at,
    time: (wall: string) => formatTime(at(wall), region),
    when: (wall: string) => formatWhen(at(wall), now, region),
    date: (wall: string, opts?: Intl.DateTimeFormatOptions) => formatDate(at(wall), region, opts),
    longDate: (wall: string) => formatLongDate(at(wall), region),
    weekday: (wall: string, style: "short" | "long" = "short") => formatWeekday(at(wall), region, style),
    dayNumber: (wall: string) => formatDate(at(wall), region, { day: "numeric" }),
    tzName: (style: "short" | "long" = "long") => formatTimeZoneName(now, region, style),
    money: (n: number) => formatMoney(n, region),
    number: (n: number) => formatNumber(n, region.locale),
    compact: (n: number) => formatCompact(n, region.locale),
    percent: (n: number, digits = 1) => formatPercent(n, region.locale, digits),
    /** Hour of "now" in the workspace (0–23). */
    hour: () => Number(nowWall.slice(11, 13)),
  };
}

/** Adds whole days to a wall date ("2026-04-06" + 2 → "2026-04-08"). */
export function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date.slice(0, 10)}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
}

/** The 7 wall dates of the week that holds `date`, starting on the region's first weekday. */
export function weekDates(date: string, weekStart: WorkspaceRegion["weekStart"]): string[] {
  const dow = new Date(`${date.slice(0, 10)}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  const first = { sunday: 0, monday: 1, saturday: 6 }[weekStart];
  const back = (dow - first + 7) % 7;
  return Array.from({ length: 7 }, (_, i) => addDays(date, i - back));
}

/** "Good morning" / "Good afternoon" / "Good evening" from the workspace hour. */
export function greeting(hour: number): string {
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

export type PauseKind = "hour" | "tomorrow" | "week" | "forever";

/** When a pause ends, as a workspace wall time. "week" = 08:00 on the next first day of the region's week. */
export function pauseUntil(kind: PauseKind, nowWall: string, region: WorkspaceRegion): string {
  if (kind === "forever") return "forever";
  const today = nowWall.slice(0, 10);
  if (kind === "hour") return instantToWallTime(wallTimeToInstant(nowWall, region.timezone).getTime() + 36e5, region.timezone);
  if (kind === "tomorrow") return `${addDays(today, 1)}T08:00`;
  const next = weekDates(today, region.weekStart)[0];
  return `${addDays(next, 7)}T08:00`;
}

/** Labels for the pause options ("Until Monday" follows the region's first weekday). */
export function pauseOptions(region: WorkspaceRegion, nowWall: string): { kind: PauseKind; label: string }[] {
  const fmt = regionFmt(region, nowWall);
  const weekWall = pauseUntil("week", nowWall, region);
  return [
    { kind: "hour", label: "For 1 hour" },
    { kind: "tomorrow", label: `Until tomorrow ${fmt.time(`${addDays(fmt.today, 1)}T08:00`)}` },
    { kind: "week", label: `Until ${fmt.weekday(weekWall, "long")}` },
    { kind: "forever", label: "Until I resume" },
  ];
}

/** A relative day label used mid-sentence: "Today 20:00" → "today 20:00"; dates stay as formatted. */
export const inSentence = (label: string) => label.replace(/^(Today|Tomorrow|Yesterday)\b/, (w) => w.toLowerCase());
