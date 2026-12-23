/* (R2) What the insights drivers share (inside the platform's page). Read only, like trend reads: they open pages and
   look; they never click, type, follow or write anything. They read the business's OWN account's totals only: a label
   ("Accounts reached", "Followers", …) and the number next to it, the "most active times" chart, the content-type
   split, and their own posts' numbers. Never a follower's or viewer's name, picture or anything about one person.

   Insights pages are heavy and Meta changes them often, so every reader here is defensive: several label spellings
   (shared/rules/insights-page.ts), aria-labels first, then visible text, then chart bars; a reader that finds nothing
   returns nothing (the page is "unread", never guessed). Only a job where no page gave any number fails (`ui_changed`),
   which never stops reading on the platform. */
import { cardRest, cardTotalOf, countOf, dayOf, daysFromPoints, formatShares, hourOf, hoursFromPoints, insightField, isActiveTimesLabel, isFormatSplitLabel, periodDaysOf, signedCountOf, splitFormatOf, type InsightField, type SplitFormat } from "@contentbee/shared/rules/insights-page";
import { sleep, type DriverCtx } from "./common";

export type InsightsFormat = "image" | "carousel" | "video" | "reel" | "text";
export type OwnPost = { url: string; format: InsightsFormat; reach?: number; views?: number; likes?: number; comments?: number; shares?: number; postedAt?: string };
export type Source = "insights" | "audience" | "profile" | "posts";
/** What one step hands the next (kept by the service worker between pages). */
export type InsightsAcc = {
  pages: number;
  sources: Source[];
  periodDays?: number;
  reach?: number;
  engaged?: number;
  followers?: number;
  followersChange?: number;
  profileVisits?: number;
  activeHours?: { tz: string; hours: number[]; days?: number[] };
  formats?: { format: SplitFormat; share: number }[];
  topPosts?: OwnPost[];
  /** (R2 fix) `viewers`: reach is the viewers count; `few_followers`: no audience data yet (a normal outcome). */
  notes?: ("viewers" | "few_followers")[];
  /** Pages still to open (own post links). */
  queue?: string[];
  /** The next fixed page after the post queue. */
  then?: { url: string; action: string } | null;
};
export type InsightsBody = { platform: "facebook" | "instagram"; account: { id: string; name: string; handle: string; assetId?: string }; maxPages: number };

const clean = (s: string | null | undefined) => (s ?? "").replace(/[\u200b-\u200d\ufeff]/g, "").replace(/[\s\u00a0\u202f]+/g, " ").trim();

/** Short text elements that may be a label (a heading, a card title, a cell): their whole text is at most 40 chars. */
function labelElements(root: ParentNode): HTMLElement[] {
  // near-leaf elements only (a label is a leaf or wraps one or two): reading every big container's text would be slow
  // on Business Suite's huge pages
  return [...root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6, [role="heading"], dt, th, span, div, p, label, a')].filter((el) => {
    if (el.childElementCount > 2) return false;
    const t = clean(el.textContent);
    return t.length > 1 && t.length <= 40;
  });
}

/** The value next to a label: the first number after the label in the smallest container (≤ 3 levels up, text ≤ 140
 *  chars) that has one; signed for the followers' change. */
function valueNear(label: HTMLElement, signed: boolean): number | null {
  let el: HTMLElement | null = label.parentElement;
  for (let i = 0; i < 3 && el; i++, el = el.parentElement) {
    const all = clean(el.textContent);
    if (all.length > 140) break;
    // only the text that comes after the label inside this container (never a number before it: another card's)
    const r = document.createRange();
    r.setStartAfter(label);
    r.setEnd(el, el.childNodes.length);
    // the first standalone number after filler words ("Lifetime", "Export"); never "38 100%" read as one number
    const v = cardTotalOf(textWithGaps(r.cloneContents()), signed);
    if (v !== null) return v;
  }
  return null;
}

/** The labelled totals of a page: aria-labels like "Accounts reached: 1,234" first, then a label and the number next
 *  to it. The first value of each field wins (cards come before charts and tables on these pages). */
export function labeledNumbers(root: ParentNode = document): Partial<Record<InsightField, number>> {
  const out: Partial<Record<InsightField, number>> = {};
  for (const el of root.querySelectorAll<HTMLElement>("[aria-label]")) {
    const m = /^(.{2,40}?)\s*[:,]\s*([+\-−–]?\d[\d.,\s]*[KMB]?)$/i.exec(clean(el.getAttribute("aria-label")));
    const f = m ? insightField(m[1]) : null;
    if (f && out[f] === undefined) {
      const v = f === "followersChange" ? signedCountOf(m![2]) : countOf(m![2]);
      if (v !== null) out[f] = v;
    }
  }
  for (const el of labelElements(root)) {
    const text = clean(el.textContent);
    const f = insightField(text);
    if (!f || out[f] !== undefined) continue;
    // the label must be the element's own words, not a value that happens to contain them
    const v = valueNear(el, f === "followersChange");
    if (v !== null) out[f] = v;
  }
  return out;
}

/** (R2 fix, live Business Suite 2026-12-23) Metric cards: a heading (`[role="heading"]`, e.g. `span[role=heading]
 *  [aria-level=3]` "Viewers") whose own box holds only the label and an "Export" button; the total sits further down
 *  in the card, followed by a percent, the chart's axis labels, dates and unix timestamps. From each known heading
 *  walk up (≤ 8 levels) to the first box whose text right after the heading starts with a number, and take only that
 *  first number. Returns the fields found and the label each came from (lower case). */
export function cardNumbers(root: ParentNode = document): { fields: Partial<Record<InsightField, number>>; labels: Partial<Record<InsightField, string>> } {
  const fields: Partial<Record<InsightField, number>> = {};
  const labels: Partial<Record<InsightField, string>> = {};
  for (const h of root.querySelectorAll<HTMLElement>('[role="heading"], h1, h2, h3, h4, h5, h6')) {
    if (h.childElementCount > 2) continue;
    const text = clean(h.textContent);
    const f = insightField(text);
    if (!f || fields[f] !== undefined) continue;
    let box: HTMLElement | null = h.parentElement;
    for (let i = 0; i < 8 && box; i++, box = box.parentElement) {
      const r = document.createRange();
      r.setStartAfter(h);
      r.setEnd(box, box.childNodes.length);
      // a space between elements' texts (textContent glues "Export" and "38" together)
      const rest = textWithGaps(r.cloneContents()).slice(0, 200);
      // only the label's own box so far (" Export"): go up to the card
      if (!cardRest(rest)) continue;
      const v = cardTotalOf(rest, f === "followersChange");
      if (v !== null) {
        fields[f] = v;
        labels[f] = text.toLowerCase();
      }
      break;
    }
  }
  return { fields, labels };
}

/** A fragment's text with a space between block and inline elements (like innerText, without layout). */
function textWithGaps(n: Node): string {
  const parts: string[] = [];
  const walk = (x: Node) => {
    if (x.nodeType === Node.TEXT_NODE) parts.push(x.nodeValue ?? "");
    else {
      parts.push(" ");
      x.childNodes.forEach(walk);
      parts.push(" ");
    }
  };
  walk(n);
  return parts.join("").replace(/[\s\u00a0\u202f]+/g, " ").trim();
}

/** The period the page says ("Last 28 days"), from short texts only. */
export function periodOnPage(root: ParentNode = document): number | null {
  for (const el of root.querySelectorAll<HTMLElement>('[role="button"], button, span, div, [aria-label]')) {
    const t = clean(el.getAttribute("aria-label") || el.textContent);
    if (t.length > 80) continue;
    const d = periodDaysOf(t);
    if (d) return d;
  }
  return null;
}

/** The container of a heading: the nearest ancestor (≤ 6 levels) that holds at least `min` elements `has` accepts. */
function sectionOf(heading: HTMLElement, has: (el: HTMLElement) => boolean, min: number): HTMLElement | null {
  let el: HTMLElement | null = heading.parentElement;
  for (let i = 0; i < 6 && el; i++, el = el.parentElement) if ([...el.querySelectorAll<HTMLElement>("*")].filter(has).length >= min) return el;
  return null;
}

const hourLabelEl = (el: HTMLElement) => el.children.length === 0 && hourOf(clean(el.textContent)) !== null;

/** A bar's size: an SVG rect's height, else an inline style height (px or %), else its client height. */
function barSize(el: Element): number {
  if (el instanceof SVGRectElement) return Number.parseFloat(el.getAttribute("height") ?? "0") || 0;
  const h = (el as HTMLElement).style?.height ?? "";
  const n = Number.parseFloat(h);
  if (Number.isFinite(n) && n > 0) return n;
  return (el as HTMLElement).clientHeight || 0;
}

/** When the followers are online: the "Most active times" chart, read from (1) aria-labels of its bars ("9 PM: 1,234",
 *  "Tuesday 9 PM, 1,234"), (2) a table of hours and values, or (3) its bars against its hour axis. Hours in the
 *  browser's time zone, which is sent with them (the server moves them into the workspace's). null = not found. */
export function activeHoursOnPage(root: ParentNode = document): { tz: string; hours: number[]; days?: number[] } | null {
  const heading = [...root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, [role="heading"], span, div')].find((el) => el.childElementCount <= 2 && clean(el.textContent).length <= 50 && isActiveTimesLabel(clean(el.textContent)));
  if (!heading) return null;
  const section = sectionOf(heading, (el) => hourLabelEl(el) || /\d/.test(el.getAttribute("aria-label") ?? ""), 3);
  if (!section) return null;
  const tz = (() => {
    try {
      const z = Intl.DateTimeFormat().resolvedOptions().timeZone;
      return /^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){0,2}$|^UTC$/.test(z) ? z : null;
    } catch {
      return null;
    }
  })();
  if (!tz) return null;
  // (1) aria-labels
  const points: { hour: number; value: number }[] = [];
  const dayPoints = new Map<number, number>();
  for (const el of section.querySelectorAll<HTMLElement>("[aria-label]")) {
    const m = /^(?:([A-Za-z]{2,9}),?\s+)?(\d{1,2}(?::00)?\s*(?:[ap]\.?m?\.?)?)\s*[:,–-]\s*([\d.,]+\s*[KMB]?)%?$/i.exec(clean(el.getAttribute("aria-label")));
    const h = m ? hourOf(m[2]) : null;
    const v = m ? countOf(m[3]) : null;
    if (h === null || v === null) continue;
    points.push({ hour: h, value: v });
    const d = m![1] ? dayOf(m![1]) : null;
    if (d !== null) dayPoints.set(d, (dayPoints.get(d) ?? 0) + v);
  }
  // (2) a table
  if (points.length < 3)
    for (const row of section.querySelectorAll("tr")) {
      const cells = [...row.querySelectorAll("th, td")].map((c) => clean(c.textContent));
      const h = cells.length >= 2 ? hourOf(cells[0]) : null;
      const v = cells.length >= 2 ? countOf(cells[1]) : null;
      if (h !== null && v !== null) points.push({ hour: h, value: v });
    }
  // (3) bars against the hour axis
  if (points.length < 3) {
    const labels = [...section.querySelectorAll<HTMLElement>("*")].filter(hourLabelEl).map((el) => hourOf(clean(el.textContent))!);
    const bars = [...section.querySelectorAll('rect, [data-bar], [role="img"] > div, div[style*="height"]')].filter((b) => !(b as HTMLElement).textContent?.trim() && barSize(b) > 0);
    if (labels.length >= 3 && bars.length === labels.length) bars.forEach((b, i) => points.push({ hour: labels[i], value: barSize(b) }));
    else if (bars.length === 24) bars.forEach((b, i) => points.push({ hour: i, value: barSize(b) }));
    else if (labels.length >= 3 && bars.length > 0 && 24 % bars.length === 0) bars.forEach((b, i) => points.push({ hour: (i * 24) / bars.length, value: barSize(b) }));
  }
  const hours = hoursFromPoints(points);
  if (!hours) return null;
  const days = daysFromPoints([...dayPoints].map(([day, value]) => ({ day, value })));
  return { tz, hours, ...(days ? { days } : {}) };
}

/** The content-type split ("Reels 62%, Posts 28%, Stories 10%"), when the page shows one. */
export function formatSplitOnPage(root: ParentNode = document): { format: SplitFormat; share: number }[] | null {
  const heading = [...root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, [role="heading"], span, div')].find((el) => el.childElementCount <= 2 && clean(el.textContent).length <= 50 && isFormatSplitLabel(clean(el.textContent)));
  if (!heading) return null;
  const isType = (el: HTMLElement) => el.children.length === 0 && splitFormatOf(clean(el.textContent)) !== null;
  const section = sectionOf(heading, isType, 2);
  if (!section) return null;
  const points: { format: SplitFormat; value: number }[] = [];
  for (const el of [...section.querySelectorAll<HTMLElement>("*")].filter(isType)) {
    const t = clean(el.textContent);
    let p: HTMLElement | null = el;
    for (let i = 0; i < 3 && p; i++, p = p.parentElement) {
      const all = clean(p.textContent);
      if (all.length > 60) break;
      const m = new RegExp(`${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*[:·]?\\s*(\\d[\\d.,]*\\s?[KMB]?)\\s*%?`, "i").exec(all);
      if (m) {
        const v = countOf(m[1]);
        if (v !== null) points.push({ format: splitFormatOf(t)!, value: v });
        break;
      }
    }
  }
  return formatShares(points);
}

/** Waits up to `ms` for `get` to give something; null when it never does (an insights page that doesn't show a part is
 *  not an error by itself). Checks `stop` on every turn so a checkpoint still stops at once. */
export async function softWait<T>(get: () => T | null | undefined | false, ms: number, ctx: Pick<DriverCtx, "scale">, stop: () => void): Promise<T | null> {
  const until = Date.now() + Math.max(800, ms * ctx.scale);
  for (;;) {
    stop();
    const v = get();
    if (v) return v;
    if (Date.now() > until) return null;
    await sleep(200);
  }
}

/** Puts one page's numbers into the job's running answer (a value already read by an earlier page stays). */
export function merge(acc: InsightsAcc, part: Partial<Record<InsightField, number>> & { periodDays?: number | null }, source: Source): InsightsAcc {
  const next: InsightsAcc = { ...acc };
  let any = false;
  for (const k of ["reach", "engaged", "followers", "followersChange", "profileVisits"] as const) {
    const v = part[k];
    if (typeof v === "number" && next[k] === undefined) {
      next[k] = v;
      any = true;
    }
  }
  if (part.periodDays && !next.periodDays) next.periodDays = part.periodDays;
  if (any && !next.sources.includes(source)) next.sources = [...next.sources, source];
  return next;
}

/** The job's answer: only the fields the protocol allows. */
export function answer(acc: InsightsAcc): Record<string, unknown> {
  const { queue: _q, then: _t, ...rest } = acc;
  const out: Record<string, unknown> = { pages: rest.pages, sources: rest.sources };
  for (const k of ["periodDays", "reach", "engaged", "followers", "followersChange", "profileVisits", "activeHours", "formats"] as const) if (rest[k] !== undefined) out[k] = rest[k];
  if (rest.topPosts?.length) out.topPosts = rest.topPosts.slice(0, 10);
  if (rest.notes?.length) out.notes = [...new Set(rest.notes)];
  return out;
}

export const anyNumbers = (a: InsightsAcc) => !!a.notes?.includes("few_followers") || a.reach !== undefined || a.followers !== undefined || a.engaged !== undefined || !!a.activeHours || !!a.formats?.length || !!a.topPosts?.length;
