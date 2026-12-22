/* Handlers for the B7 routes: connected accounts and the publishing queue. The contract plugin has already checked the
   session, the workspace and the role. */
import type { z } from "zod";
import type { AddAccountInputSchema, CompleteConnectInputSchema, ConnectInputSchema, RetryInputSchema, ConfirmPostedInputSchema, MissedChoiceInputSchema } from "@contentbee/shared/contract";
import type { FastifyRequest } from "fastify";
import { HttpError } from "../errors";
import type { Ctx, Handlers, WorkspaceCtx } from "../plugins/contract";
import type { ServiceDeps } from "../services/common";
import * as pub from "../services/publishing";

type In<S extends z.ZodType> = z.infer<S>;
const ws = (c: Ctx) => c as WorkspaceCtx;

function idempotencyKey(req: FastifyRequest): string | undefined {
  const raw = req.headers["idempotency-key"];
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  if (raw.length > 100 || !/^[\w-]+$/.test(raw)) throw new HttpError("invalid", "That Idempotency-Key isn't valid.", { "idempotency-key": "invalid" });
  return raw;
}

export function b7Handlers(d: ServiceDeps): Handlers {
  return {
    "accounts.list": (ctx) => pub.listAccounts(d, ws(ctx)),
    "accounts.connect": (ctx, { body }) => pub.connect(d, ws(ctx), (body as In<typeof ConnectInputSchema>).platform),
    "accounts.completeConnect": (ctx, { body }) => {
      const b = body as In<typeof CompleteConnectInputSchema>;
      return pub.complete(d, ws(ctx), b.platform, b.state, b.code);
    },
    "accounts.add": (ctx, { body }) => pub.add(d, ws(ctx), body as In<typeof AddAccountInputSchema>),
    "accounts.disconnect": (ctx, { params }) => pub.disconnect(d, ws(ctx), params.id),
    "accounts.reconnect": (ctx, { params }) => pub.reconnect(d, ws(ctx), params.id),

    "publishing.jobs": (ctx) => pub.jobs(d, ws(ctx)),
    "publishing.publishNow": (ctx, { params }) => pub.publishNow(d, ws(ctx), params.id, idempotencyKey(ctx.req)),
    "publishing.retry": (ctx, { params, body }) => pub.retry(d, ws(ctx), params.id, !!(body as In<typeof RetryInputSchema>)?.smallerImage, !!(body as In<typeof RetryInputSchema>)?.repost),
    "publishing.missed": (ctx, { params, body }) => pub.missed(d, ws(ctx), params.id, (body as In<typeof MissedChoiceInputSchema>).choice),
    "publishing.confirm": (ctx, { params, body }) => pub.confirm(d, ws(ctx), params.id, (body as In<typeof ConfirmPostedInputSchema>)?.url ?? null),
  };
}
