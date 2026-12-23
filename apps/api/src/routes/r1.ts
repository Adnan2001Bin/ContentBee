/* (R1) Handlers for trend reading (Settings → Trend reading, onboarding). The contract plugin has already checked the
   session, the workspace and the role. */
import type { z } from "zod";
import type { ResumeTrendsInputSchema, SaveTrendsInputSchema } from "@contentbee/shared/contract";
import type { Ctx, Handlers, WorkspaceCtx } from "../plugins/contract";
import type { ServiceDeps } from "../services/common";
import * as trends from "../services/trends";
import { aiHttpError } from "../services/ai";

type In<S extends z.ZodType> = z.infer<S>;
const ws = (c: Ctx) => c as WorkspaceCtx;

export function r1Handlers(d: ServiceDeps): Handlers {
  return {
    "trends.get": (ctx) => trends.status(d, ws(ctx)),
    "trends.save": (ctx, { body }) => trends.save(d, ws(ctx), body as In<typeof SaveTrendsInputSchema>),
    "trends.resume": (ctx, { body }) => trends.resume(d, ws(ctx), (body as In<typeof ResumeTrendsInputSchema>).platform),
    "trends.suggest": (ctx) => trends.suggest(d, ws(ctx)),
    // (R3) "Check now" (202 + the job)
    "trends.check": (ctx) => trends.checkNow(d, ws(ctx)).catch((e: unknown) => Promise.reject(aiHttpError(e))),
  };
}
