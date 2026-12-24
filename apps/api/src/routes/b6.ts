/* Handlers for the B6 routes: the clock, posts (calendar, studio, approvals), campaigns, research, automation, video.
   Each one maps the request to a service; the contract plugin has already checked the session, the workspace and the role. */
import type { z } from "zod";
import type {
  ApproveInputSchema,
  ApproveManyInputSchema,
  AutomationPatchSchema,
  CampaignCreateInputSchema,
  CampaignInputSchema,
  CampaignPatchSchema,
  CreatePostInputSchema,
  GenerateWeekInputSchema,
  PostDraftSchema,
  PostFilterQuerySchema,
  RejectInputSchema,
  RescheduleInputSchema,
  RewriteInputSchema,
  UseOptionInputSchema,
  GenerateInputSchema,
  ToggleIdeaInputSchema,
  VideoMakeInputSchema,
  VideoRenderInputSchema,
  VideoPatchSchema,
} from "@contentbee/shared/contract";
import type { FastifyRequest } from "fastify";
import { HttpError } from "../errors";
import type { Ctx, Handlers, WorkspaceCtx } from "../plugins/contract";
import * as automation from "../services/automation";
import type { ServiceDeps } from "../services/common";
import * as planning from "../services/planning";
import * as posts from "../services/posts";
import { aiHttpError } from "../services/ai";
import { usageNotice } from "../services/billing";

type In<S extends z.ZodType> = z.infer<S>;
const ws = (c: Ctx) => c as WorkspaceCtx;

/** `If-Match: <version>` (quotes allowed). Missing = last write wins, like the mock. */
function ifMatch(req: FastifyRequest): number | undefined {
  const raw = req.headers["if-match"];
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  const n = Number(raw.replace(/^W\//, "").replace(/"/g, "").trim());
  if (!Number.isInteger(n) || n < 1) throw new HttpError("invalid", "That version isn't valid.", { "if-match": "invalid" });
  return n;
}

/** `Idempotency-Key`: the same key returns the first result. */
function idempotencyKey(req: FastifyRequest): string | undefined {
  const raw = req.headers["idempotency-key"];
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  if (raw.length > 100 || !/^[\w-]+$/.test(raw)) throw new HttpError("invalid", "That Idempotency-Key isn't valid.", { "idempotency-key": "invalid" });
  return raw;
}

export function b6Handlers(d: ServiceDeps): Handlers {
  const after = (ctx: Ctx) => async <T>(r: T): Promise<T> => {
    await usageNotice(d, ws(ctx).workspaceId);
    return r;
  };
  return {
    "clock.now": (ctx) => automation.clock(d, ws(ctx)),

    "posts.list": (ctx, { query }) => posts.list(d, ws(ctx), query as In<typeof PostFilterQuerySchema>),
    "posts.counts": (ctx) => posts.counts(d, ws(ctx)),
    "posts.get": (ctx, { params }) => posts.get(d, ws(ctx), params.id),
    "posts.qualityChecks": (ctx, { params }) => posts.qualityChecks(d, ws(ctx), params.id),
    "posts.create": (ctx, { body }) => posts.create(d, ws(ctx), body as In<typeof CreatePostInputSchema>, idempotencyKey(ctx.req)),
    "posts.save": (ctx, { params, body }) => posts.save(d, ws(ctx), params.id, body as In<typeof PostDraftSchema>, ifMatch(ctx.req)),
    "posts.submit": (ctx, { params, body }) => posts.submit(d, ws(ctx), params.id, body as In<typeof PostDraftSchema>, ifMatch(ctx.req)),
    "posts.approve": (ctx, { params, body }) => posts.approve(d, ws(ctx), params.id, (body as In<typeof ApproveInputSchema>).via),
    // (I1) approve without the photo: a text post where the platforms take one
    "posts.approveWithoutMedia": (ctx, { params, body }) => posts.approveWithoutMedia(d, ws(ctx), params.id, (body as In<typeof ApproveInputSchema>).via),
    "posts.reject": (ctx, { params, body }) => {
      const b = body as In<typeof RejectInputSchema>;
      return posts.reject(d, ws(ctx), params.id, b.reason, b.via);
    },
    "posts.approveMany": (ctx, { body }) => posts.approveMany(d, ws(ctx), (body as In<typeof ApproveManyInputSchema>).ids),
    "posts.unapprove": (ctx, { params }) => posts.unapprove(d, ws(ctx), params.id),
    "posts.reschedule": (ctx, { params, body }) => posts.reschedule(d, ws(ctx), params.id, (body as In<typeof RescheduleInputSchema>).at),
    "posts.remove": (ctx, { params }) => posts.remove(d, ws(ctx), params.id),
    "posts.restore": (ctx, { params }) => posts.restore(d, ws(ctx), params.id),
    "posts.generateWeek": (ctx, { body }) => planning.generateWeek(d, ws(ctx), (body as In<typeof GenerateWeekInputSchema>).date).catch((e: unknown) => Promise.reject(aiHttpError(e))),
    "posts.rewrite": (ctx, { body }) => posts.rewrite(d, ws(ctx), body as In<typeof RewriteInputSchema>),
    // (A7) a job (202) the page follows; the AI being off answers with the stand-in as a finished job
    "posts.newImage": (ctx, { params }) => posts.newImage(d, ws(ctx), params.id).catch((e: unknown) => Promise.reject(aiHttpError(e))),
    // (A7.5 browser test) the same job with keep: the current design again (the product's current name and price)
    "posts.rerenderImage": (ctx, { params }) => posts.rerenderImage(d, ws(ctx), params.id).catch((e: unknown) => Promise.reject(aiHttpError(e))),
    "posts.generate": async (ctx, { params, body }) => {
      try {
        return await posts.generate(d, ws(ctx), params.id, (body as In<typeof GenerateInputSchema> | undefined)?.brief);
      } catch (e) {
        throw aiHttpError(e);
      }
    },
    "posts.useOption": (ctx, { params, body }) => posts.useOption(d, ws(ctx), params.id, body as In<typeof UseOptionInputSchema>),
    "posts.review": (ctx, { params }) => posts.review(d, ws(ctx), params.id),

    "campaigns.list": (ctx) => planning.listCampaigns(d, ws(ctx)),
    "campaigns.get": (ctx, { params }) => planning.getCampaign(d, ws(ctx), params.id),
    "campaigns.propose": (ctx, { body }) => planning.propose(d, ws(ctx), body as In<typeof CampaignInputSchema>).catch((e: unknown) => Promise.reject(aiHttpError(e))),
    "campaigns.create": (ctx, { body }) => planning.createCampaign(d, ws(ctx), body as In<typeof CampaignCreateInputSchema>),
    "campaigns.update": (ctx, { params, body }) => planning.updateCampaign(d, ws(ctx), params.id, body as In<typeof CampaignPatchSchema>),
    "campaigns.duplicate": (ctx, { params }) => planning.duplicateCampaign(d, ws(ctx), params.id),
    "campaigns.fillSlots": (ctx, { params }) => planning.fillSlots(d, ws(ctx), params.id).catch((e: unknown) => Promise.reject(aiHttpError(e))),

    "research.get": (ctx) => planning.research(d, ws(ctx)),
    "research.run": async (ctx) => {
      try {
        return await planning.runResearch(d, ws(ctx));
      } catch (e) {
        throw aiHttpError(e);
      }
    },
    // (B11a) after new posts: the plan-usage notice at 80% / 100%
    "research.toggleFinding": (ctx, { params }) => planning.toggleFinding(d, ws(ctx), params.id).then(after(ctx)),
    "research.toggleIdea": (ctx, { body }) => planning.toggleIdea(d, ws(ctx), (body as In<typeof ToggleIdeaInputSchema>).idea).then(after(ctx)),
    "research.addTopIdeas": (ctx) => planning.addTopIdeas(d, ws(ctx)).then(after(ctx)),

    "automation.get": (ctx) => automation.getRules(d, ws(ctx)),
    "automation.update": (ctx, { body }) => automation.updateRules(d, ws(ctx), body as In<typeof AutomationPatchSchema> as automation.RulesPatch),
    "automation.resetRules": (ctx) => automation.resetRules(d, ws(ctx)),

    "video.get": (ctx, { params }) => automation.getVideo(d, ws(ctx), params.id),
    "video.make": (ctx, { params, body }) => automation.makeVideo(d, ws(ctx), params.id, (body as In<typeof VideoMakeInputSchema>).template),
    "video.update": (ctx, { params, body }) => automation.updateVideo(d, ws(ctx), params.id, body as In<typeof VideoPatchSchema>),
    "video.render": (ctx, { params, body }) => automation.renderVideo(d, ws(ctx), params.id, "web", { fresh: !!(body as In<typeof VideoRenderInputSchema> | undefined)?.fresh }),
    "video.use": (ctx, { params }) => automation.useVideo(d, ws(ctx), params.id),
    "video.keep": (ctx, { params }) => automation.keepVideo(d, ws(ctx), params.id),
  };
}
