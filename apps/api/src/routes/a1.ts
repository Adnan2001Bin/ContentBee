/* Handlers for the A1 routes: AI usage against the caps, and one AI job's state (its result once done). */
import type { Ctx, Handlers, WorkspaceCtx } from "../plugins/contract";
import * as ai from "../services/ai";
import type { ServiceDeps } from "../services/common";

const ws = (c: Ctx) => c as WorkspaceCtx;

export function a1Handlers(d: ServiceDeps): Handlers {
  return {
    "ai.usage": (ctx) => ai.usage(d, ws(ctx)),
    "ai.job": (ctx, { params }) => ai.job(d, ws(ctx), params.id),
  };
}
