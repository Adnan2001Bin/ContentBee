/* Mock analytics API additions (F11): results for a period (7, 30 or 90 days), insight undo, and the
   "first week" progress for new workspaces. Numbers are derived from the fixture so every period agrees. */
import { addDays } from "@contentbee/shared/rules/region";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { addAudit, getDb, me, nowWall } from "../state";
import type { Kpi } from "@contentbee/shared/types";
import { ApiError, read, write } from "./core";

export type Period = 7 | 30 | 90;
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

const r1 = (n: number) => Math.round(n * 10) / 10;
/** Share of a week's reach on each day, Monday first. */
const DAY_SHARE = [0.12, 0.13, 0.14, 0.14, 0.15, 0.17, 0.15];
const DAY_ER = [-0.2, -0.1, 0, 0.1, 0.1, 0.3, 0.2];
/** How each KPI scales from the 30-day fixture. */
const SCALE: Record<Period, Record<Kpi["key"], { k: number; d: number }>> = {
  7: { reach: { k: 0.26, d: 0.7 }, engagement_rate: { k: 1.04, d: 0.5 }, link_clicks: { k: 0.27, d: 1.2 }, followers_gained: { k: 0.24, d: 0.6 }, posts_published: { k: 0.27, d: 0.5 } },
  30: { reach: { k: 1, d: 1 }, engagement_rate: { k: 1, d: 1 }, link_clicks: { k: 1, d: 1 }, followers_gained: { k: 1, d: 1 }, posts_published: { k: 1, d: 1 } },
  90: { reach: { k: 2.6, d: 1.7 }, engagement_rate: { k: 0.93, d: 1.6 }, link_clicks: { k: 2.8, d: 1.9 }, followers_gained: { k: 2.7, d: 1.5 }, posts_published: { k: 2.9, d: 2 } },
};

function extendBack(values: number[], n: number, drop: number) {
  const out = [...values];
  for (let i = 0; i < n; i++) out.unshift(r1(out[0] * (1 - drop)));
  return out;
}

export function periodResults(period: Period): PeriodResults {
  const a = getDb().analytics;
  const ids = Object.keys(a.reach) as PlatformId[];
  const reach: PeriodResults["reach"] = {};
  const engagement: PeriodResults["engagement"] = {};
  let points: string[];
  let markers = a.markers;
  let step: PeriodResults["step"] = "week";
  if (period === 7) {
    step = "day";
    const start = a.weeks.at(-1)!;
    points = DAY_SHARE.map((_, i) => addDays(start, i));
    for (const id of ids) {
      reach[id] = DAY_SHARE.map((s) => r1(a.reach[id]!.at(-1)! * s * 7 / 7));
      engagement[id] = DAY_ER.map((d) => r1(a.engagement[id]!.at(-1)! + d));
    }
    markers = [];
  } else if (period === 30) {
    const from = a.weeks.length - 5;
    points = a.weeks.slice(from);
    for (const id of ids) { reach[id] = a.reach[id]!.slice(from); engagement[id] = a.engagement[id]!.slice(from); }
    markers = a.markers.filter((m) => m.index >= from).map((m) => ({ ...m, index: m.index - from }));
  } else {
    const extra = 13 - a.weeks.length;
    points = [...Array.from({ length: extra }, (_, i) => addDays(a.weeks[0], -7 * (extra - i))), ...a.weeks];
    for (const id of ids) { reach[id] = extendBack(a.reach[id]!, extra, 0.04); engagement[id] = extendBack(a.engagement[id]!, extra, 0.03); }
    markers = a.markers.map((m) => ({ ...m, index: m.index + extra }));
  }
  const kpis = a.kpis.map((k) => {
    const s = SCALE[period][k.key];
    const value = k.unit === "percent" ? r1(k.value * s.k) : Math.round(k.value * s.k);
    const delta = { ...k.delta, value: k.delta.unit === "count" ? Math.round(k.delta.value * s.d) : r1(k.delta.value * s.d) };
    const spark = period === 7 ? k.spark.slice(-4) : period === 30 ? k.spark.slice(-5) : extendBack(k.spark, 5, 0.05);
    return { ...k, value, delta, spark };
  });
  return { period, kpis, points, step, reach, engagement, markers, updatedAt: `${nowWall().slice(0, 10)}T06:00` };
}

export const analyticsExtraApi = {
  period: (period: Period) =>
    read("page", () => periodResults(period), () => ({ period, kpis: [], points: [], step: "week" as const, reach: {}, engagement: {}, markers: [], updatedAt: nowWall() })),
  /** New workspaces: how far into the first week they are. */
  firstWeek: () =>
    read("shell", () => {
      const db = getDb();
      const since = addDays(nowWall().slice(0, 10), -6);
      const pub = db.posts.filter((p) => p.status === "published" && p.scheduledAt.slice(0, 10) >= since);
      const days = new Set(pub.map((p) => p.scheduledAt.slice(0, 10))).size;
      return { day: Math.min(7, Math.max(1, days)), published: pub.length };
    }, () => ({ day: 1, published: 0 })),
  /** Reverse (or bring back) the plan change an insight made. */
  undoInsight: (index: number, undone = true) =>
    write(() => {
      const ins = getDb().analytics.insights[index];
      if (!ins) throw new ApiError("That insight is gone.", "not_found");
      ins.undone = undone;
      addAudit(me().name, "web", `${undone ? "Undid" : "Brought back"} the plan change “${ins.change}”`);
      return ins;
    }),
};
