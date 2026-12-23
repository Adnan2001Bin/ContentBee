/* (R2) The page-side part of reading the business's own insights: which label means which number, and how the
   platform's "when your followers are online" chart turns into 24 hourly scores. No imports: the extension's driver
   bundle runs this inside the platform's page; the server and the unit tests use the same functions.

   English platform UI only for now (the drivers refuse other UI languages before they read numbers, like every other
   driver). Every label list has several spellings because Meta renames them often (Reach → Accounts reached → Viewers,
   Page likes → Followers). A label nobody knows is simply not read; nothing is guessed. */

export type InsightField = "reach" | "engaged" | "followers" | "followersChange" | "profileVisits";

/** The labels of each number, lower case, whole label only (a label is a short text on its own: a heading, a card's
 *  title, a table header). */
export const INSIGHT_LABELS: Record<InsightField, readonly string[]> = {
  reach: ["accounts reached", "reach", "page reach", "facebook page reach", "instagram reach", "viewers", "unique viewers", "people reached"],
  engaged: ["accounts engaged", "content interactions", "interactions", "engagement", "post engagement", "post engagements"],
  followers: ["total followers", "followers", "facebook followers", "instagram followers", "page followers", "facebook page followers"],
  followersChange: ["new followers", "net followers", "net follows", "follows", "new follows", "new page followers", "new facebook page followers", "new instagram followers", "followers gained"],
  profileVisits: ["profile visits", "page visits", "facebook page visits", "instagram profile visits", "visits"],
};

/** The headings of the chart that shows when the followers are online. */
export const ACTIVE_TIMES_LABELS = ["most active times", "active times", "when your followers are online", "when your followers are on instagram", "when your fans are online", "audience activity", "your followers' active times"] as const;

/** The headings of the content-type split. */
export const FORMAT_SPLIT_LABELS = ["by content type", "content type", "reach by content type", "views by content type", "interactions by content type", "top content types"] as const;

const norm = (s: string | null | undefined) => (s ?? "").replace(/[\u200b-\u200d\ufeff]/g, "").replace(/[\s\u00a0\u202f]+/g, " ").trim().toLowerCase().replace(/[:·•]+$/, "").trim();

/** Which number a label names, or null. */
export function insightField(label: string | null | undefined): InsightField | null {
  const l = norm(label);
  if (!l || l.length > 40) return null;
  for (const [field, list] of Object.entries(INSIGHT_LABELS) as [InsightField, readonly string[]][]) if (list.includes(l)) return field;
  return null;
}

/** (R2 fix, live Business Suite 2026-12-23) The words a metric card puts between its label and its total: a
 *  zero-width space, the "Export" button, "Lifetime", an info mark. */
const CARD_FILLER = /^(?:[\s\u00a0\u202f\u200b-\u200d\ufeff:·•ⓘ\u2139]|export\b|lifetime\b|info\b|more info\b)+/i;
/** A card's text after its label without the filler words (" Export 38 …" → "38 …"; " Export" → ""). */
export const cardRest = (rest: string | null | undefined) => (rest ?? "").replace(CARD_FILLER, "").trim();
/** One standalone count token: digits with "," or "." groups and an optional K/M/B, followed by a space, the end or
 *  a "%" that belongs to the NEXT number (never "38 100%" read as 38100). */
const TOKEN = /^([+\-−–]?\d[\d.,]*\s?[KMB]?)(?![\w%.,])/i;

/** The total a metric card shows right after its label: `rest` is the card's text after the label (" Export 38
 *  100% Nov 22 …" → 38). Only the FIRST token after the filler words counts, so the chart's axis labels, dates and
 *  unix timestamps further on are never read. null when the card shows no number there. */
export function cardTotalOf(rest: string | null | undefined, signed = false): number | null {
  const r = cardRest(rest);
  const m = TOKEN.exec(r);
  if (!m) return null;
  const tok = m[1].replace(/\s/g, "");
  return signed ? signedCountOf(tok) : countOf(tok);
}

/** (R2 fix) The audience page's "not enough followers yet" state: Business Suite shows demographic data only from
 *  100 followers who are not also friends ("You need 100 followers who are not also friends to see …"). A normal
 *  outcome, never a failure. */
export const FEW_FOLLOWERS_TEXT = /you need \d[\d,.]* (?:followers|people)\b/i;

export const isActiveTimesLabel = (s: string | null | undefined) => (ACTIVE_TIMES_LABELS as readonly string[]).includes(norm(s));
export const isFormatSplitLabel = (s: string | null | undefined) => (FORMAT_SPLIT_LABELS as readonly string[]).includes(norm(s));

const SUFFIX: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9 };

/** "1.2K" → 1200, "3,456" → 3456, "1M" → 1000000; null when the text holds no count. */
export function countOf(text: string | null | undefined): number | null {
  if (!text) return null;
  const m = /(\d{1,3}(?:[,\s\u00a0\u202f]\d{3})+|\d+(?:\.\d+)?)\s*([kmb])?(?![a-z])/i.exec(text.trim());
  if (!m) return null;
  const n = Number.parseFloat(m[1].replace(/[,\s\u00a0\u202f]/g, ""));
  if (!Number.isFinite(n)) return null;
  return Math.round(n * (m[2] ? SUFFIX[m[2].toLowerCase()] : 1));
}

/** A count that may carry a sign: "+1,234" → 1234, "-12" / "−12" → -12. */
export function signedCountOf(text: string | null | undefined): number | null {
  const t = (text ?? "").trim();
  const n = countOf(t);
  if (n === null) return null;
  return /^[-−–]\s*\d/.test(t) ? -n : n;
}

/** "Last 28 days" → 28, "Last 30 days" → 30, "Last 7 days" → 7. */
export function periodDaysOf(text: string | null | undefined): number | null {
  const m = /\blast\s+(\d{1,3})\s+days?\b/i.exec(text ?? "");
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) && n >= 1 && n <= 366 ? n : null;
}

/** An hour label of a chart's axis or bar: "12a" → 0, "3a" → 3, "12p" → 12, "9 PM" → 21, "9pm" → 21, "21:00" → 21,
 *  "6" → 6 (a bare number only in 0–23). null for anything else. */
export function hourOf(label: string | null | undefined): number | null {
  const s = norm(label).replace(/\./g, "");
  let m = /^(\d{1,2})(?::00)?\s*(a|am|p|pm)$/.exec(s);
  if (m) {
    const h = Number(m[1]);
    if (h < 1 || h > 12) return null;
    const pm = m[2].startsWith("p");
    return (h % 12) + (pm ? 12 : 0);
  }
  m = /^(\d{1,2})(?::00)?$/.exec(s);
  if (m) {
    const h = Number(m[1]);
    return h >= 0 && h <= 23 ? h : null;
  }
  return null;
}

const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];

/** A day label, Monday first: "Mon" / "Monday" / "Tue" / "Tues" → 0 / 1. Single letters are ambiguous (T, S): null. */
export function dayOf(label: string | null | undefined): number | null {
  const s = norm(label).replace(/\./g, "");
  if (s.length < 2) return null;
  // two letters are enough and never ambiguous (Mo Tu We Th Fr Sa Su)
  const i = DAYS.findIndex((d) => d.startsWith(s));
  return i >= 0 ? i : null;
}

/** Values scaled so the highest is 100 (whole numbers). null when every value is 0 or there are none. */
export function toScores(values: readonly number[]): number[] | null {
  const max = Math.max(0, ...values.filter((v) => Number.isFinite(v)));
  if (max <= 0) return null;
  return values.map((v) => (Number.isFinite(v) && v > 0 ? Math.round((v / max) * 100) : 0));
}

/** 24 hourly scores from a chart's points (an hour and a value each). Points may be every hour or a bucket every few
 *  hours ("12a 3a 6a …"): each hour takes the value of the point at or before it. At least 3 points with different
 *  hours, else null (not enough to say anything). */
export function hoursFromPoints(points: readonly { hour: number; value: number }[]): number[] | null {
  const by = new Map<number, number>();
  for (const p of points) if (Number.isInteger(p.hour) && p.hour >= 0 && p.hour < 24 && Number.isFinite(p.value) && p.value >= 0) by.set(p.hour, Math.max(by.get(p.hour) ?? 0, p.value));
  if (by.size < 3) return null;
  const hs = [...by.keys()].sort((a, b) => a - b);
  const out = Array.from({ length: 24 }, (_, h) => {
    const at = [...hs].reverse().find((x) => x <= h) ?? hs.at(-1)!;
    return by.get(at)!;
  });
  return toScores(out);
}

/** 7 daily scores (Monday first) from a chart's day points; at least 5 days, else null. */
export function daysFromPoints(points: readonly { day: number; value: number }[]): number[] | null {
  const by = new Map<number, number>();
  for (const p of points) if (Number.isInteger(p.day) && p.day >= 0 && p.day < 7 && Number.isFinite(p.value) && p.value >= 0) by.set(p.day, p.value);
  if (by.size < 5) return null;
  return toScores(Array.from({ length: 7 }, (_, d) => by.get(d) ?? 0));
}

export type SplitFormat = "image" | "carousel" | "video" | "reel" | "text" | "story";

/** A content type's label: "Reels" → reel, "Posts" / "Photos" → image, "Carousels" → carousel, "Videos" → video,
 *  "Stories" → story, "Text" → text. */
export function splitFormatOf(label: string | null | undefined): SplitFormat | null {
  const s = norm(label);
  if (/^reels?$/.test(s)) return "reel";
  if (/^(posts?|photos?|images?)$/.test(s)) return "image";
  if (/^carousels?( posts?)?$/.test(s)) return "carousel";
  if (/^videos?$/.test(s)) return "video";
  if (/^stor(y|ies)$/.test(s)) return "story";
  if (/^(text|text posts?|status(es)?)$/.test(s)) return "text";
  return null;
}

/** The content-type split as percentages (summing to about 100): values that are already percentages are kept, counts
 *  are turned into shares. Two types at least, else null. */
export function formatShares(points: readonly { format: SplitFormat; value: number }[]): { format: SplitFormat; share: number }[] | null {
  const by = new Map<SplitFormat, number>();
  for (const p of points) if (Number.isFinite(p.value) && p.value >= 0) by.set(p.format, (by.get(p.format) ?? 0) + p.value);
  const total = [...by.values()].reduce((a, b) => a + b, 0);
  if (by.size < 2 || total <= 0) return null;
  return [...by]
    .map(([format, v]) => ({ format, share: Math.round((v / total) * 1000) / 10 }))
    .sort((a, b) => b.share - a.share);
}
