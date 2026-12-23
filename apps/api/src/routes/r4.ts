/* (R4) Handlers for the comment helper (Approvals → Comments). The contract plugin has already checked the session,
   the workspace and the role (approve for decisions). */
import type { z } from "zod";
import type { ApproveCommentInputSchema } from "@contentbee/shared/contract";
import type { Ctx, Handlers, WorkspaceCtx } from "../plugins/contract";
import type { ServiceDeps } from "../services/common";
import * as comments from "../services/comments";

type In<S extends z.ZodType> = z.infer<S>;
const ws = (c: Ctx) => c as WorkspaceCtx;

export function r4Handlers(d: ServiceDeps): Handlers {
  return {
    "comments.list": (ctx) => comments.list(d, ws(ctx)),
    "comments.approve": (ctx, { body, params }) => comments.approve(d, ws(ctx), (params as { id: string }).id, body as In<typeof ApproveCommentInputSchema>),
    "comments.skip": (ctx, { params }) => comments.skip(d, ws(ctx), (params as { id: string }).id),
  };
}
