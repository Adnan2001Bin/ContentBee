/* Handlers for the B5 routes: media uploads, the library, file redirects and public links. */
import type { z } from "zod";
import type { MediaFileQuerySchema, MediaListQuerySchema, StartUploadInputSchema } from "@contentbee/shared/contract";
import type { Handlers, WorkspaceCtx } from "../plugins/contract";
import type { ServiceDeps } from "../services/common";
import * as media from "../services/media";

type In<S extends z.ZodType> = z.infer<S>;
const ws = (c: unknown) => c as WorkspaceCtx;

export function b5Handlers(d: ServiceDeps): Handlers {
  return {
    "media.start": (ctx, { body }) => media.start(d, ws(ctx), body as In<typeof StartUploadInputSchema>),
    "media.complete": (ctx, { params }) => media.complete(d, ws(ctx), params.id),
    "media.get": (ctx, { params }) => media.get(d, ws(ctx), params.id),
    "media.list": (ctx, { query }) => media.list(d, ws(ctx), query as In<typeof MediaListQuerySchema>),
    "media.remove": (ctx, { params }) => media.remove(d, ws(ctx), params.id),
    "media.file": (ctx, { params, query }) => media.signedFile(d, ws(ctx), params.id, (query as In<typeof MediaFileQuerySchema>).v),
    "media.publicFile": (_ctx, { params }) => media.publicFile(d, params.token),
  };
}
