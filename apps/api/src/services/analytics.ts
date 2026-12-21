/* Analytics (api.md §2.8, B10): read from the rollups, best-time grid and insights the worker builds from collected
   metrics (engine `rebuildIn`). The CSV and the weekly PDF are made here; nothing is fetched from a platform on a
   page view. */
import { analyticsRepo, automationRepo, learningRepo, withWorkspace, workspacesRepo } from "@contentbee/db";
import { startLearning, type JobView } from "@contentbee/ai";
import { analyticsPlace, insightExplanation, LEARN_DAYS, metricPosts, resultsFor, weeklyReportFor } from "@contentbee/engine";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { firstWeek as firstWeekOf, formatName, lift, resultsCsv, type FirstWeek, type Period, type PeriodResults } from "@contentbee/shared/rules/analytics";
import { wallTimeToInstant } from "@contentbee/shared/rules/format";
import { kpiDelta, kpiValue } from "@contentbee/shared/rules/kpi";
import { addDays } from "@contentbee/shared/rules/region";
import { weeklyReportPdf } from "@contentbee/shared/rules/report-pdf";
import type { Analytics, Insight, Lesson, LessonArea, LessonEffect, LessonEvidence, WallTime, WeeklyReport } from "@contentbee/shared/types";
import { instantToWallTime } from "@contentbee/shared/rules/format";
import { aiOn } from "./ai";
import { HttpError } from "../errors";
import type { WorkspaceCtx } from "../plugins/contract";
import { audit, type ServiceDeps } from "./common";

export type PeriodQuery = { period: Period; platform?: PlatformId | PlatformId[] };
export type FileOut = { body: Buffer; mime: string; filename: string };

const platformsOf = (q: PeriodQuery) => (q.platform === undefined ? undefined : Array.isArray(q.platform) ? q.platform : [q.platform]);
const toInsight = (r: analyticsRepo.InsightRow): Insight => {
  const key = (r.source as { key?: string } | null)?.key;
  return { id: r.id, label: r.label as Insight["label"], title: r.title, evidence: r.evidence, change: r.change, undone: r.undone, explanation: insightExplanation(r), ...(key ? { key } : {}) };
};
/** (A9) A lesson as the page shows it (its evidence is the snapshot kept when it was learned). */
const toLesson = (r: learningRepo.LessonRow, tz: string): Lesson => ({
  id: r.id,
  area: r.area as LessonArea,
  text: r.text,
  evidence: (r.evidence ?? []) as LessonEvidence[],
  summary: r.summary,
  by: r.by === "ai" ? "ai" : "rules",
  undone: r.undone,
  createdAt: instantToWallTime(r.createdAt, tz) as WallTime,
  effect: (r.effect ?? null) as LessonEffect | null,
});

export function overview(d: ServiceDeps, ctx: WorkspaceCtx): Promise<Analytics> {
  return withWorkspace(d.db, ctx.workspaceId, async (s) => {
    const p = await analyticsPlace(s, d.clock.now());
    const p30 = resultsFor(p, 30);
    const p90 = resultsFor(p, 90);
    const keep = 8;
    const cut = p90.points.length - keep;
    const slice = (r: PeriodResults["reach"]) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v!.slice(cut)])) as PeriodResults["reach"];
    const since = wallTimeToInstant(`${addDays(p.today, -LEARN_DAYS)}T00:00`, p.region.timezone);
    const posts = (await metricPosts(s, since, p.region.timezone)).filter((x) => x.measured && x.reach > 0);
    return {
      kpis: p30.kpis,
      weeks: p90.points.slice(cut),
      reach: p30.kpis.length ? slice(p90.reach) : {},
      engagement: p30.kpis.length ? slice(p90.engagement) : {},
      markers: p30.kpis.length ? p90.markers.filter((m) => m.index >= cut).map((m) => ({ ...m, index: m.index - cut })) : [],
      byFormat: lift(posts, (x) => formatName(x.format)),
      byPillar: lift(posts.filter((x) => x.pillar), (x) => x.pillar),
      insights: (await analyticsRepo.listInsights(s)).map(toInsight),
      lessons: (await learningRepo.listLessons(s)).map((r) => toLesson(r, p.region.timezone)),
      bestTime: await automationRepo.bestTimes(s),
    };
  });
}

export function period(d: ServiceDeps, ctx: WorkspaceCtx, q: PeriodQuery): Promise<PeriodResults> {
  return withWorkspace(d.db, ctx.workspaceId, async (s) => resultsFor(await analyticsPlace(s, d.clock.now()), q.period, platformsOf(q)));
}

export function firstWeek(d: ServiceDeps, ctx: WorkspaceCtx): Promise<FirstWeek> {
  return withWorkspace(d.db, ctx.workspaceId, async (s) => {
    const p = await analyticsPlace(s, d.clock.now());
    return firstWeekOf(p.days, p.today);
  });
}

export function weeklyReport(d: ServiceDeps, ctx: WorkspaceCtx): Promise<WeeklyReport> {
  return withWorkspace(d.db, ctx.workspaceId, async (s) => (await weeklyReportFor(s, await analyticsPlace(s, d.clock.now()))).report);
}

export function undoInsight(d: ServiceDeps, ctx: WorkspaceCtx, id: string, undone: boolean): Promise<Insight> {
  return withWorkspace(d.db, ctx.workspaceId, async (s) => {
    const r = await analyticsRepo.setInsightUndone(s, id, undone);
    if (!r) throw new HttpError("not_found", "That insight is gone.");
    await audit(s, ctx, undone ? "insight.undo" : "insight.redo", `${undone ? "Undid" : "Brought back"} the plan change “${r.change}”`, { type: "insight", id });
    return toInsight(r);
  });
}

/** (A9) Undo / Bring it back for a lesson: an undone lesson stops shaping the next plan and caption at once. */
export function undoLesson(d: ServiceDeps, ctx: WorkspaceCtx, id: string, undone: boolean): Promise<Lesson> {
  return withWorkspace(d.db, ctx.workspaceId, async (s) => {
    const r = await learningRepo.setLessonUndone(s, id, undone);
    if (!r) throw new HttpError("not_found", "That lesson is gone.");
    await audit(s, ctx, undone ? "lesson.undo" : "lesson.redo", `${undone ? "Undid" : "Brought back"} the lesson “${r.text}”`, { type: "lesson", id });
    const p = await analyticsPlace(s, d.clock.now());
    return toLesson(r, p.region.timezone);
  });
}

/** (A9) "Refresh what the AI learned": the learning job (lessons and explanations); code's rules right away when the
 *  AI is off. */
export function learn(d: ServiceDeps, ctx: WorkspaceCtx): Promise<JobView> {
  return startLearning({ db: d.db, clock: d.clock, rt: aiOn(d) ? d.ai! : null }, { workspaceId: ctx.workspaceId, memberId: ctx.member.id });
}

export function exportCsv(d: ServiceDeps, ctx: WorkspaceCtx, q: PeriodQuery): Promise<FileOut> {
  return withWorkspace(d.db, ctx.workspaceId, async (s) => {
    const p = await analyticsPlace(s, d.clock.now());
    const only = platformsOf(q);
    const platforms = registry.enabled().filter((m) => !only || only.includes(m.id)).map((m) => ({ id: m.id, name: m.name }));
    // A byte-order mark so spreadsheet apps read the names as UTF-8.
    const csv = `\uFEFF${resultsCsv(resultsFor(p, q.period, only), platforms)}`;
    return { body: Buffer.from(csv, "utf8"), mime: "text/csv; charset=utf-8", filename: `contentbee-results-${q.period}-days-${p.today}.csv` };
  });
}

export function reportPdf(d: ServiceDeps, ctx: WorkspaceCtx): Promise<FileOut> {
  return withWorkspace(d.db, ctx.workspaceId, async (s) => {
    const p = await analyticsPlace(s, d.clock.now());
    const { report, week } = await weeklyReportFor(s, p);
    const bytes = await weeklyReportPdf({
      workspace: (await workspacesRepo.getCurrent(s))?.name || "ContentBee",
      report,
      kpis: week.kpis,
      value: (k) => kpiValue(k, p.region.locale),
      delta: (k) => kpiDelta(k, p.region.locale),
      madeOn: `Made on ${p.fmt.longDate(p.updatedAt)}, ${p.fmt.time(p.updatedAt)}`,
    });
    return { body: Buffer.from(bytes), mime: "application/pdf", filename: `contentbee-weekly-report-${p.today}.pdf` };
  });
}
