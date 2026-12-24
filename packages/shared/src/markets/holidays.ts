/* Holiday calendars, one per market pack (`MarketPack.calendar`). Pages never hard-code a holiday:
   they ask for the holidays of the workspace region between two dates. Local packs (bd, in, gulf) add theirs later. */
import type { ProductKind, Tone } from "../types";
import { markets } from "./registry";
import type { HolidayCalendarId, WorkspaceRegion } from "./types";

type Rule =
  | { kind: "fixed"; month: number; day: number }
  /** The nth weekday of a month (weekday 0 = Sunday; n = -1 is the last one). */
  | { kind: "nth"; month: number; weekday: number; n: number };

export type HolidayDef = {
  id: string;
  name: string;
  rule: Rule;
  /** ISO country codes that observe it on this date; empty = everywhere. */
  countries?: string[];
  tone: Tone;
  /** A content idea the research uses. */
  idea: string;
  /** (BT1) The idea for a business that sells something else than goods. */
  ideaFor?: Partial<Record<ProductKind, string>>;
};

export type Holiday = { id: string; name: string; date: string; tone: Tone; idea: string };

const MOTHERS_DAY_MAY = ["US", "CA", "AU", "NZ", "IN", "DE", "IT", "JP", "BR", "ZA", "NL", "BE", "CH", "AT", "DK", "FI", "TR", "SG", "MY", "PH", "BD", "PK"];

const CALENDARS: Record<HolidayCalendarId, HolidayDef[]> = {
  international: [
    { id: "new-year", name: "New Year’s Day", rule: { kind: "fixed", month: 1, day: 1 }, tone: "brand", idea: "New year, new looks", ideaFor: { software: "New year, new routine: one habit that saves you time" } },
    { id: "valentines", name: "Valentine’s Day", rule: { kind: "fixed", month: 2, day: 14 }, tone: "danger", idea: "Gift ideas for someone special", ideaFor: { software: "A thank-you to the people you work with" } },
    { id: "womens-day", name: "International Women’s Day", rule: { kind: "fixed", month: 3, day: 8 }, tone: "ai", idea: "Celebrate the women behind your shop", ideaFor: { software: "Celebrate the women on your team" } },
    { id: "earth-day", name: "Earth Day", rule: { kind: "fixed", month: 4, day: 22 }, tone: "teal", idea: "Natural materials and care tips", ideaFor: { software: "Less paper, fewer trips: small habits that help" } },
    { id: "mothers-day", name: "Mother’s Day", rule: { kind: "nth", month: 5, weekday: 0, n: 2 }, countries: MOTHERS_DAY_MAY, tone: "danger", idea: "Gift guide for mom", ideaFor: { software: "Plan ahead and keep the weekend for family" } },
    { id: "fathers-day", name: "Father’s Day", rule: { kind: "nth", month: 6, weekday: 0, n: 3 }, countries: ["US", "CA", "GB", "IN", "JP", "ZA", "IE", "SG", "MY", "PH", "PK"], tone: "info", idea: "Gift guide for dad", ideaFor: { software: "Plan ahead and keep the weekend for family" } },
    { id: "halloween", name: "Halloween", rule: { kind: "fixed", month: 10, day: 31 }, countries: ["US", "CA", "GB", "IE"], tone: "warn", idea: "Spooky-season picks", ideaFor: { software: "The scariest parts of doing it all by hand" } },
    { id: "black-friday", name: "Black Friday", rule: { kind: "nth", month: 11, weekday: 5, n: 4 }, tone: "slate", idea: "Your biggest sale of the year", ideaFor: { software: "What to set up before the busiest weeks" } },
    { id: "christmas", name: "Christmas", rule: { kind: "fixed", month: 12, day: 25 }, tone: "ok", idea: "Holiday gift guide", ideaFor: { software: "Set things up now and take the days off" } },
  ],
  // Local calendars arrive with their market packs.
  bd: [],
  in: [],
  gulf: [],
};

const pad = (n: number) => String(n).padStart(2, "0");

function dateOf(rule: Rule, year: number): string {
  if (rule.kind === "fixed") return `${year}-${pad(rule.month)}-${pad(rule.day)}`;
  if (rule.n > 0) {
    const firstDow = new Date(Date.UTC(year, rule.month - 1, 1)).getUTCDay();
    const day = 1 + ((rule.weekday - firstDow + 7) % 7) + (rule.n - 1) * 7;
    return `${year}-${pad(rule.month)}-${pad(day)}`;
  }
  const last = new Date(Date.UTC(year, rule.month, 0));
  const day = last.getUTCDate() - ((last.getUTCDay() - rule.weekday + 7) % 7);
  return `${year}-${pad(rule.month)}-${pad(day)}`;
}

/** Holidays of the region's market calendar from `from` to `to` (inclusive wall dates, "YYYY-MM-DD"), in date order.
 *  `kind` (BT1): what the business sells, for each holiday's content idea. */
export function holidaysBetween(region: Pick<WorkspaceRegion, "market" | "locale">, from: string, to: string, kind: ProductKind = "goods"): Holiday[] {
  const code = countryCode(region);
  const defs = CALENDARS[markets.get(region.market).calendar] ?? [];
  const out: Holiday[] = [];
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
    for (const d of defs) {
      if (d.countries?.length && !(code && d.countries.includes(code))) continue;
      const date = dateOf(d.rule, y);
      if (date >= from.slice(0, 10) && date <= to.slice(0, 10)) out.push({ id: d.id, name: d.name, date, tone: d.tone, idea: d.ideaFor?.[kind] ?? d.idea });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** The ISO country code of a region, from its locale ("en-US" → "US"). */
export function countryCode(region: Pick<WorkspaceRegion, "locale">): string | undefined {
  try {
    return new Intl.Locale(region.locale).region;
  } catch {
    return undefined;
  }
}
