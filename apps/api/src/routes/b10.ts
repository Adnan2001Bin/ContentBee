/* Handlers for the B10 routes: analytics overview, a period, the first week, the weekly report, insight undo, and
   the CSV and PDF downloads. */
import type { Ctx, Handlers, WorkspaceCtx } from "../plugins/contract";
import type { ServiceDeps } from "../services/common";
import * as analytics from "../services/analytics";

const ws = (c: Ctx) => c as WorkspaceCtx;

export function b10Handlers(d: ServiceDeps): Handlers {
  return {
    "analytics.get": (ctx) => analytics.overview(d, ws(ctx)),
    "analytics.period": (ctx, { query }) => analytics.period(d, ws(ctx), query as analytics.PeriodQuery),
    "analytics.firstWeek": (ctx) => analytics.firstWeek(d, ws(ctx)),
    "analytics.weeklyReport": (ctx) => analytics.weeklyReport(d, ws(ctx)),
    "analytics.undoInsight": (ctx, { params, body }) => analytics.undoInsight(d, ws(ctx), params.id, (body as { undone: boolean }).undone),
    "analytics.undoLesson": (ctx, { params, body }) => analytics.undoLesson(d, ws(ctx), params.id, (body as { undone: boolean }).undone),
    "analytics.learn": (ctx) => analytics.learn(d, ws(ctx)),
    "analytics.exportCsv": (ctx, { query }) => analytics.exportCsv(d, ws(ctx), query as analytics.PeriodQuery),
    "analytics.reportPdf": (ctx) => analytics.reportPdf(d, ws(ctx)),
  };
}
