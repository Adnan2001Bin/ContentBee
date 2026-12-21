/* Analytics rules (B10), shared by the API, the worker, the seeds and the mock: daily and weekly rollups from post and
   account metrics, the results of a period (7 / 30 / 90 days) with the change against the period before, the
   best-time grid, the rule-based insights (stand-ins until the learning agent in Phase 4), the weekly report lines and
   the CSV export. Pure code: every date is a workspace wall date ("YYYY-MM-DD"), every number comes in as input. */
import { FORMAT_LABEL, type Format, type PlatformId } from "../platforms/types";
import type { DateOnly, Insight, Kpi, ResearchLabel, WeeklyReport } from "../types";
import type { WorkspaceRegion } from "../markets/types";
import { addDays, weekDates } from "./region";

export type Period = 7 | 30 | 90;
export const PERIODS: readonly Period[] = [7, 30, 90];

export type PeriodResults = {
  period: Period;
  kpis: Kpi[];
  /** One label per point: a date ("2026-03-30") for weeks or days. */
  points: string[];
  /** "week" or "day" points. */
  step: "week" | "day";
  reach: Partial<Record<PlatformId, number[]>>;
  engagement: Partial<Record<PlatformId, number[]>>;
  markers: { index: number; label: string }[];
  updatedAt: string;
};

export type FirstWeek = { day: number; published: number };

/** One published post on one platform with its latest metrics, placed on the workspace's wall clock. */
export type MetricPost = {
  postId: string;
  title: string;
  platform: string;
  format: string;
  pillar: string;
  day: DateOnly;
  /** 0–23 and 0 = Monday … 6 = Sunday, in the workspace time zone. */
  hour: number;
  dow: number;
  reach: number;
  likes: number;
  comments: number;
  shares: number;
  saves: number;
  clicks: number;
};

/** What the platform says about the whole account for one day (0 = not given). */
export type AccountDay = { platform: string; day: DateOnly; followers: number; reach: number; engagement: number; linkClicks: number };

export type DayRollup = { platform: string; day: DateOnly; reach: number; engagementRate: number; linkClicks: number; followersGained: number; postsPublished: number };

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
export const engaged = (m: { likes: number; comments: number; shares: number; saves: number }) => m.likes + m.comments + m.shares + m.saves;
/** Interactions per person reached, in percent (0 when nobody was reached). */
export const engagementRate = (m: { reach: number; likes: number; comments: number; shares: number; saves: number }) => (m.reach > 0 ? r2((engaged(m) / m.reach) * 100) : 0);

/** Monday-first day of week (0 = Monday) of a wall date. */
export const mondayDow = (day: DateOnly) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;

/* ---------- rollups ---------- */

/** One row per platform and day that has posts or account numbers. The account's own reach and engagement win when the
 *  platform gives them (people are counted once a day); otherwise the posts' sums stand in. Followers gained is the
 *  change from the day before when both days have a count. */
export function dailyRollups(posts: readonly MetricPost[], accounts: readonly AccountDay[]): DayRollup[] {
  type Acc = { reach: number; engaged: number; clicks: number; posts: number };
  const byKey = new Map<string, Acc>();
  const key = (p: string, d: string) => `${p}|${d}`;
  for (const p of posts) {
    const a = byKey.get(key(p.platform, p.day)) ?? { reach: 0, engaged: 0, clicks: 0, posts: 0 };
    a.reach += p.reach;
    a.engaged += engaged(p);
    a.clicks += p.clicks;
    a.posts += 1;
    byKey.set(key(p.platform, p.day), a);
  }
  const acct = new Map(accounts.map((a) => [key(a.platform, a.day), a]));
  for (const a of accounts) if (!byKey.has(key(a.platform, a.day))) byKey.set(key(a.platform, a.day), { reach: 0, engaged: 0, clicks: 0, posts: 0 });
  const out: DayRollup[] = [];
  for (const [k, a] of byKey) {
    const [platform, day] = k.split("|");
    const ac = acct.get(k);
    const reach = ac && ac.reach > 0 ? ac.reach : a.reach;
    const eng = ac && ac.engagement > 0 ? ac.engagement : a.engaged;
    const prev = acct.get(key(platform, addDays(day, -1)));
    const gained = ac && prev && ac.followers > 0 && prev.followers > 0 ? ac.followers - prev.followers : 0;
    out.push({
      platform,
      day,
      reach,
      engagementRate: reach > 0 ? r2((eng / reach) * 100) : 0,
      linkClicks: ac && ac.linkClicks > 0 ? ac.linkClicks : a.clicks,
      followersGained: gained,
      postsPublished: a.posts,
    });
  }
  return out.sort((x, y) => x.day.localeCompare(y.day) || x.platform.localeCompare(y.platform));
}

/** Weekly rows (the week starts on the region's first weekday); engagement is weighted by reach. */
export function weeklyRollups(days: readonly DayRollup[], weekStart: WorkspaceRegion["weekStart"]): DayRollup[] {
  const byKey = new Map<string, DayRollup & { eng: number }>();
  for (const d of days) {
    const week = weekDates(d.day, weekStart)[0];
    const k = `${d.platform}|${week}`;
    const w = byKey.get(k) ?? { platform: d.platform, day: week, reach: 0, engagementRate: 0, linkClicks: 0, followersGained: 0, postsPublished: 0, eng: 0 };
    w.reach += d.reach;
    w.eng += (d.engagementRate * d.reach) / 100;
    w.linkClicks += d.linkClicks;
    w.followersGained += d.followersGained;
    w.postsPublished += d.postsPublished;
    byKey.set(k, w);
  }
  return [...byKey.values()].map(({ eng, ...w }) => ({ ...w, engagementRate: w.reach > 0 ? r2((eng / w.reach) * 100) : 0 })).sort((x, y) => x.day.localeCompare(y.day) || x.platform.localeCompare(y.platform));
}

/* ---------- a period's results ---------- */

type Sums = { reach: number; eng: number; clicks: number; followers: number; posts: number };
const sum = (rows: readonly DayRollup[]): Sums =>
  rows.reduce((s, d) => ({ reach: s.reach + d.reach, eng: s.eng + (d.engagementRate * d.reach) / 100, clicks: s.clicks + d.linkClicks, followers: s.followers + d.followersGained, posts: s.posts + d.postsPublished }), { reach: 0, eng: 0, clicks: 0, followers: 0, posts: 0 });
const er = (s: Sums) => (s.reach > 0 ? r1((s.eng / s.reach) * 100) : 0);
const pct = (now: number, before: number) => (before > 0 ? Math.round(((now - before) / before) * 100) : 0);

/** Days of data needed before results are shown (the page shows the "first week" card until then). */
export const FIRST_WEEK_DAYS = 7;

export type PeriodInput = {
  period: Period;
  /** The workspace's today (wall date). */
  today: DateOnly;
  weekStart: WorkspaceRegion["weekStart"];
  days: readonly DayRollup[];
  /** Only these platforms (empty or missing = all). */
  platforms?: readonly string[];
  /** Campaign starts drawn on the chart. */
  markers?: readonly { day: DateOnly; label: string }[];
  updatedAt: string;
};

/** The points of a period: days for 7, week starts for 30 (5) and 90 (13). Each point covers [from, to]. */
export function periodPoints(period: Period, today: DateOnly, weekStart: WorkspaceRegion["weekStart"]): { label: DateOnly; from: DateOnly; to: DateOnly }[] {
  // The chart ends at the last complete day or week: today and this week are still filling up and would show a false drop.
  if (period === 7) return Array.from({ length: 7 }, (_, i) => addDays(today, i - 7)).map((d) => ({ label: d, from: d, to: d }));
  const n = period === 30 ? 5 : 13;
  const lastWeek = addDays(weekDates(today, weekStart)[0], -7);
  return Array.from({ length: n }, (_, i) => addDays(lastWeek, -7 * (n - 1 - i))).map((w) => ({ label: w, from: w, to: addDays(w, 6) }));
}

export function periodResults(input: PeriodInput): PeriodResults {
  const { period, today } = input;
  const only = input.platforms?.length ? new Set(input.platforms) : null;
  const days = only ? input.days.filter((d) => only.has(d.platform)) : input.days;
  const from = addDays(today, -(period - 1));
  const prevFrom = addDays(from, -period);
  const cur = days.filter((d) => d.day >= from && d.day <= today);
  const prev = days.filter((d) => d.day >= prevFrom && d.day < from);
  const points = periodPoints(period, today, input.weekStart);
  const step = period === 7 ? "day" : "week";
  const empty: PeriodResults = { period, kpis: [], points: points.map((p) => p.label), step, reach: {}, engagement: {}, markers: [], updatedAt: input.updatedAt };

  const first = days.filter((d) => d.postsPublished > 0 || d.reach > 0).map((d) => d.day).sort()[0];
  if (!first || first > addDays(today, -(FIRST_WEEK_DAYS - 1))) return empty;

  const inPoint = (p: { from: string; to: string }) => days.filter((d) => d.day >= p.from && d.day <= p.to);
  const perPoint = points.map((p) => sum(inPoint(p)));
  const c = sum(cur);
  const b = sum(prev);
  const kpi = (key: Kpi["key"], label: string, value: number, unit: Kpi["unit"], delta: Kpi["delta"], spark: number[]): Kpi => ({ key, label, value, unit, delta, up: delta.value >= 0, spark });
  const kpis: Kpi[] = [
    kpi("reach", "Reach", c.reach, "count", { value: pct(c.reach, b.reach), unit: "percent" }, perPoint.map((s) => s.reach)),
    kpi("engagement_rate", "Engagement rate", er(c), "percent", { value: r1(er(c) - er(b)), unit: "points" }, perPoint.map(er)),
    kpi("link_clicks", "Link clicks", c.clicks, "count", { value: pct(c.clicks, b.clicks), unit: "percent" }, perPoint.map((s) => s.clicks)),
    kpi("followers_gained", "Followers gained", c.followers, "signed", { value: pct(c.followers, b.followers), unit: "percent" }, perPoint.map((s) => s.followers)),
    kpi("posts_published", "Posts published", c.posts, "count", { value: c.posts - b.posts, unit: "count" }, perPoint.map((s) => s.posts)),
  ];

  const platforms = [...new Set(days.map((d) => d.platform))].sort() as PlatformId[];
  const reach: PeriodResults["reach"] = {};
  const engagement: PeriodResults["engagement"] = {};
  for (const id of platforms) {
    const per = points.map((p) => sum(inPoint(p).filter((d) => d.platform === id)));
    reach[id] = per.map((s) => r2(s.reach / 1000));
    engagement[id] = per.map(er);
  }
  const markers = (input.markers ?? [])
    .map((m) => ({ index: points.findIndex((p) => m.day >= p.from && m.day <= p.to), label: m.label }))
    .filter((m) => m.index >= 0);
  return { period, kpis, points: points.map((p) => p.label), step, reach, engagement, markers, updatedAt: input.updatedAt };
}

/** The first week's progress: which day of 7, and how many posts so far. */
export function firstWeek(days: readonly DayRollup[], today: DateOnly): FirstWeek {
  const since = addDays(today, -(FIRST_WEEK_DAYS - 1));
  const recent = days.filter((d) => d.day >= since && d.day <= today && d.postsPublished > 0);
  return { day: Math.min(7, Math.max(1, new Set(recent.map((d) => d.day)).size)), published: recent.reduce((n, d) => n + d.postsPublished, 0) };
}

/* ---------- reach by format and by content pillar ---------- */

/** Average reach of each group compared with the average post (2.1 = 2.1× the average), best first. */
export function lift(posts: readonly MetricPost[], by: (p: MetricPost) => string): { key: string; value: number }[] {
  if (!posts.length) return [];
  const avg = posts.reduce((n, p) => n + p.reach, 0) / posts.length;
  if (avg <= 0) return [];
  const groups = new Map<string, number[]>();
  for (const p of posts) groups.set(by(p), [...(groups.get(by(p)) ?? []), p.reach]);
  return [...groups]
    .map(([key, rs]) => ({ key, value: r1(rs.reduce((a, b) => a + b, 0) / rs.length / avg) }))
    .sort((a, b) => b.value - a.value);
}

export const formatName = (f: string) => (f in FORMAT_LABEL ? FORMAT_LABEL[f as Format] : f);
const plural = (n: number, one: string) => (n === 1 ? one : one.endsWith("y") ? `${one.slice(0, -1)}ies` : `${one}s`);

/* ---------- best time to post ---------- */

/** Posts a platform needs before its grid is drawn. */
export const BEST_TIME_MIN_POSTS = 5;

/** 7 × 24 scores (0–100, Monday first) per platform from the engagement rate of past posts: each post counts most at
 *  its own hour and day, less at nearby hours and on other days, and empty hours lean to the average. */
export function bestTimeGrid(posts: readonly MetricPost[]): Record<string, number[][]> {
  const out: Record<string, number[][]> = {};
  const byPlatform = new Map<string, MetricPost[]>();
  for (const p of posts) byPlatform.set(p.platform, [...(byPlatform.get(p.platform) ?? []), p]);
  for (const [platform, ps] of byPlatform) {
    if (ps.length < BEST_TIME_MIN_POSTS) continue;
    const rates = ps.map((p) => engagementRate(p));
    const mean = rates.reduce((a, b) => a + b, 0) / rates.length;
    const raw = Array.from({ length: 7 }, (_, d) =>
      Array.from({ length: 24 }, (_, h) => {
        let w = 0;
        let v = 0;
        ps.forEach((p, i) => {
          const dh = Math.min(Math.abs(p.hour - h), 24 - Math.abs(p.hour - h));
          const k = Math.exp(-(dh * dh) / (2 * 1.5 * 1.5)) * (p.dow === d ? 1 : 0.35);
          w += k;
          v += k * rates[i];
        });
        return (v + mean) / (w + 1);
      }),
    );
    const flat = raw.flat();
    const lo = Math.min(...flat);
    const hi = Math.max(...flat);
    out[platform] = raw.map((row) => row.map((x) => (hi > lo ? Math.round(((x - lo) / (hi - lo)) * 100) : 50)));
  }
  return out;
}

/* ---------- rule-based insights (stand-ins until Phase 4) ---------- */

export type RuleInsight = Insight & { key: string };
export type InsightFmt = { number: (n: number) => string; hour: (h: number) => string };

/** Groups need this many posts to be compared; with fewer than `VERIFIED_MIN` on either side the label is "estimated". */
const GROUP_MIN = 3;
const VERIFIED_MIN = 5;
const LIFT_MIN = 1.3;

/** What the numbers show, with the evidence written out. Plain rules: a format or pillar with clearly more reach than
 *  the rest, and an hour that clearly beats another. The `change` is a suggestion for the next plan. */
export function insightRules(posts: readonly MetricPost[], f: InsightFmt): RuleInsight[] {
  const out: RuleInsight[] = [];
  if (posts.length < 2 * GROUP_MIN) return out;
  const weeks = Math.max(1, Math.ceil((Date.parse(posts.map((p) => p.day).sort().at(-1)!) - Date.parse(posts.map((p) => p.day).sort()[0])) / (7 * 864e5)));
  const avgReach = (ps: readonly MetricPost[]) => ps.reduce((n, p) => n + p.reach, 0) / Math.max(1, ps.length);
  const label = (a: number, b: number): ResearchLabel => (a >= VERIFIED_MIN && b >= VERIFIED_MIN ? "verified" : "estimated");

  const groupRule = (kind: "format" | "pillar", by: (p: MetricPost) => string, name: (k: string) => string) => {
    const groups = new Map<string, MetricPost[]>();
    for (const p of posts) if (by(p)) groups.set(by(p), [...(groups.get(by(p)) ?? []), p]);
    let best: { key: string; ps: MetricPost[]; rest: MetricPost[]; x: number } | null = null;
    for (const [key, ps] of groups) {
      const rest = posts.filter((p) => by(p) !== key);
      if (ps.length < GROUP_MIN || rest.length < GROUP_MIN) continue;
      const x = avgReach(ps) / Math.max(1, avgReach(rest));
      if (x >= LIFT_MIN && (!best || x > best.x)) best = { key, ps, rest, x };
    }
    if (!best) return;
    const n = name(best.key);
    const lower = n.toLowerCase();
    out.push({
      key: `${kind}:${best.key}`,
      label: label(best.ps.length, best.rest.length),
      title: kind === "format" ? `${plural(2, n)} get ${r1(best.x)}× the reach of your other posts` : `“${n}” posts get ${r1(best.x)}× the reach of your other posts`,
      evidence: `${best.ps.length} ${kind === "format" ? plural(best.ps.length, lower) : "posts"} in ${weeks} ${plural(weeks, "week")} · average ${f.number(Math.round(avgReach(best.ps)))} reach vs ${f.number(Math.round(avgReach(best.rest)))}`,
      change: kind === "format" ? `Suggest more ${plural(2, lower)} when planning` : `Suggest more “${n}” posts when planning`,
    });
  };
  groupRule("format", (p) => p.format, formatName);

  const byHour = new Map<number, MetricPost[]>();
  for (const p of posts) byHour.set(p.hour, [...(byHour.get(p.hour) ?? []), p]);
  const hours = [...byHour].filter(([, ps]) => ps.length >= GROUP_MIN).map(([h, ps]) => ({ h, ps, er: ps.reduce((n, p) => n + engagementRate(p), 0) / ps.length }));
  if (hours.length >= 2) {
    hours.sort((a, b) => b.er - a.er);
    const top = hours[0];
    const low = hours.at(-1)!;
    if (low.er > 0 ? top.er / low.er >= 1.25 : top.er > 0) {
      out.push({
        key: `hour:${top.h}:${low.h}`,
        label: label(top.ps.length, low.ps.length),
        title: `Posts at ${f.hour(top.h)} beat posts at ${f.hour(low.h)}`,
        evidence: `${f.hour(low.h)} posts get ${Math.round((1 - low.er / Math.max(top.er, 0.01)) * 100)}% less engagement (${top.ps.length + low.ps.length} posts compared)`,
        change: `Suggest ${f.hour(top.h)} first when scheduling`,
      });
    }
  }
  groupRule("pillar", (p) => p.pillar, (k) => k);
  return out;
}

/* ---------- weekly report ---------- */

export type WeeklyInput = {
  title: string;
  week: PeriodResults;
  failed: number;
  best: { title: string; engagementRate: number } | null;
  learned: string | null;
  /** (A9) What the learned insight means, in plain words (the AI's when it passed code's check, else code's). */
  why?: string | null;
  /** (A9) The week's experiment lines (`experimentLine`): last week's result and the coming one. */
  experiments?: string[];
  /** (A9) A lesson learned from the team's edits and rejections in the report's week. */
  lesson?: string | null;
  upcoming: number;
  fmt: { number: (n: number) => string; compact: (n: number) => string; percent: (n: number, digits?: number) => string };
};

/** The lines of the weekly report (the app, the PDF and the Telegram message say the same). */
export function weeklyReport(i: WeeklyInput): WeeklyReport {
  const k = (key: Kpi["key"]) => i.week.kpis.find((x) => x.key === key);
  const posts = k("posts_published");
  const reach = k("reach");
  const rate = k("engagement_rate");
  const sign = (n: number) => (n > 0 ? "+" : "");
  const lines = [
    `📣 ${i.fmt.number(posts?.value ?? 0)} ${plural(posts?.value ?? 0, "post")} published${i.failed ? `, ${i.fmt.number(i.failed)} failed` : ""}`,
    `👀 ${i.fmt.compact(reach?.value ?? 0)} people reached${reach && reach.delta.value ? ` (${sign(reach.delta.value)}${reach.delta.value}%)` : ""}`,
    ...(rate ? [`💬 ${i.fmt.percent(rate.value)} engagement${rate.delta.value ? ` (${sign(rate.delta.value)}${i.fmt.number(rate.delta.value)} pts)` : ""}`] : []),
    ...(i.best ? [`🏆 Best post: “${i.best.title}” (${i.fmt.percent(i.best.engagementRate)} engagement)`] : []),
    ...(i.learned ? [`💡 Learned: ${i.learned}`] : []),
    ...(i.learned && i.why ? [`🔎 Why: ${i.why}`] : []),
    ...(i.lesson ? [`📝 From your edits and rejections: ${i.lesson}`] : []),
    ...(i.experiments ?? []),
    `⏭️ Next 7 days: ${i.fmt.number(i.upcoming)} ${plural(i.upcoming, "post")} planned`,
  ];
  return { title: i.title, lines };
}

/* ---------- CSV ---------- */

/** The shown period as CSV: the KPIs (raw numbers), then one row per point with each platform's reach and engagement. */
export function resultsCsv(d: PeriodResults, platforms: readonly { id: string; name: string }[]): string {
  const rows: (string | number)[][] = [
    ["Metric", "Value", "Change", "Change unit"],
    ...d.kpis.map((k) => [k.label, k.value, k.delta.value, k.delta.unit]),
    [],
    [d.step === "day" ? "Day" : "Week starting", ...platforms.map((m) => `${m.name} reach`), ...platforms.map((m) => `${m.name} engagement rate (%)`)],
    ...d.points.map((p, i) => [p, ...platforms.map((m) => (d.reach[m.id as PlatformId]?.[i] === undefined ? "" : Math.round(d.reach[m.id as PlatformId]![i] * 1000))), ...platforms.map((m) => d.engagement[m.id as PlatformId]?.[i] ?? "")]),
  ];
  // Cells that start with = + - @ are quoted with a leading ' so spreadsheets don't run them as formulas.
  const cell = (c: string | number) => {
    const s = String(c);
    const safe = typeof c === "string" && /^[=+\-@]/.test(s) ? `'${s}` : s;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  return rows.map((r) => r.map(cell).join(",")).join("\r\n");
}
