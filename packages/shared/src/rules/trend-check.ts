/* (R3, owner decision 2026-12-22) The fast trend check, twice a week: a cheap job that looks at the platform signals the
   customer's own browser read (R1), the business's own insights read there (R2) and this week's web research, and
   decides by code-checked rules (plus a small AI call, ai/agents/trend-check.ts) whether a strong, fresh trend fits the
   business. When one does, it suggests ONE extra post for approval: written and sent to Approvals and Telegram, never
   published by itself, not even on Autopilot. Pure: the worker, the API, the mock and the tests share these rules.

   - When: twice a week in the workspace's own time zone, on days counted from the region's week start (never a fixed
     weekday or country): windows start on week-start + 1 and week-start + 4 days; each is due from TREND_CHECK.hour
     local. One check per window (idempotent), at most one extra post per check.
   - Strength (code): a signal page is a candidate when one format clearly leads its top posts. Pages that agree on the
     same format on the same platform add up. "strong" needs fresh reads (TREND_CHECK.freshMs), 3+ posts, the format on
     at least 60 % of them, a format the platform can post, and support from at least one other place: another page
     agreeing, a web research finding naming the format, or the business's own insights (from its browser) showing that
     format brings much of its reach. Everything else is "medium" or "weak", and no extra post is made.
   - Never: when the trend is weak or stale, posting is paused, the plan has no posts left, the week's plan already has
     it (a trend post for it in the last week, or a planned post that is the same idea), the AI or code says it is
     off-brand, or there is no free slot in the coming days. */
import { allLanguageFacts } from "../markets/language-facts";
import type { WorkspaceRegion } from "../markets/types";
import type { Format, PlatformId } from "../platforms/types";
import type { ResearchLabel, WallTime } from "../types";
import { wordHit } from "./facts";
import { instantToWallTime, wallTimeToInstant } from "./format";
import { bestFreeHour } from "./posts";
import { addDays, weekDates } from "./region";
import { businessKind, withProduct } from "./business-kind";
import type { SoftwareFacts } from "./facts";
import { cleanIdeas } from "./research";
import { PLAN_FIRST_HOUR, PLAN_LAST_HOUR, PLAN_MAX_PER_DAY } from "./strategy";
import { formatWord, leadingFormat, type SignalGroup } from "./trends";
import { BRAND } from "../brand";

export const TREND_CHECK = {
  /** Local hour from which a window's check is due. */
  hour: 10,
  /** Window starts, in days after the region's week start (twice a week). */
  offsets: [1, 4] as const,
  /** Signals older than this are stale for the check. */
  freshMs: 4 * 24 * 3600_000,
  /** Top posts a trend needs. */
  minPosts: 3,
  /** Share of the top posts the leading format needs for "strong" (and for "medium"). */
  strongShare: 0.6,
  mediumShare: 0.5,
  /** The extra post goes out at least this long after the check (time to approve it), within `days` days. */
  leadHours: 20,
  days: 5,
  /** Candidates the AI sees (strong ones only). */
  maxCandidates: 3,
  /** A trend post for the same trend in this many days makes it a duplicate. */
  dedupeDays: 7,
  /** TREND_CHECK_FAST (dev tests only): a window every this many minutes, due at once. */
  fastWindowMin: 15,
} as const;

/* ---------- windows ---------- */

export type TrendWindow = {
  /** The window's key: its first local date ("2026-12-22"), or (fast mode) its local start time. */
  key: string;
  /** When this window's check is due (ms). */
  dueAt: number;
  /** When the next window's check is due (ms). */
  nextDueAt: number;
};

/** The check window `now` falls in, in the workspace's time zone. The current window is the latest one whose first day
 *  is today or earlier; it is due from TREND_CHECK.hour local on that day. */
export function trendWindow(now: number, tz: string, weekStart: WorkspaceRegion["weekStart"], o: { fast?: boolean } = {}): TrendWindow {
  if (o.fast) {
    const step = TREND_CHECK.fastWindowMin * 60_000;
    const start = Math.floor(now / step) * step;
    return { key: instantToWallTime(start, tz), dueAt: start, nextDueAt: start + step };
  }
  const today = instantToWallTime(now, tz).slice(0, 10);
  const first = weekDates(today, weekStart)[0];
  const starts = [-7, 0, 7].flatMap((w) => TREND_CHECK.offsets.map((o2) => addDays(first, w + o2))).sort();
  const at = (date: string) => wallTimeToInstant(`${date}T${String(TREND_CHECK.hour).padStart(2, "0")}:00`, tz).getTime();
  const i = starts.reduce((best, d, k) => (d <= today ? k : best), 0);
  return { key: starts[i], dueAt: at(starts[i]), nextDueAt: at(starts[i + 1]) };
}

/** The window is due now and has no check yet. */
export const trendCheckDue = (now: number, w: TrendWindow, checked: boolean): boolean => !checked && now >= w.dueAt;

/* ---------- candidates and strength ---------- */

export type TrendStrength = "strong" | "medium" | "weak";
export type TrendWeakness = "stale" | "few_posts" | "no_lead" | "not_plannable" | "no_support";

export type TrendCandidate = {
  /** platform:format, e.g. "instagram:reel". */
  key: string;
  platform: PlatformId;
  format: Format;
  /** "Reels lead #linen and Explore on Instagram" (code's words). */
  title: string;
  /** The pages it was seen on (signal group ids) and their titles. */
  groups: string[];
  pages: string[];
  posts: number;
  leadCount: number;
  share: number;
  medianLikes: number | null;
  medianViews: number | null;
  hooks: string[];
  sounds: string[];
  /** Newest read (ISO). */
  readAt: string;
  fresh: boolean;
  support: { pages: number; web: { id: string; title: string; label: ResearchLabel } | null; own: { id: string; title: string } | null };
  strength: TrendStrength;
  weak: TrendWeakness[];
};

export type CandidateContext = {
  now: number;
  /** Formats each connected platform can post (from the registry's manifests). */
  formats: Partial<Record<string, readonly string[]>>;
  /** Platform names from the registry. */
  name: (platform: string) => string;
  /** This week's research findings (VERIFIED/ESTIMATED only count as support). */
  findings: readonly { id: string; label: ResearchLabel; title: string; detail: string }[];
  /** The business's own insights (keys from B10/R2; R2's `audience:format:<platform>:<format>` count as support). */
  insights: readonly { id: string; key: string; title: string; undone?: boolean }[];
};

/** Every word the language registry has for a format (any language). */
const formatWords = (format: string): string[] => [...new Set(allLanguageFacts().flatMap((f) => (f.formats as Record<string, string[] | undefined>)[format] ?? []))];

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The trend candidates in the signals: one per platform and leading format, pages that agree added up, the strongest
 *  first. Code decides the strength (see the file's header). */
export function trendCandidates(groups: readonly SignalGroup[], c: CandidateContext): TrendCandidate[] {
  const by = new Map<string, { g: SignalGroup; lead: { format: string; count: number } }[]>();
  for (const g of groups) {
    const lead = leadingFormat(g) ?? (g.formats[0] ? { format: g.formats[0].format, count: g.formats[0].count } : null);
    if (!lead) continue;
    const k = `${g.platform}:${lead.format}`;
    by.set(k, [...(by.get(k) ?? []), { g, lead }]);
  }
  const out: TrendCandidate[] = [];
  for (const [key, xs] of by) {
    const [platform, format] = key.split(":") as [PlatformId, Format];
    const posts = xs.reduce((n, x) => n + x.g.posts, 0);
    const leadCount = xs.reduce((n, x) => n + x.lead.count, 0);
    const share = posts ? leadCount / posts : 0;
    const readAt = xs.map((x) => x.g.readAt).sort().at(-1)!;
    const fresh = c.now - Date.parse(readAt) <= TREND_CHECK.freshMs;
    const clear = xs.filter((x) => leadingFormat(x.g));
    const words = formatWords(format);
    const web = c.findings.find((f) => f.label !== "ai" && words.length > 0 && !!wordHit(`${f.title} ${f.detail}`, words)) ?? null;
    const own = c.insights.find((i) => !i.undone && i.key === `audience:format:${platform}:${format}`) ?? null;
    const support = { pages: Math.max(0, clear.length - 1), web: web ? { id: web.id, title: web.title, label: web.label } : null, own: own ? { id: own.id, title: own.title } : null };
    const weak: TrendWeakness[] = [];
    if (!fresh) weak.push("stale");
    if (posts < TREND_CHECK.minPosts) weak.push("few_posts");
    if (!clear.length || share < TREND_CHECK.mediumShare) weak.push("no_lead");
    if (!(c.formats[platform] ?? []).includes(format)) weak.push("not_plannable");
    const backed = (support.pages > 0 ? 1 : 0) + (support.web ? 1 : 0) + (support.own ? 1 : 0);
    if (!backed) weak.push("no_support");
    const strength: TrendStrength = weak.some((w) => w !== "no_support") ? "weak" : share >= TREND_CHECK.strongShare && backed > 0 ? "strong" : "medium";
    const pages = xs.map((x) => x.g.title);
    const nums = (k: "medianLikes" | "medianViews") => {
      const v = xs.map((x) => x.g[k]).filter((n): n is number => n !== null).sort((a, b) => a - b);
      return v.length ? v[Math.floor(v.length / 2)] : null;
    };
    out.push({
      key,
      platform,
      format,
      title: `${cap(formatWord(format, 2))} lead the top posts on ${pages.slice(0, 3).join(", ")}`,
      groups: xs.map((x) => x.g.id),
      pages,
      posts,
      leadCount,
      share: Math.round(share * 100) / 100,
      medianLikes: nums("medianLikes"),
      medianViews: nums("medianViews"),
      hooks: [...new Set(xs.flatMap((x) => x.g.hooks))].slice(0, 3),
      sounds: [...new Set(xs.flatMap((x) => x.g.sounds))].slice(0, 2),
      readAt,
      fresh,
      support,
      strength,
      weak,
    });
  }
  const rank = { strong: 2, medium: 1, weak: 0 } as const;
  return out.sort((a, b) => rank[b.strength] - rank[a.strength] || b.leadCount - a.leadCount || b.share - a.share || a.key.localeCompare(b.key));
}

/* ---------- the decision ---------- */

export type TrendCheckSkip = "off" | "no_signals" | "stale" | "weak" | "paused" | "no_posts_left" | "duplicate" | "off_brand" | "no_room" | "no_platform";

export const TREND_CHECK_WHY: Record<TrendCheckSkip, string> = {
  off: "The trend check is off.",
  no_signals: "No platform signals were read this week, so there was nothing to check.",
  stale: "The platform signals are more than a few days old, so no extra post.",
  weak: "No trend was strong enough to suggest an extra post.",
  paused: "Posting is paused, so no extra post.",
  no_posts_left: "Your plan has no posts left this month, so no extra post.",
  duplicate: "This week's plan already has this trend, so no extra post.",
  off_brand: "The strongest trend doesn't fit your business, so no extra post.",
  no_room: "The coming days are full, so no extra post.",
  no_platform: "No platform for this trend is connected, so no extra post.",
};

export type TrendCheckFacts = {
  on: boolean;
  candidates: readonly TrendCandidate[];
  /** Signal pages read this week. */
  signalCount: number;
  paused: boolean;
  postsLeft: number | null;
  /** Trend keys suggested in the last TREND_CHECK.dedupeDays days (posts not deleted). */
  recentTrendKeys: readonly string[];
};

export type TrendCheckDecision = { go: true; candidates: TrendCandidate[] } | { go: false; skip: TrendCheckSkip; why: string };

const no = (s: TrendCheckSkip): TrendCheckDecision => ({ go: false, skip: s, why: TREND_CHECK_WHY[s] });

/** Whether the check may suggest a post, and from which strong candidates (at most TREND_CHECK.maxCandidates), or why
 *  not. The AI then picks one (or none) and code checks its idea (`trendIdeaProblem`). */
export function trendCheckDecision(f: TrendCheckFacts): TrendCheckDecision {
  if (!f.on) return no("off");
  if (!f.signalCount || !f.candidates.length) return no("no_signals");
  if (f.candidates.every((c) => !c.fresh)) return no("stale");
  const strong = f.candidates.filter((c) => c.strength === "strong");
  if (!strong.length) return no(f.candidates.some((c) => c.weak.includes("not_plannable") && !c.weak.some((w) => w !== "not_plannable" && w !== "no_support")) ? "no_platform" : "weak");
  if (f.paused) return no("paused");
  if (f.postsLeft !== null && f.postsLeft <= 0) return no("no_posts_left");
  const fresh = strong.filter((c) => !f.recentTrendKeys.includes(c.key));
  if (!fresh.length) return no("duplicate");
  return { go: true, candidates: fresh.slice(0, TREND_CHECK.maxCandidates) };
}

/* ---------- the idea ---------- */

const fold = (t: string) => t.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const contentWords = (t: string): Set<string> => {
  const filler = new Set(allLanguageFacts().flatMap((f) => (f.ideaFiller ?? []).map(fold)));
  const fmt = new Set(allLanguageFacts().flatMap((f) => Object.values(f.formats).flat().map((w) => fold(w ?? ""))));
  return new Set(
    fold(t)
      .split(/[^\p{L}\p{N}]+/u)
      // short words ("the", "how", "and") carry no idea in most languages; filler and format words never count
      .filter((w) => w.length >= 4 && !filler.has(w) && !fmt.has(w)),
  );
};

/** Whether an idea title is the same idea as a planned post's title: most of the shorter title's content words are in
 *  the other (format words and filler from the language registry don't count). */
export function sameIdea(a: string, b: string): boolean {
  const x = contentWords(a);
  const y = contentWords(b);
  if (!x.size || !y.size) return false;
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared >= Math.min(2, Math.min(x.size, y.size)) && shared / Math.min(x.size, y.size) >= 0.6;
}

/** The idea duplicates the week's plan: a planned post (next days, not deleted) is the same idea. */
export const duplicatesPlan = (title: string, planned: readonly { title: string }[]): boolean => planned.some((p) => sameIdea(title, p.title));

/* ---------- when ---------- */

/** The extra post's time: the best free planning-grid hour (08–22) at least `leadHours` after now, on the first of the
 *  next `days` days that has room under PLAN_MAX_PER_DAY, never an hour to avoid or an hour that has a post, never
 *  inside a posting pause. Null: no room (no extra post). Wall times are the workspace's. */
export function trendSlot(grid: number[][] | undefined, nowWall: WallTime, taken: readonly WallTime[], o: { avoid?: readonly number[]; pausedUntil?: WallTime | null; leadHours?: number; days?: number } = {}): WallTime | null {
  const lead = o.leadHours ?? TREND_CHECK.leadHours;
  const earliest = Date.parse(`${nowWall}:00Z`) + lead * 3600_000;
  const day0 = nowWall.slice(0, 10);
  for (let i = 0; i <= (o.days ?? TREND_CHECK.days); i++) {
    const date = addDays(day0, i);
    const busy = taken.filter((t) => t.slice(0, 10) === date);
    if (busy.length >= PLAN_MAX_PER_DAY) continue;
    const hours = busy.map((t) => Number(t.slice(11, 13)));
    const ok = Array.from({ length: PLAN_LAST_HOUR - PLAN_FIRST_HOUR + 1 }, (_, k) => k + PLAN_FIRST_HOUR).filter((h) => {
      const at = `${date}T${String(h).padStart(2, "0")}:00`;
      return Date.parse(`${at}:00Z`) >= earliest && !hours.includes(h) && !(o.pausedUntil && at < o.pausedUntil);
    });
    if (!ok.length) continue;
    const pick = bestFreeHour(grid, date, Array.from({ length: 24 }, (_, h) => h).filter((h) => !ok.includes(h)), o.avoid ?? []);
    if (ok.includes(pick)) return `${date}T${String(pick).padStart(2, "0")}:00`;
  }
  return null;
}

/* ---------- what a trend post carries ---------- */

/** Stored on the post (`plan.trend`): which trend, how strong, where it was seen. Shown in Approvals and Telegram. */
export type TrendPlan = {
  key: string;
  /** "Reels lead the top posts on #linen on Instagram". */
  title: string;
  platform: PlatformId;
  format: Format;
  strength: TrendStrength;
  /** The newest read (YYYY-MM-DD). */
  readAt: string;
  /** The check window it came from. */
  window: string;
  /** Where it was seen, in plain words ("From your browser: #linen on Instagram, 4 of 5 top posts are Reels"). */
  evidence: string[];
};

/** The evidence lines of a candidate (code's words, never a promise). */
export function trendEvidence(c: TrendCandidate, name: (p: string) => string): string[] {
  const lines = [`From your browser: ${c.leadCount} of ${c.posts} top posts on ${c.pages.slice(0, 3).join(", ")} are ${formatWord(c.format, c.leadCount)}`];
  if (c.support.own) lines.push(`From your browser: ${c.support.own.title}`);
  if (c.support.web) lines.push(`Web research: ${c.support.web.title}`);
  if (!c.support.own && !c.support.web && c.support.pages) lines.push(`Seen on ${c.support.pages + 1} pages on ${name(c.platform)}`);
  return lines;
}

export const trendPlanOf = (c: TrendCandidate, window: string, name: (p: string) => string): TrendPlan => ({ key: c.key, title: c.title, platform: c.platform, format: c.format, strength: c.strength, readAt: c.readAt.slice(0, 10), window, evidence: trendEvidence(c, name) });

/** The post's "why" (code's words): what was seen and that reach isn't promised. */
export function trendWhy(c: TrendCandidate, fmtDate: (isoDate: string) => string, reason?: string): string {
  const seen = `${cap(formatWord(c.format, c.leadCount))} are ${c.leadCount} of the ${c.posts} top posts on ${c.pages.slice(0, 2).join(", ")} (read ${fmtDate(c.readAt.slice(0, 10))})`;
  const also = c.support.own ? `; ${c.support.own.title.replace(/\.$/, "")}` : c.support.web ? `; web research agrees` : "";
  const extra = reason?.trim() ? ` ${reason.trim().replace(/\s+/g, " ").slice(0, 160).replace(/([^.!?])$/, "$1.")}` : "";
  return `Fresh trend: ${seen}${also}.${extra} Worth trying; reach isn't promised.`.slice(0, 400);
}

/** One line for Approvals, the post sheet and Telegram. */
export const trendPostLine = (t: Pick<TrendPlan, "title">): string => `Extra post from the trend check: ${t.title}. You approve it first; reach isn't promised.`;

/* ---------- what the check says ---------- */

export type TrendCheckOutcome = "suggested" | "none";

/** The check's result as Settings and the Research page show it. */
export type TrendCheckView = {
  on: boolean;
  last: { at: WallTime; outcome: TrendCheckOutcome; text: string; postId: string | null; trend: string | null } | null;
  next: WallTime | null;
};

export const trendCheckTexts = {
  title: "Trend check",
  sub: `Twice a week ${BRAND.name} looks at fresh platform signals and your research. When a strong trend fits your business, it writes one extra post for you to approve. It never posts it by itself.`,
  toggle: "Check for strong trends twice a week",
  toggleNote: "Suggests at most one extra post per check, always for your approval (also on Autopilot).",
  never: "No check yet.",
  next: "Next check",
  last: "Last check",
  checkNow: "Check now",
  already: "Already checked in this window.",
  suggested: (title: string) => `Suggested an extra post for your approval: “${title}”.`,
  open: "Open in Approvals",
  off: "The trend check is off. Turn it on in Settings → Trend reading.",
} as const;

/* ---------- the idea, checked by code ---------- */

export { TREND_APPROVAL_REASON } from "./automation";

/** Code's own idea for a candidate (AI off, or the AI's idea failed a check): a product the business may promote, up
 *  close in the trend's format. The product not in the coming days' plan comes first. `businessType` (BT1): what it
 *  sells decides the title ("How {plan} works" for software; missing = goods). */
export function ruleTrendIdea(c: Pick<TrendCandidate, "format">, products: readonly { id: string; name: string }[], planned: readonly { title: string }[], businessType?: string): { title: string; productId: string | null } {
  const fresh = products.find((p) => !planned.some((x) => sameIdea(p.name, x.title) || fold(x.title).includes(fold(p.name)))) ?? products[0];
  if (!fresh) return { title: `Behind the scenes ${formatWord(c.format, 1)}`, productId: null };
  return { title: withProduct(businessKind(businessType).planner.productIdeas[0], fresh.name), productId: fresh.id };
}

export type TrendIdea = { key: string; title: string; productId: string | null; reason: string; fitsBusiness: boolean };

/** Code's check of the idea the AI picked (or code made): the candidate must be one of the strong ones given, the idea
 *  must fit the business (the AI's own verdict), name no offer the business didn't set, be a plannable title, and not
 *  be the same idea as a post already planned in the coming days. Null: fine. `offer_or_title`: use code's idea. */
export function trendIdeaProblem(idea: TrendIdea, o: { candidates: readonly Pick<TrendCandidate, "key">[]; planned: readonly { title: string }[]; offers: readonly string[]; /** (BT1) what a software business's own words back */ software?: SoftwareFacts | null }): "off_brand" | "duplicate" | "offer_or_title" | "unknown_trend" | null {
  if (!o.candidates.some((c) => c.key === idea.key)) return "unknown_trend";
  if (!idea.fitsBusiness) return "off_brand";
  const t = idea.title.replace(/\s+/g, " ").trim();
  if (!t || !cleanIdeas([t], 1, o.offers.length ? o.offers : null, [], o.software ?? null).length) return "offer_or_title";
  if (duplicatesPlan(t, o.planned)) return "duplicate";
  return null;
}

/** The newest check as Settings and the Research page show it. */
export function trendCheckViewOf(o: { on: boolean; last: { at: WallTime; outcome: string; text: string; postId: string | null; trend: { title?: string } | null } | null; next: WallTime | null }): TrendCheckView {
  const last = o.last && o.last.outcome !== "running" ? { at: o.last.at, outcome: o.last.outcome as TrendCheckOutcome, text: o.last.text, postId: o.last.postId, trend: o.last.trend?.title ?? null } : null;
  return { on: o.on, last, next: o.on ? o.next : null };
}
