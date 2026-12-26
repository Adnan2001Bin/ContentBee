/* (R1, owner decision 2026-12-22) Platform trend signals read in the customer's own browser, at a human pace. Pure:
   the API, the engine, the extension, the mock and the tests share these rules.

   - Picks: 2–5 competitors (platform + handle) and 5–10 niche hashtags per workspace (the AI suggests, the owner
     confirms). Which platforms can read what comes from the registry (`manifest.browser.trends`).
   - Targets: one per hashtag on each platform that reads hashtags, one Explore per platform that has it, one per
     competitor. A target is due when it wasn't read in the last TREND_DEFAULTS.refreshMs (a rolling week), so reads
     spread over the week and a gathering missed while no browser was online simply runs when one comes back (each due
     target once: bounded catch-up, still paced).
   - Human pace: a few pages per job with random pauses (seconds to about a minute), a random gap of most of an hour to
     a few hours between jobs, reading hours only (08–22 local), a daily page limit per platform, one job at a time,
     never close to a browser post, and a full stop on any checkpoint/warning/login wall/block until the owner resumes.
   - Only numbers and short public text are kept (cleanTrendItem): never who liked or commented, never comment text,
     never other people's profile data. */
import { registry } from "../platforms/registry";
import type { PlatformId, TrendReadKind } from "../platforms/types";
import { TREND_HARD, type ErrorCode, type TrendItem, type TrendKind } from "./browser-protocol";
import { cleanSnippet, cleanSound, hashtagsIn, normalizeHashtag } from "./trend-page";
import { BRAND } from "../brand";

export { cleanSnippet, cleanSound, hashtagsIn, hookOf, normalizeHashtag, PAGE_LIMITS, STOP_SIGNS, stopSign, stripMentions } from "./trend-page";

/* ---------- picks ---------- */

export const PICK_LIMITS = { competitors: { min: 2, max: 5 }, hashtags: { min: 5, max: 10 } } as const;

export type TrendCompetitor = { platform: PlatformId; handle: string };
export type TrendPicks = { competitors: TrendCompetitor[]; hashtags: string[] };
export const EMPTY_PICKS: TrendPicks = { competitors: [], hashtags: [] };

/** A handle as stored: from "@name", "name" or a profile link on the platform; letters, digits, "_", "." and "-".
 *  "" = not one. */
export function normalizeHandle(raw: string): string {
  let s = raw.trim();
  const url = /^https?:\/\//i.test(s) ? s : /^(www\.|m\.)?(facebook|instagram)\.com\//i.test(s) ? `https://${s}` : "";
  if (url) {
    try {
      const u = new URL(url);
      s = u.pathname.split("/").filter(Boolean)[0] ?? "";
    } catch {
      return "";
    }
  }
  s = s.replace(/^@+/, "");
  if (!s || s.length > 60 || !/^[\p{L}\p{M}\p{N}_.-]+$/u.test(s) || /^(p|reel|reels|explore|stories|profile\.php|pages|groups|watch)$/i.test(s)) return "";
  return s;
}

/** The platforms that can read one kind of trend page, in registry order (enabled or beta plug-ins with the browser
 *  route that declare it). */
export function trendPlatforms(kind?: TrendReadKind): PlatformId[] {
  return registry
    .list({ statuses: ["enabled", "beta"] })
    .filter((m) => (m.routes ?? []).includes("browser") && (m.browser?.trends ?? []).length > 0 && (!kind || (m.browser?.trends ?? []).includes(kind)))
    .map((m) => m.id);
}

export type PicksCheck = { picks: TrendPicks; problems: string[] };

/** Cleans picks (duplicates and unreadable entries dropped, platforms that can't read competitors dropped) and says
 *  what is missing or too much. `forOn`: the counts must be in range for reading to be on. */
export function checkPicks(raw: { competitors?: { platform: string; handle: string }[]; hashtags?: string[] }, forOn = false): PicksCheck {
  const t = trendTexts();
  const problems: string[] = [];
  const can = new Set<string>(trendPlatforms("competitor"));
  const hashtags = [...new Set((raw.hashtags ?? []).map(normalizeHashtag).filter(Boolean))];
  const seen = new Set<string>();
  const competitors: TrendCompetitor[] = [];
  for (const c of raw.competitors ?? []) {
    const handle = normalizeHandle(c.handle);
    if (!handle || !can.has(c.platform)) continue;
    const k = `${c.platform}:${handle.toLowerCase()}`;
    if (seen.has(k)) continue;
    seen.add(k);
    competitors.push({ platform: c.platform as PlatformId, handle });
  }
  if (hashtags.length > PICK_LIMITS.hashtags.max) problems.push(fill(t.tooManyHashtags, { n: PICK_LIMITS.hashtags.max }));
  if (competitors.length > PICK_LIMITS.competitors.max) problems.push(fill(t.tooManyCompetitors, { n: PICK_LIMITS.competitors.max }));
  if (forOn && hashtags.length < PICK_LIMITS.hashtags.min) problems.push(fill(t.fewHashtags, { n: PICK_LIMITS.hashtags.min }));
  if (forOn && competitors.length < PICK_LIMITS.competitors.min) problems.push(fill(t.fewCompetitors, { n: PICK_LIMITS.competitors.min }));
  return { picks: { hashtags, competitors }, problems };
}

/* ---------- targets ---------- */

export type TrendTarget = { key: string; platform: PlatformId; kind: TrendKind; value: string };
export const targetKey = (platform: string, kind: string, value: string) => `${platform}:${kind}:${value.toLowerCase()}`;

/** Every page to read for these picks: each hashtag on every platform that reads hashtags, Explore once per platform
 *  that has it (only when there are hashtags: it is the niche's view), each competitor on its platform. */
export function trendTargets(picks: TrendPicks): TrendTarget[] {
  const out: TrendTarget[] = [];
  const add = (platform: PlatformId, kind: TrendKind, value: string) => out.push({ key: targetKey(platform, kind, value), platform, kind, value });
  for (const p of trendPlatforms("hashtag")) for (const h of picks.hashtags) add(p, "hashtag", h);
  if (picks.hashtags.length) for (const p of trendPlatforms("explore")) add(p, "explore", "explore");
  const can = new Set<string>(trendPlatforms("competitor"));
  for (const c of picks.competitors) if (can.has(c.platform)) add(c.platform, "competitor", c.handle);
  return out;
}

/* ---------- pace ---------- */

/** The server's pace (the extension clamps it again to TREND_HARD). `dailyPages` is overridden by env
 *  TREND_DAILY_PAGES; the dev env TREND_FAST shortens pauses and gaps for a supervised test only. */
export const TREND_DEFAULTS = {
  dailyPages: 30,
  pagesPerJob: 4,
  pauseMinMs: 4_000,
  pauseMaxMs: 60_000,
  gapMinMs: 40 * 60_000,
  gapMaxMs: 150 * 60_000,
  /** Reading hours, local time of the workspace: [from, to). */
  hours: [8, 22] as const,
  /** No trend read this close before a browser post is due (publishing has priority). */
  publishGuardMs: 20 * 60_000,
  /** A trend job no browser took within this time expires (the planner makes a new one later). */
  pickupMs: 20 * 60_000,
  /** A target counts as read for this long (a rolling week). */
  refreshMs: 6 * 24 * 3600_000,
  /** The weekly research waits at most this long after its hour for this week's signals, then goes on. */
  researchWaitMs: 6 * 3600_000,
  /** Signals older than this are not shown or used. */
  keepMs: 35 * 24 * 3600_000,
} as const;

/** A dev-test pace (TREND_FAST): short pauses and gaps, same page limits and stops. Never the default. */
export const TREND_FAST = { pauseMinMs: 2_000, pauseMaxMs: 6_000, gapMinMs: 60_000, gapMaxMs: 120_000, hours: [0, 24] as readonly [number, number] } as const;

export type TrendPace = { dailyPages: number; pagesPerJob: number; pauseMinMs: number; pauseMaxMs: number; gapMinMs: number; gapMaxMs: number; hours: readonly [number, number] };

export function trendPace(o: { dailyPages?: number; fast?: boolean } = {}): TrendPace {
  const base = { ...TREND_DEFAULTS, ...(o.fast ? TREND_FAST : {}) };
  return { dailyPages: clampInt(o.dailyPages ?? base.dailyPages, 1, TREND_HARD.dailyPages), pagesPerJob: base.pagesPerJob, pauseMinMs: base.pauseMinMs, pauseMaxMs: base.pauseMaxMs, gapMinMs: base.gapMinMs, gapMaxMs: base.gapMaxMs, hours: base.hours };
}

const clampInt = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(n)));

/** A random pause between two pages: mostly a few seconds to tens of seconds, sometimes close to the maximum (a person
 *  who stops to look). `r` in [0, 1). Clamped to the extension's hard limits. */
export function pageGap(r: number, min: number, max: number): number {
  const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n));
  const lo = clamp(Math.min(min, max), TREND_HARD.pauseMinMs, TREND_HARD.pauseMaxMs);
  const hi = clamp(Math.max(min, max), lo, TREND_HARD.pauseMaxMs);
  const x = Math.min(0.999999, Math.max(0, r));
  return Math.round(lo + (hi - lo) * x * x);
}

/** The gap after a job before the next one (spread over hours). */
export function jobGap(r: number, pace: Pick<TrendPace, "gapMinMs" | "gapMaxMs">): number {
  const x = Math.min(0.999999, Math.max(0, r));
  return Math.round(pace.gapMinMs + (pace.gapMaxMs - pace.gapMinMs) * x);
}

export const inReadingHours = (hour: number, hours: readonly [number, number] = TREND_DEFAULTS.hours) => hour >= hours[0] && hour < hours[1];

export type PlanWait = "off" | "no_picks" | "hours" | "open_job" | "publish_soon" | "offline" | "gap" | "limit" | "stopped" | "done";
export type PlanInput = {
  now: number;
  /** The workspace's local hour now (0–23). */
  hour: number;
  on: boolean;
  targets: (TrendTarget & { lastReadAt: number | null })[];
  /** Platforms whose trend reading is stopped (a checkpoint or block, until the owner resumes). */
  stopped: readonly string[];
  /** Trend pages read today (the workspace's local day) per platform. */
  pagesToday: Readonly<Record<string, number>>;
  pace: TrendPace;
  /** The planner's own "not before" (the gap chosen after the last job), or null. */
  nextAt: number | null;
  openJob: boolean;
  publishSoon: boolean;
  browserOnline: boolean;
};
export type PlanResult = { read: TrendTarget; maxPages: number } | { wait: PlanWait };

/** The next trend read, or why not now. The stalest due target first; a platform that is stopped or at its daily
 *  limit is skipped (another platform may still read). */
export function planNextRead(i: PlanInput): PlanResult {
  if (!i.on) return { wait: "off" };
  if (!i.targets.length) return { wait: "no_picks" };
  const due = i.targets.filter((t) => t.lastReadAt === null || i.now - t.lastReadAt >= TREND_DEFAULTS.refreshMs);
  if (!due.length) return { wait: "done" };
  if (i.openJob) return { wait: "open_job" };
  if (!inReadingHours(i.hour, i.pace.hours)) return { wait: "hours" };
  if (i.publishSoon) return { wait: "publish_soon" };
  if (!i.browserOnline) return { wait: "offline" };
  if (i.nextAt !== null && i.now < i.nextAt) return { wait: "gap" };
  const live = due.filter((t) => !i.stopped.includes(t.platform));
  if (!live.length) return { wait: "stopped" };
  const room = (p: string) => i.pace.dailyPages - (i.pagesToday[p] ?? 0);
  const ok = live.filter((t) => room(t.platform) >= 1);
  if (!ok.length) return { wait: "limit" };
  ok.sort((a, b) => (a.lastReadAt ?? -1) - (b.lastReadAt ?? -1) || a.key.localeCompare(b.key));
  const t = ok[0];
  return { read: { key: t.key, platform: t.platform, kind: t.kind, value: t.value }, maxPages: Math.max(1, Math.min(i.pace.pagesPerJob, room(t.platform), TREND_HARD.pagesPerJob)) };
}

/** Targets still due this week (not read within the rolling week), on platforms that aren't stopped. */
export function pendingTargets(targets: readonly (TrendTarget & { lastReadAt: number | null })[], now: number, stopped: readonly string[]): number {
  return targets.filter((t) => !stopped.includes(t.platform) && (t.lastReadAt === null || now - t.lastReadAt >= TREND_DEFAULTS.refreshMs)).length;
}

/** (R0 → R1 catch-up) The weekly research waits for this week's signals only while reading is on, something is still
 *  due, and the wait is within its cap after the research's own time; then it goes on with what it has (never blocks). */
export function researchWaitsForSignals(o: { on: boolean; pending: number; now: number; dueAt: number; capMs?: number }): boolean {
  return o.on && o.pending > 0 && o.now < o.dueAt + (o.capMs ?? TREND_DEFAULTS.researchWaitMs);
}

/* ---------- stops ---------- */

/** The answers that stop trend reading for a platform until the owner resumes it. */
export const TREND_STOP_CODES = ["checkpoint", "blocked_by_platform", "not_logged_in"] as const satisfies readonly ErrorCode[];
export const isTrendStop = (code: string | null | undefined) => !!code && (TREND_STOP_CODES as readonly string[]).includes(code);

/* ---------- what is kept ---------- */

/** A post as kept: only the fields TrendItem allows, each cleaned. */
export function cleanTrendItem(i: { url: string; format: TrendItem["format"]; likes?: number | null; comments?: number | null; views?: number | null; caption?: string; snippet?: string; hashtags?: string[]; sound?: string | null; postedAt?: string | null }): TrendItem {
  const caption = i.caption ?? i.snippet ?? "";
  const num = (n: number | null | undefined) => (typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.round(n) : undefined);
  const out: TrendItem = { url: i.url, format: i.format, snippet: cleanSnippet(caption), hashtags: (i.hashtags?.length ? i.hashtags.map(normalizeHashtag).filter(Boolean) : hashtagsIn(caption)).slice(0, TREND_HARD.hashtags) };
  const likes = num(i.likes);
  const comments = num(i.comments);
  const views = num(i.views);
  if (likes !== undefined) out.likes = likes;
  if (comments !== undefined) out.comments = comments;
  if (views !== undefined) out.views = views;
  const sound = cleanSound(i.sound);
  if (sound) out.sound = sound;
  if (i.postedAt && !Number.isNaN(Date.parse(i.postedAt))) out.postedAt = new Date(i.postedAt).toISOString();
  return out;
}

/* ---------- signals for research ---------- */

/** One stored signal as research and the Research page see it. `readAt` is an ISO instant. */
export type TrendSignalRow = {
  id: string;
  platform: string;
  kind: TrendKind;
  target: string;
  url: string;
  format: string;
  likes: number | null;
  comments: number | null;
  views: number | null;
  snippet: string;
  hook: string;
  hashtags: string[];
  sound: string | null;
  readAt: string;
};

/** A group of signals from one page (a hashtag, Explore or a competitor) as research uses it. */
export type SignalGroup = {
  /** Stable id: platform:kind:target. */
  id: string;
  platform: string;
  kind: TrendKind;
  target: string;
  /** "#handmade on Instagram", "Instagram Explore", "@rival on Facebook". */
  title: string;
  posts: number;
  formats: { format: string; count: number }[];
  medianLikes: number | null;
  medianComments: number | null;
  medianViews: number | null;
  hooks: string[];
  sounds: string[];
  /** The newest read (ISO). */
  readAt: string;
  /** The page's own link on the platform (for the Why? drawer). */
  url: string;
};

const pname = (p: string) => (registry.has(p) ? registry.manifest(p as PlatformId).name : p);

export function targetTitle(platform: string, kind: TrendKind, target: string): string {
  if (kind === "hashtag") return `#${target} on ${pname(platform)}`;
  if (kind === "explore") return `${pname(platform)} Explore`;
  return `@${target} on ${pname(platform)}`;
}

/** The page a target is read from (shown as the source; the extension builds the same URLs). */
export function targetUrl(platform: string, kind: TrendKind, target: string): string {
  const home = registry.has(platform) ? (registry.manifest(platform as PlatformId).browser?.homeUrl ?? "") : "";
  if (!home) return "";
  if (kind === "hashtag") return `${home}explore/tags/${encodeURIComponent(target)}/`;
  if (kind === "explore") return `${home}explore/`;
  return `${home}${encodeURIComponent(target)}/`;
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

/** Groups signals by page, the most posts first (then the newest). */
export function signalGroups(rows: readonly TrendSignalRow[]): SignalGroup[] {
  const by = new Map<string, TrendSignalRow[]>();
  for (const r of rows) {
    const k = targetKey(r.platform, r.kind, r.target);
    by.set(k, [...(by.get(k) ?? []), r]);
  }
  const out: SignalGroup[] = [];
  for (const [id, xs] of by) {
    const f = new Map<string, number>();
    for (const x of xs) f.set(x.format, (f.get(x.format) ?? 0) + 1);
    const nums = (k: "likes" | "comments" | "views") => xs.map((x) => x[k]).filter((n): n is number => typeof n === "number");
    const first = xs[0];
    out.push({
      id,
      platform: first.platform,
      kind: first.kind,
      target: first.target,
      title: targetTitle(first.platform, first.kind, first.target),
      posts: xs.length,
      formats: [...f].map(([format, count]) => ({ format, count })).sort((a, b) => b.count - a.count || a.format.localeCompare(b.format)),
      medianLikes: median(nums("likes")),
      medianComments: median(nums("comments")),
      medianViews: median(nums("views")),
      hooks: [...new Set(xs.map((x) => x.hook).filter(Boolean))].slice(0, 3),
      sounds: [...new Set(xs.map((x) => x.sound ?? "").filter(Boolean))].slice(0, 3),
      readAt: xs.map((x) => x.readAt).sort().at(-1)!,
      url: targetUrl(first.platform, first.kind, first.target),
    });
  }
  return out.sort((a, b) => b.posts - a.posts || b.readAt.localeCompare(a.readAt));
}

const FORMAT_WORD: Record<string, [string, string]> = { reel: ["Reel", "Reels"], image: ["photo", "photos"], carousel: ["carousel", "carousels"], video: ["video", "videos"], text: ["text post", "text posts"] };
export const formatWord = (f: string, n: number) => (FORMAT_WORD[f] ?? [f, `${f}s`])[n === 1 ? 0 : 1];

/** One group as a line of the research prompt ("P1: …"), numbers only from what was read. */
export function signalLine(ref: string, g: SignalGroup, fmtDate: (iso: string) => string, num: (n: number) => string = String): string {
  const parts = [`${ref}: ${g.title}, read ${fmtDate(g.readAt)}: ${g.posts} top ${g.posts === 1 ? "post" : "posts"} (${g.formats.map((f) => `${f.count} ${formatWord(f.format, f.count)}`).join(", ")})`];
  const m = [g.medianLikes !== null ? `${num(g.medianLikes)} likes` : "", g.medianComments !== null ? `${num(g.medianComments)} comments` : "", g.medianViews !== null ? `${num(g.medianViews)} views` : ""].filter(Boolean);
  if (m.length) parts.push(`typical post: ${m.join(", ")}`);
  if (g.hooks.length) parts.push(`opening lines: ${g.hooks.map((h) => `"${h}"`).join(" | ")}`);
  if (g.sounds.length) parts.push(`sounds: ${g.sounds.map((s) => `"${s}"`).join(" | ")}`);
  return parts.join("; ");
}

/** The leading format of a group when it clearly leads (at least half of 3+ posts). */
export function leadingFormat(g: SignalGroup): { format: string; count: number } | null {
  const top = g.formats[0];
  return top && g.posts >= 3 && top.count * 2 >= g.posts ? top : null;
}

/* ---------- texts ---------- */

export type TrendTexts = typeof en;
const en = {
  title: "Trend reading",
  intro: `${BRAND.name} reads, in your own browser, what is doing well on your niche's hashtags, Explore and the competitors you pick. Slowly, like a person: a few pages at a time, spread over the day, and never while a post goes out. It keeps only numbers and short public text, never who liked or commented.`,
  on: "Read trends in my browser",
  offNote: "Trend reading is off. Research uses the web and your own results.",
  risk: `Reading pages in your logged-in browser carries a small risk for your account. ${BRAND.name} stops at once if the platform shows a checkpoint, a warning or a block.`,
  competitors: "Competitors",
  competitorsHelp: "2 to 5 businesses like yours. Their recent public posts and their counts.",
  hashtags: "Niche hashtags",
  hashtagsHelp: "5 to 10 hashtags your customers follow. Their top posts and counts.",
  addHashtag: "Add a hashtag",
  addCompetitor: "Add a competitor",
  handle: "Handle or page name",
  suggest: "Suggest for me",
  suggested: "Suggestions added. Check them, then save.",
  save: "Save picks",
  saved: "Picks saved",
  today: "Pages read today",
  of: "{n} of {limit}",
  lastRead: "Last read",
  never: "Not yet",
  stoppedTitle: "Trend reading stopped on {platform}",
  stoppedBody: `{platform} showed a checkpoint, a warning or a login page, so ${BRAND.name} stopped reading there at once. Open {platform} in your browser, check everything is fine, then resume.`,
  resume: "Resume",
  resumed: "Trend reading resumed on {platform}",
  fewHashtags: "Pick at least {n} hashtags to turn trend reading on.",
  fewCompetitors: "Pick at least {n} competitors to turn trend reading on.",
  tooManyHashtags: "Pick at most {n} hashtags.",
  tooManyCompetitors: "Pick at most {n} competitors.",
  noBrowser: `Trend reading needs the ${BRAND.name} extension in your browser. Connect it in Accounts.`,
  fromBrowser: "From your browser",
  signalsTitle: "Platform signals",
  signalsSub: "What your browser read on the platforms this week (public posts and their counts). Worth trying, never a promise of reach.",
  noSignals: "No platform signals yet. Turn on trend reading in Settings.",
  /** The notice in the app and on Telegram when reading stops. */
  stopNotice: "Trend reading stopped on {platform}: the page showed a checkpoint, a warning or a login page. Check {platform} in your browser, then resume it in Settings → Trend reading.",
  waits: {
    off: "Trend reading is off.",
    no_picks: "Pick hashtags and competitors first.",
    hours: "Reading waits for daytime in your time zone.",
    open_job: "Reading a page now.",
    publish_soon: "Waiting: a post goes out soon.",
    offline: "Waiting for your browser.",
    gap: "Next read later today.",
    limit: "Today's page limit is reached. More tomorrow.",
    stopped: "Stopped. Resume it below.",
    done: "Everything was read this week.",
  } satisfies Record<PlanWait, string>,
};

const ALL: Record<string, TrendTexts> = { en };
export function trendTexts(lang?: string | null): TrendTexts {
  return ALL[(lang ?? "en").toLowerCase().split(/[-_]/)[0]] ?? en;
}
export function fill(text: string, vars: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}
export const stopNoticeText = (platform: string, lang?: string | null) => fill(trendTexts(lang).stopNotice, { platform: pname(platform) });

/* ---------- suggestions ---------- */

/** A competitor ContentBee may suggest: only one whose own public page was found (research's competitors). The AI
 *  may only pick among these, never invent a handle (a made-up one could be a private person). */
export type CompetitorCandidate = { platform: PlatformId; handle: string; name: string };

/** Research's competitor pages as candidates: a profile on a platform that reads competitors. */
export function competitorCandidates(rows: readonly { name: string; url?: string | null; handle?: string | null }[]): CompetitorCandidate[] {
  const can = new Set<string>(trendPlatforms("competitor"));
  const out: CompetitorCandidate[] = [];
  for (const r of rows) {
    if (!r.url) continue;
    let host = "";
    try {
      host = new URL(r.url).hostname.replace(/^(www|m|web)\./, "");
    } catch {
      continue;
    }
    const platform = registry.list().find((m) => can.has(m.id) && m.browser?.homeUrl && new URL(m.browser.homeUrl).hostname.replace(/^www\./, "") === host)?.id;
    const handle = platform ? normalizeHandle(r.url) : "";
    if (platform && handle && !out.some((c) => c.platform === platform && c.handle.toLowerCase() === handle.toLowerCase())) out.push({ platform, handle, name: r.name.slice(0, 80) });
  }
  return out;
}

/** Code's suggestions when the AI is off: the brand kit's hashtags, then words of the category and products (and the
 *  city), and research's competitor pages. */
export function ruleSuggestions(i: { brandHashtags: readonly string[]; category: string; products: readonly string[]; city?: string; candidates: readonly CompetitorCandidate[] }): TrendPicks {
  const words = (s: string) => s.split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w.length >= 3);
  const tags: string[] = [];
  const push = (raw: string) => {
    const h = normalizeHashtag(raw);
    if (h && !tags.includes(h) && tags.length < PICK_LIMITS.hashtags.max) tags.push(h);
  };
  for (const h of i.brandHashtags) push(h);
  const cat = words(i.category).join("");
  if (cat) push(cat);
  for (const p of i.products) {
    const w = words(p);
    if (w.length) push(w.slice(-2).join(""));
  }
  if (i.city && cat) push(`${words(i.city).join("")}${cat}`);
  for (const w of words(i.category)) push(w);
  return { hashtags: tags, competitors: i.candidates.slice(0, PICK_LIMITS.competitors.max).map((c) => ({ platform: c.platform, handle: c.handle })) };
}
