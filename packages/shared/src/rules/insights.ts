/* (R2, owner decision 2026-12-22) The business's own insights, read in the customer's own browser at the same human pace
   as trend reading (R1). Pure: the API, the engine, the extension, the mock and the tests share these rules.

   - Whose: only the workspace's OWN connected account on each platform that declares `browser.insights` in the
     registry, and only through a browser whose last account scan has that account (never another account).
   - When: each account at most once every INSIGHTS_DEFAULTS.refreshMs (about every two days; insights are 28/30-day
     numbers), inside the same reading hours, gaps, daily page budget, one-job-at-a-time and stops as trend reads (one
     reading budget per platform for both kinds; one stop per platform for both kinds).
   - What: aggregate numbers only (reach, engaged, followers and their change, profile visits, when followers are
     online, the content-type split, the account's own top posts with their numbers). Never names, pictures or any data
     of individual followers, viewers or commenters.
   - Use: stored as the business's own results "from your browser" with the read's date; the hours followers are online
     are moved into the workspace's time zone and weigh into the best-time grid (own post results weigh more); the
     content-type split and the online hours become insights (ESTIMATED) that research, the plan and the learning loop
     read like every other insight. Worth trying, never a promise of reach. */
import { registry } from "../platforms/registry";
import type { PlatformId } from "../platforms/types";
import type { InsightsData, InsightPost } from "./browser-protocol";
import { INSIGHTS_HARD, isPlatformUrl, type BrowserPlatform } from "./browser-protocol";
import { instantToWallTime, wallTimeToInstant } from "./format";
import { inReadingHours, type TrendPace } from "./trends";
import { toScores } from "./insights-page";
import { BRAND } from "../brand";

export { countOf, dayOf, daysFromPoints, formatShares, hourOf, hoursFromPoints, insightField, INSIGHT_LABELS, isActiveTimesLabel, isFormatSplitLabel, periodDaysOf, signedCountOf, splitFormatOf, toScores } from "./insights-page";

/* ---------- which accounts ---------- */

/** The platforms that can read their own insights in the browser, in registry order. */
export function insightsPlatforms(): PlatformId[] {
  return registry
    .list({ statuses: ["enabled", "beta"] })
    .filter((m) => (m.routes ?? []).includes("browser") && !!m.browser?.insights)
    .map((m) => m.id);
}

/* ---------- pace ---------- */

export const INSIGHTS_DEFAULTS = {
  /** An account's insights are read again after this long (about every two days: they are 28/30-day numbers). The
   *  last try counts, done or not, so a page that keeps failing is never hammered. */
  refreshMs: 46 * 3600_000,
  /** TREND_FAST (dev tests only): read again after 10 minutes. */
  fastRefreshMs: 10 * 60_000,
  /** Pages one insights job may open (the driver uses what it needs: e.g. insights + audience + profile + 2 posts). */
  pagesPerJob: 5,
  /** A snapshot older than this no longer shapes best times or insights. */
  freshMs: 30 * 24 * 3600_000,
  /** Snapshots are kept this long (the followers trend on Analytics). */
  keepMs: 120 * 24 * 3600_000,
  /** The audience's online hours weigh this much in the best-time grid next to the business's own post results. */
  audienceWeight: 0.4,
} as const;

export const refreshMsOf = (fast: boolean) => (fast ? INSIGHTS_DEFAULTS.fastRefreshMs : INSIGHTS_DEFAULTS.refreshMs);

export type InsightsWait = "off" | "no_account" | "not_in_browser" | "done" | "open_job" | "hours" | "publish_soon" | "offline" | "gap" | "limit" | "stopped";

export type InsightsTarget = {
  platform: PlatformId;
  /** The workspace's social account id (ours) and the platform's id for it. */
  accountId: string;
  externalId: string;
  /** The last insights job for this platform that a browser finished or failed (ms), or null. */
  lastAttemptAt: number | null;
  /** An online browser of the workspace has this account in its last scan. */
  inBrowser: boolean;
};

export type InsightsPlanInput = {
  now: number;
  hour: number;
  on: boolean;
  targets: InsightsTarget[];
  stopped: readonly string[];
  /** Reading pages (trends + insights) today per platform. */
  pagesToday: Readonly<Record<string, number>>;
  pace: TrendPace;
  refreshMs: number;
  nextAt: number | null;
  openJob: boolean;
  publishSoon: boolean;
  browserOnline: boolean;
};
export type InsightsPlan = { read: InsightsTarget; maxPages: number } | { wait: InsightsWait };

/** The next insights read, or why not now: the account read longest ago first; a stopped platform, one at its daily
 *  page budget, or one whose account no online browser has is skipped. */
export function planNextInsights(i: InsightsPlanInput): InsightsPlan {
  if (!i.on) return { wait: "off" };
  if (!i.targets.length) return { wait: "no_account" };
  const due = i.targets.filter((t) => t.lastAttemptAt === null || i.now - t.lastAttemptAt >= i.refreshMs);
  if (!due.length) return { wait: "done" };
  if (i.openJob) return { wait: "open_job" };
  if (!inReadingHours(i.hour, i.pace.hours)) return { wait: "hours" };
  if (i.publishSoon) return { wait: "publish_soon" };
  if (!i.browserOnline) return { wait: "offline" };
  if (i.nextAt !== null && i.now < i.nextAt) return { wait: "gap" };
  const live = due.filter((t) => !i.stopped.includes(t.platform));
  if (!live.length) return { wait: "stopped" };
  const room = (p: string) => i.pace.dailyPages - (i.pagesToday[p] ?? 0);
  const roomy = live.filter((t) => room(t.platform) >= 1);
  if (!roomy.length) return { wait: "limit" };
  const ok = roomy.filter((t) => t.inBrowser);
  if (!ok.length) return { wait: "not_in_browser" };
  ok.sort((a, b) => (a.lastAttemptAt ?? -1) - (b.lastAttemptAt ?? -1) || a.platform.localeCompare(b.platform));
  const t = ok[0];
  return { read: t, maxPages: Math.max(1, Math.min(INSIGHTS_DEFAULTS.pagesPerJob, room(t.platform), INSIGHTS_HARD.pagesPerJob)) };
}

/** When an account is read next (ms), from its last try and the planner's gap; null when it has never been read. */
export function nextReadAt(lastAttemptAt: number | null, refreshMs: number, nextAt: number | null): number | null {
  if (lastAttemptAt === null) return nextAt;
  return Math.max(lastAttemptAt + refreshMs, nextAt ?? 0);
}

/** (R2 fix) The earliest time a planned read can really happen, for Settings' "Next read": not before now, not today
 *  when today's page budget is used up (from the next day's reading hours in the workspace's time zone), and inside
 *  the reading hours. Wall-clock arithmetic on the workspace's zone, never a fixed country. */
export function nextReadingTime(candidate: number, o: { now: number; tz: string; hours: readonly [number, number]; limitReached: boolean }): number {
  const wallDay = (ms: number) => instantToWallTime(ms, o.tz).slice(0, 10);
  const plusDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  const at = (day: string, hour: number) => wallTimeToInstant(`${day}T${String(Math.min(hour, 23)).padStart(2, "0")}:00`, o.tz).getTime();
  let t = Math.max(candidate, o.now);
  if (o.limitReached) t = Math.max(t, at(plusDays(wallDay(o.now), 1), o.hours[0]));
  if (o.hours[0] <= 0 && o.hours[1] >= 24) return t;
  const hour = Number(instantToWallTime(t, o.tz).slice(11, 13));
  if (hour < o.hours[0]) return at(wallDay(t), o.hours[0]);
  if (hour >= o.hours[1]) return at(plusDays(wallDay(t), 1), o.hours[0]);
  return t;
}

/* ---------- what is kept ---------- */

/** An answer as kept: the top posts must be on the job's own platform (else dropped), numbers whole, at most
 *  INSIGHTS_HARD.topPosts posts, most reach (or views, or interactions) first. */
export function cleanInsights(d: InsightsData, platform: BrowserPlatform): InsightsData {
  const n = (x: number | undefined) => (typeof x === "number" && Number.isFinite(x) ? Math.round(x) : undefined);
  const weight = (p: InsightPost) => p.reach ?? p.views ?? (p.likes ?? 0) + (p.comments ?? 0) + (p.shares ?? 0);
  const posts = (d.topPosts ?? [])
    .filter((p) => isPlatformUrl(p.url, platform))
    .filter((p, i, all) => all.findIndex((q) => q.url === p.url) === i)
    .sort((a, b) => weight(b) - weight(a))
    .slice(0, INSIGHTS_HARD.topPosts);
  const out: InsightsData = { pages: d.pages, sources: [...new Set(d.sources)] };
  if (d.periodDays) out.periodDays = d.periodDays;
  for (const k of ["reach", "engaged", "followers", "followersChange", "profileVisits"] as const) {
    const v = n(d[k]);
    if (v !== undefined) out[k] = v;
  }
  if (d.activeHours) out.activeHours = d.activeHours;
  if (d.formats?.length) out.formats = d.formats;
  if (posts.length) out.topPosts = posts;
  if (d.notes?.length) out.notes = [...new Set(d.notes)];
  return out;
}

/** Whether an answer holds anything worth storing. */
export const hasNumbers = (d: InsightsData) => !!d.notes?.includes("few_followers") || d.reach !== undefined || d.followers !== undefined || d.engaged !== undefined || !!d.activeHours || !!d.formats?.length || !!d.topPosts?.length;

/* ---------- time zones ---------- */

/** Minutes a time zone is ahead of UTC at an instant. */
export function offsetMinutes(tz: string, at: Date): number {
  try {
    const wall = instantToWallTime(at, tz);
    return Math.round((Date.parse(`${wall}:00Z`) - Math.floor(at.getTime() / 60_000) * 60_000) / 60_000);
  } catch {
    return 0;
  }
}

/** The platform's hourly chart (in the browser's time zone) moved into the workspace's time zone. Half-hour zones round
 *  to the nearest hour. */
export function shiftHours(hours: readonly number[], fromTz: string, toTz: string, at: Date): number[] {
  const diff = Math.round((offsetMinutes(toTz, at) - offsetMinutes(fromTz, at)) / 60);
  return Array.from({ length: 24 }, (_, h) => hours[(((h - diff) % 24) + 24) % 24] ?? 0);
}

/* ---------- best time ---------- */

/** A 7 × 24 grid (Monday first, 0–100) from the hours followers are online, each day weighted by its own score when
 *  the platform shows days (a quiet day still counts half). */
export function audienceGrid(hours: readonly number[], days?: readonly number[] | null): number[][] | null {
  if (hours.length !== 24) return null;
  const raw = Array.from({ length: 7 }, (_, d) => hours.map((v) => v * (days?.length === 7 ? 0.5 + (0.5 * (days[d] ?? 0)) / 100 : 1)));
  const flat = toScores(raw.flat());
  if (!flat) return null;
  return Array.from({ length: 7 }, (_, d) => flat.slice(d * 24, d * 24 + 24));
}

/** The planning grid per platform: the business's own post results and its audience's online hours together (own
 *  results weigh more, `INSIGHTS_DEFAULTS.audienceWeight` for the audience); a platform with only one of them uses it
 *  alone. Never a fixed hour: both come from this business's own numbers. */
export function blendGrids(own: Readonly<Record<string, number[][]>>, audience: Readonly<Record<string, number[][]>>, weight: number = INSIGHTS_DEFAULTS.audienceWeight): Record<string, number[][]> {
  const out: Record<string, number[][]> = { ...own };
  for (const [p, a] of Object.entries(audience)) {
    const o = own[p];
    out[p] = o ? o.map((row, d) => row.map((v, h) => Math.round((1 - weight) * v + weight * (a[d]?.[h] ?? 0)))) : a.map((row) => [...row]);
  }
  return out;
}

/** The best 3-hour window of the day (the highest sum, the earliest on a tie): its first and last hour. */
export function peakWindow(hours: readonly number[], width = 3): { from: number; to: number } | null {
  if (hours.length !== 24 || !hours.some((v) => v > 0)) return null;
  let best = 0;
  let bestSum = -1;
  for (let h = 0; h < 24; h++) {
    let s = 0;
    for (let k = 0; k < width; k++) s += hours[(h + k) % 24];
    if (s > bestSum) {
      bestSum = s;
      best = h;
    }
  }
  return { from: best, to: (best + width - 1) % 24 };
}

/** The busiest days (score 85+, at most 3, Monday first), when the platform shows days. */
export function busyDays(days: readonly number[] | null | undefined): number[] {
  if (!days || days.length !== 7) return [];
  const top = days.map((v, d) => ({ d, v })).filter((x) => x.v >= 85).sort((a, b) => b.v - a.v).slice(0, 3);
  return top.length === 7 ? [] : top.map((x) => x.d).sort((a, b) => a - b);
}

/* ---------- insights for planning, research and learning ---------- */

export type AudienceSnapshot = {
  platform: string;
  readAt: Date;
  periodDays: number | null;
  /** Workspace time zone. */
  hours: number[] | null;
  days: number[] | null;
  formats: { format: string; share: number }[];
};
export type AudienceFmt = { hour: (h: number) => string; day: (d: number) => string; date: (at: Date) => string; number: (n: number) => string };

const pname = (p: string) => (registry.has(p) ? registry.manifest(p as PlatformId).name : p);
const FORMAT_PLURAL: Record<string, string> = { reel: "Reels", image: "Photo posts", carousel: "Carousels", video: "Videos", text: "Text posts", story: "Stories" };
const PLANNABLE = new Set(["reel", "image", "carousel", "video", "text"]);
const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

/** "around 19:00–21:00" (+ " on Tuesday, Wednesday and Thursday") from the workspace-time hours. */
export function onlineText(hours: readonly number[], days: readonly number[] | null | undefined, fmt: Pick<AudienceFmt, "hour" | "day">): string | null {
  const w = peakWindow(hours);
  if (!w) return null;
  const d = busyDays(days);
  return `around ${fmt.hour(w.from)}–${fmt.hour(w.to)}${d.length ? ` on ${list(d.map(fmt.day))}` : ""}`;
}

/** The insights (ESTIMATED: what the platform's own chart shows, read from the page) that research, the plan and the
 *  learning loop read: when the followers are online, and a content type that clearly leads. One per kind and platform,
 *  from the newest fresh snapshot. */
export function audienceInsights(snaps: readonly AudienceSnapshot[], now: Date, fmt: AudienceFmt): { key: string; label: "estimated"; title: string; evidence: string; change: string }[] {
  const out: { key: string; label: "estimated"; title: string; evidence: string; change: string }[] = [];
  const newest = new Map<string, AudienceSnapshot>();
  for (const s of [...snaps].sort((a, b) => b.readAt.getTime() - a.readAt.getTime())) if (!newest.has(s.platform) && now.getTime() - s.readAt.getTime() <= INSIGHTS_DEFAULTS.freshMs) newest.set(s.platform, s);
  for (const [p, s] of newest) {
    const name = pname(p);
    const from = `From your browser: ${name} insights, read ${fmt.date(s.readAt)}${s.periodDays ? ` (last ${fmt.number(s.periodDays)} days)` : ""}`;
    const w = s.hours ? peakWindow(s.hours) : null;
    if (s.hours && w) {
      out.push({ key: `audience:hours:${p}`, label: "estimated", title: `Your ${name} followers are online most ${onlineText(s.hours, s.days, fmt)}`, evidence: from, change: `Suggest ${fmt.hour(w.from)}–${fmt.hour(w.to)} first when scheduling ${name} posts` });
    }
    const top = [...s.formats].filter((f) => PLANNABLE.has(f.format)).sort((a, b) => b.share - a.share)[0];
    if (top && s.formats.length >= 2 && top.share >= 40) {
      const words = FORMAT_PLURAL[top.format] ?? top.format;
      out.push({ key: `audience:format:${p}:${top.format}`, label: "estimated", title: `${words} bring ${fmt.number(Math.round(top.share))}% of your ${name} reach`, evidence: `${from}: ${s.formats.map((f) => `${FORMAT_PLURAL[f.format] ?? f.format} ${fmt.number(Math.round(f.share))}%`).join(", ")}`, change: `Suggest more ${words.toLowerCase()} for ${name} when planning` });
    }
  }
  return out;
}

/* ---------- texts ---------- */

export type InsightsTexts = typeof en;
const en = {
  title: "Your page's insights",
  intro: `${BRAND.name} reads your own Page's and account's insights in your browser about every two days: reach, followers, when your followers are online and your top posts. Slowly, like a person, at the same pace as trend reading. Only totals about your own account, never anything about a follower.`,
  on: "Read my insights in my browser",
  offNote: "Insights reading is off. Best times come from your posts' own results.",
  lastRead: "Last read",
  nextRead: "Next read",
  never: "Not yet",
  noAccount: "Connect your Page or account in Accounts first.",
  fromBrowser: "From your browser",
  audienceTitle: "Your audience",
  audienceSub: "From your own insights, read in your browser. Best times weigh these hours in; worth trying, never a promise of reach.",
  onlineMost: "Your audience is online most {when}",
  followers: "Followers",
  reach: "Reach",
  engaged: "Engaged",
  change: "{n} in the period",
  topPosts: "Top posts",
  formats: "By content type",
  read: "Read {date}",
  period: "last {n} days",
  noInsights: "No insights read yet. Turn on insights reading in Settings → Trend reading.",
  viewers: "Viewers",
  fewFollowers: "Not enough followers yet for audience data. {platform} shows it from 100 followers.",
  noOnlineHours: "{platform} doesn't show when your followers are online, so best times come from your own posts' results.",
  bestSlotsMixed: "From your posts' results and your followers' online hours (read in your browser)",
  bestSlotsAudience: "From your followers' online hours (read in your browser)",
  stopNotice: "Reading your insights stopped on {platform}: the page showed a checkpoint, a warning or a login page. Check {platform} in your browser, then resume it in Settings → Trend reading.",
  waits: {
    off: "Insights reading is off.",
    no_account: "Connect your Page or account first.",
    not_in_browser: "Waiting for a browser that has your account. Look for your Pages again in Accounts.",
    done: "Read recently. The next read comes in about two days.",
    open_job: "Reading now.",
    hours: "Reading waits for daytime in your time zone.",
    publish_soon: "Waiting: a post goes out soon.",
    offline: "Waiting for your browser.",
    gap: "Next read later today.",
    limit: "Today's page limit is reached. More tomorrow.",
    stopped: "Stopped. Resume it above.",
  } satisfies Record<InsightsWait, string>,
};
const ALL: Record<string, InsightsTexts> = { en };
export function insightsTexts(lang?: string | null): InsightsTexts {
  return ALL[(lang ?? "en").toLowerCase().split(/[-_]/)[0]] ?? en;
}
export const insightsStopNoticeText = (platform: string, lang?: string | null) => insightsTexts(lang).stopNotice.replace(/\{platform\}/g, pname(platform));

/** (R3) An insight made from the page's own insights read in the customer's browser (`audience:*`): research shows it
 *  "from your browser" and it is ESTIMATED at most. */
export const isBrowserInsightKey = (key: string | null | undefined): boolean => !!key && key.startsWith("audience:");
