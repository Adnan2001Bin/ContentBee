/* Region-aware formatters. Everything reads the workspace region (locale, currency, time zone, time format).
   Never hard-code a currency symbol, date order or time zone in a component. */
import type { WorkspaceRegion } from "../markets/types";

type RegionLike = Pick<WorkspaceRegion, "locale" | "timezone" | "timeFormat"> & Partial<Pick<WorkspaceRegion, "currency">>;

/* ---------- money and numbers ---------- */
export function formatMoney(amount: number, opts: { currency: string; locale: string }): string {
  return new Intl.NumberFormat(opts.locale, {
    style: "currency",
    currency: opts.currency,
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

/** How many decimals a currency has (USD 2, JPY 0), from the runtime's currency data. */
export function currencyDecimals(currency: string): number {
  return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

export function formatNumber(n: number, locale: string): string {
  return new Intl.NumberFormat(locale).format(n);
}

/** 48200 → "48.2K" in the region's locale. */
export function formatCompact(n: number, locale: string): string {
  return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

/** 4.6 → "4.6%". */
export function formatPercent(value: number, locale: string, digits = 1): string {
  return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: digits, minimumFractionDigits: 0 }).format(value / 100);
}

/* ---------- time zones ---------- */
function tzOffsetMs(instant: number, timezone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(instant));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/** "2026-04-06T20:00" (wall time in the workspace time zone) → the real instant. */
export function wallTimeToInstant(wall: string, timezone: string): Date {
  const [d, t = "00:00"] = wall.split("T");
  const [y, m, day] = d.split("-").map(Number);
  const [hh, mm] = t.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, day, hh, mm);
  const off1 = tzOffsetMs(guess, timezone);
  let inst = guess - off1;
  const off2 = tzOffsetMs(inst, timezone);
  if (off2 !== off1) inst = guess - off2;
  return new Date(inst);
}

/** The instant → "2026-04-06T20:00" wall time in the time zone. */
export function instantToWallTime(instant: Date | number, timezone: string): string {
  const ms = typeof instant === "number" ? instant : instant.getTime();
  const local = new Date(ms + tzOffsetMs(ms, timezone));
  return local.toISOString().slice(0, 16);
}

/** Calendar day in the workspace time zone, "2026-04-06". */
export function dayKey(instant: Date | number, timezone: string): string {
  return instantToWallTime(instant, timezone).slice(0, 10);
}

/* ---------- dates and times ---------- */
const hour12 = (r: RegionLike) => r.timeFormat === "12-hour";

/* Runtimes with different ICU versions put different spaces in dates and times (a thin or narrow no-break space in
   one, a plain space in another). A page rendered on the server must read the same in the browser, so the date and
   time formatters always return plain spaces. */
const plainSpaces = (s: string) => s.replace(/[\u2009\u202f]/g, " ");

/** (A6 fix) A 12-hour clock writes the hour as the locale does ("7:00 PM", "7:00 p.m.", never "07:00 p.m."); a 24-hour
 *  clock keeps two digits ("09:00", "19:00"). */
export function formatTime(instant: Date | number, r: RegionLike): string {
  const h12 = hour12(r);
  return plainSpaces(new Intl.DateTimeFormat(r.locale, { timeZone: r.timezone, hour: h12 ? "numeric" : "2-digit", minute: "2-digit", hour12: h12 }).format(instant));
}

/** "Mon, Apr 6" (order follows the locale). */
export function formatDate(instant: Date | number, r: RegionLike, opts: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" }): string {
  return plainSpaces(new Intl.DateTimeFormat(r.locale, { timeZone: r.timezone, ...opts }).format(instant));
}

/** "April 6 – 12" or "6–12 April" (shape follows the locale). */
export function formatDateRange(from: Date | number, to: Date | number, r: RegionLike, opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "long" }): string {
  return plainSpaces(new Intl.DateTimeFormat(r.locale, { timeZone: r.timezone, ...opts }).formatRange(from, to));
}

/** "Monday, April 6". */
export function formatLongDate(instant: Date | number, r: RegionLike): string {
  return formatDate(instant, r, { weekday: "long", day: "numeric", month: "long" });
}

export function formatWeekday(instant: Date | number, r: RegionLike, style: "short" | "long" = "short"): string {
  return formatDate(instant, r, { weekday: style });
}

/** "Today 20:00", "Tomorrow 20:30", "Yesterday 09:00", otherwise "Wed, Apr 8 · 20:00". */
export function formatWhen(instant: Date | number, now: Date | number, r: RegionLike): string {
  const day = dayKey(instant, r.timezone);
  const today = dayKey(now, r.timezone);
  const t = formatTime(instant, r);
  const diff = Math.round((Date.parse(day) - Date.parse(today)) / 864e5);
  if (diff === 0) return `Today ${t}`;
  if (diff === 1) return `Tomorrow ${t}`;
  if (diff === -1) return `Yesterday ${t}`;
  return `${formatDate(instant, r)} · ${t}`;
}

/** Short time-zone name, e.g. "CDT" or "GMT-5", for "10:00 Central Time" style labels. */
export function formatTimeZoneName(instant: Date | number, r: RegionLike, style: "short" | "long" = "long"): string {
  const parts = new Intl.DateTimeFormat(r.locale, { timeZone: r.timezone, timeZoneName: style }).formatToParts(instant);
  return parts.find((p) => p.type === "timeZoneName")?.value ?? r.timezone;
}

/** Whole days from now until the instant (negative when past). */
export function daysUntil(instant: Date | number, now: Date | number): number {
  const a = typeof instant === "number" ? instant : instant.getTime();
  const b = typeof now === "number" ? now : now.getTime();
  return Math.ceil((a - b) / 864e5);
}

/** (A4 fix) A calendar date (YYYY-MM-DD) as a caption in `lang` writes it for a workspace in `country`
 *  ("20 de diciembre", "December 20"), through Intl with the language and the region's country (never the raw ISO date). */
export function formatCaptionDate(date: string, lang: string, country?: string, opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "long" }): string {
  const d = new Date(`${date.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return date;
  for (const tag of [country ? `${lang}-${country}` : "", lang]) {
    if (!tag) continue;
    try {
      return new Intl.DateTimeFormat(tag, { ...opts, timeZone: "UTC" }).format(d);
    } catch {
      /* an unknown tag: try the next one */
    }
  }
  return date;
}
