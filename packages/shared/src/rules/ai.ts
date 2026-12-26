/* AI rules shared by the API, the worker and the web (specs/ai/architecture.md §1, §8): the cap periods in the
   workspace's time zone, the 80% / 100% notice levels, the plain-words messages, cost formatting, and the checks
   code applies to what the AI suggests from a product photo. Pure functions. */
import { normalizeHex } from "./brand-colors";
import { instantToWallTime, wallTimeToInstant } from "./format";
import { BRAND } from "../brand";

export type CapScope = "day" | "month" | "global";
export const NOTICE_LEVELS = [80, 100] as const;
export type NoticeLevel = (typeof NOTICE_LEVELS)[number];

/** The periods a call counts in: the workspace's local day and calendar month, and the global UTC month. */
export function capPeriods(now: Date, timezone: string | null | undefined) {
  const tz = timezone || "UTC";
  const wall = instantToWallTime(now, tz);
  const day = wall.slice(0, 10);
  const month = wall.slice(0, 7);
  return {
    dayKey: day,
    monthKey: month,
    dayStart: wallTimeToInstant(`${day}T00:00`, tz),
    monthStart: wallTimeToInstant(`${month}-01T00:00`, tz),
    globalPeriod: now.toISOString().slice(0, 7),
  };
}

/** The highest notice level reached (80 or 100), or null. A cap of 0 is always reached. */
export function noticeLevel(spentMicros: number, capMicros: number): NoticeLevel | null {
  if (capMicros <= 0) return 100;
  const pct = (spentMicros / capMicros) * 100;
  if (pct >= 100) return 100;
  if (pct >= 80) return 80;
  return null;
}

/** What the person reads when a cap stops the AI (the `plan_limit` message). */
export function capMessage(scope: CapScope): string {
  if (scope === "day") return "Today's AI budget for this workspace is used up. AI features come back tomorrow; everything else keeps working.";
  if (scope === "month") return "This month's AI budget for this workspace is used up. Everything else keeps working, and approved posts still go out.";
  return `AI features are paused for now because ${BRAND.name}'s AI budget is used up. Everything else keeps working.`;
}

/** The in-app and Telegram notice at 80% and 100%. */
export function noticeText(scope: CapScope, level: NoticeLevel): string {
  const what = scope === "day" ? "today's" : scope === "month" ? "this month's" : `${BRAND.name}'s shared`;
  if (level === 100) return `You've used ${what} AI budget. AI features pause until it resets; templates and simple captions keep working, and approved posts still publish.`;
  return `You've used 80% of ${what} AI budget. AI features keep working until the budget is used up.`;
}

/** The currency AI usage is recorded in: the providers bill in US dollars (ai_usage keeps micro-dollars). Not a market
 *  currency: it is the unit of the records, shown as such (the admin overview, the usage page). */
export const AI_COST_CURRENCY = "USD";

/** "$0.42" style; costs are in US dollars (the providers bill in USD), shown with the workspace's locale. */
export function formatAiCost(micros: number, locale: string): string {
  const dollars = micros / 1_000_000;
  return new Intl.NumberFormat(locale, { style: "currency", currency: AI_COST_CURRENCY, minimumFractionDigits: 2, maximumFractionDigits: dollars > 0 && dollars < 0.01 ? 4 : 2 }).format(dollars);
}

/* ---------- product photo reading: code decides ---------- */

/** The drawing shapes the product art knows (productArt); anything else becomes "other". */
export const PRODUCT_SHAPES = ["dress", "tunic", "scarf", "top", "bag", "shoe", "jar", "bottle", "box", "cup", "plate", "other"] as const;

export type PhotoReading = { name: string; category: string; type: string; colorHex: string; colorName: string; material: string | null; description: string; tags: string[] };

/** Cleans what the AI read from a photo: trimmed and short, a valid colour, at most 6 lowercase unique tags, a
 *  material only as "Possibly …", and nothing about price, stock, sizes or SKU (the schema has no such fields, and any
 *  price-looking text is removed from the name, description and tags). */
export function cleanPhotoReading(r: PhotoReading, fallbackColor = "#999999"): PhotoReading {
  const noPrice = (s: string) => s.replace(/[$€£¥₹৳₦₱₩₫฿₺₽]\s?\d[\d.,]*|\d[\d.,]*\s?(?:usd|eur|gbp|bdt|inr|tk|taka|dollars?|euros?)\b/gi, "").replace(/\s{2,}/g, " ").trim();
  const cut = (s: string, n: number) => noPrice(s).slice(0, n).trim();
  const tags = [...new Set(r.tags.map((t) => noPrice(t).toLowerCase().replace(/^#/, "").trim()).filter((t) => t && t.length <= 30 && !/\d/.test(t)))].slice(0, 6);
  const material = r.material && r.material.trim() ? `Possibly ${r.material.replace(/^possibly\s+/i, "").trim().toLowerCase()}`.slice(0, 40) : null;
  return {
    name: cut(r.name, 80),
    category: cut(r.category, 40),
    type: cut(r.type, 40),
    colorHex: normalizeHex(r.colorHex) ?? fallbackColor,
    colorName: cut(r.colorName, 30),
    material,
    description: cut(r.description, 400),
    tags,
  };
}

/** The art shape for a product type ("Midi dress" → "dress"). */
export function shapeFor(type: string, category: string): (typeof PRODUCT_SHAPES)[number] {
  const words = `${type} ${category}`.toLowerCase();
  return PRODUCT_SHAPES.find((s) => s !== "other" && words.includes(s)) ?? "other";
}
