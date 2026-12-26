/* Mock analytics API additions (F11): results for a period (7, 30 or 90 days), insight undo, and the
   "first week" progress for new workspaces. Numbers are derived from the fixture so every period agrees. */
import { BRAND } from "@contentbee/shared/brand";
import { addDays } from "@contentbee/shared/rules/region";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { addAudit, getDb, me, nextId, nowWall } from "../state";
import { regionFmt } from "@contentbee/shared/rules/region";
import { ruleExplanation, ruleLessons, type LearnSignal } from "@contentbee/shared/rules/learning";
import type { Kpi, Lesson } from "@contentbee/shared/types";
import { resultsCsv, type Period, type PeriodResults } from "@contentbee/shared/rules/analytics";
import { kpiDelta, kpiValue } from "@contentbee/shared/rules/kpi";
import { registry } from "@contentbee/shared/platforms/registry";
import { platformsInUse } from "@contentbee/shared/rules/workspace-platforms";
import { ApiError, read, write } from "./core";

export type { Period, PeriodResults } from "@contentbee/shared/rules/analytics";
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

export function periodResults(period: Period, platforms?: PlatformId[]): PeriodResults {
  const a = getDb().analytics;
  const all = Object.keys(a.reach) as PlatformId[];
  const ids = platforms?.length ? all.filter((id) => platforms.includes(id)) : all;
  // Counts follow the chosen platforms' share of reach (the fixture's KPIs are for every platform).
  const total = (list: PlatformId[]) => list.reduce((n, id) => n + a.reach[id]!.reduce((x, y) => x + y, 0), 0);
  const share = ids.length === all.length ? 1 : total(ids) / (total(all) || 1);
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
    const part = k.unit === "percent" || k.key === "posts_published" ? 1 : share;
    const value = k.unit === "percent" ? r1(k.value * s.k) : Math.round(k.value * s.k * part);
    const delta = { ...k.delta, value: k.delta.unit === "count" ? Math.round(k.delta.value * s.d) : r1(k.delta.value * s.d) };
    const spark = period === 7 ? k.spark.slice(-4) : period === 30 ? k.spark.slice(-5) : extendBack(k.spark, 5, 0.05);
    return { ...k, value, delta, spark };
  });
  return { period, kpis, points, step, reach, engagement, markers, updatedAt: `${nowWall().slice(0, 10)}T06:00` };
}

/* ---------- (A9) the learning loop in the demo: code's rules only (the real API adds the AI's) ---------- */

const pad = (n: number) => String(n).padStart(2, "0");
/** An hour as the workspace writes times. */
export const hourText = (h: number) => regionFmt(getDb().workspace.region, nowWall()).time(`${nowWall().slice(0, 10)}T${pad(h)}:00`);

/** Keeps a signal and learns from it at once (the demo has no worker). */
export function addSignal(s: Omit<LearnSignal, "id" | "at">): void {
  const db = getDb();
  (db.signals ??= []).unshift({ ...s, id: nextId("sig"), at: nowWall() } as LearnSignal);
  db.signals = db.signals.slice(0, 60);
  relearn();
}

/** Code's lessons from the demo's signals: an existing lesson keeps the owner's Undo. Returns how many are new. */
function relearn(): number {
  const db = getDb();
  const lessons = (db.analytics.lessons ??= []);
  let added = 0;
  for (const d of ruleLessons(db.signals ?? [], nowWall(), { hour: hourText })) {
    const id = `lesson-${d.key}`;
    const known = lessons.find((l) => l.id === id);
    if (known) Object.assign(known, { text: d.text, evidence: d.evidence, summary: d.summary, effect: d.effect });
    else {
      lessons.push({ id, area: d.area, text: d.text, evidence: d.evidence, summary: d.summary, by: "rules", undone: false, createdAt: nowWall(), effect: d.effect } satisfies Lesson);
      added++;
      addAudit(BRAND.name, "web", `Learned 1 lesson from the team's edits and rejections`);
    }
  }
  return added;
}

export const analyticsExtraApi = {
  /** (A9) Undo / Bring it back for a lesson: an undone lesson stops shaping the next plan and caption. */
  undoLesson: (id: string, undone = true) =>
    write(() => {
      const l = (getDb().analytics.lessons ?? []).find((x) => x.id === id);
      if (!l) throw new ApiError("That lesson is gone.", "not_found");
      l.undone = undone;
      addAudit(me().name, "web", `${undone ? "Undid" : "Brought back"} the lesson “${l.text}”`);
      return l;
    }),
  /** (A9) "Refresh": learns from the signals and explains insights that have no explanation (code's own in the demo). */
  learn: () =>
    write((): { by: "ai" | "rules"; added: number; explained: number; lessons: number } => {
      const a = getDb().analytics;
      const added = relearn();
      let explained = 0;
      for (const i of a.insights) {
        if (i.undone || i.explanation) continue;
        i.explanation = { text: ruleExplanation(i), by: "rules" };
        explained++;
      }
      return { by: "rules", added, explained, lessons: (a.lessons ?? []).length };
    }),
  period: (period: Period, platforms?: PlatformId[]) =>
    read("page", () => periodResults(period, platforms), () => ({ period, kpis: [], points: [], step: "week" as const, reach: {}, engagement: {}, markers: [], updatedAt: nowWall() })),
  /** New workspaces: how far into the first week they are. */
  firstWeek: () =>
    read("shell", () => {
      const db = getDb();
      const since = addDays(nowWall().slice(0, 10), -6);
      const pub = db.posts.filter((p) => p.status === "published" && p.scheduledAt.slice(0, 10) >= since);
      const days = new Set(pub.map((p) => p.scheduledAt.slice(0, 10))).size;
      return { day: Math.min(7, Math.max(1, days)), published: pub.length };
    }, () => ({ day: 1, published: 0 })),
  /** (B10) The shown period as a CSV file (the server makes the same file on the real API). */
  exportCsv: async (period: Period, only?: PlatformId[]) => {
    const db = getDb();
    const mine = platformsInUse(db.accounts.map((a) => a.platform), db.posts.flatMap((p) => p.platforms));
    const platforms = mine.filter((id) => !only?.length || only.includes(id)).map((id) => ({ id, name: registry.manifest(id).name }));
    const csv = await read("page", () => resultsCsv(periodResults(period, only), platforms), () => "");
    return { blob: new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" }), filename: `${BRAND.slug}-results-${period}-days-${nowWall().slice(0, 10)}.csv` };
  },
  /** (B10) The weekly report as a PDF (built in the browser with the same builder the server uses). */
  reportPdf: async () => {
    const report = await read("page", () => getDb().weeklyReport, () => ({ title: "", lines: [] as string[] }));
    const { weeklyReportPdf } = await import("@contentbee/shared/rules/report-pdf");
    const db = getDb();
    const locale = db.workspace.region.locale;
    const bytes = await weeklyReportPdf({ workspace: db.workspace.name, report, kpis: periodResults(7).kpis, value: (k) => kpiValue(k, locale), delta: (k) => kpiDelta(k, locale), madeOn: `Made on ${nowWall().replace("T", " ")}` });
    return { blob: new Blob([bytes as BlobPart], { type: "application/pdf" }), filename: `${BRAND.slug}-weekly-report-${nowWall().slice(0, 10)}.pdf` };
  },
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
