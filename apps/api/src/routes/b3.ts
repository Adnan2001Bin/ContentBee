/* Handlers for the B3 routes in the contract (auth itself is Better Auth, see auth/routes.ts). Each handler only maps
   the request to a service; the contract plugin has already checked the session, the workspace and the role. */
import type { z } from "zod";
import type {
  AcceptInviteInputSchema,
  ClientCreateInputSchema,
  InviteInputSchema,
  PauseInputSchema,
  SetModeInputSchema,
  SetRoleInputSchema,
  WorkspacePatchSchema,
} from "@contentbee/shared/contract";
import type { Handlers, WorkspaceCtx } from "../plugins/contract";
import type { ServiceDeps } from "../services/common";
import * as clients from "../services/clients";
import * as members from "../services/members";
import { acceptInvite } from "../services/provision";
import * as session from "../services/session";
import * as workspace from "../services/workspace";

type In<S extends z.ZodType> = z.infer<S>;
const ws = (c: unknown) => c as WorkspaceCtx; // workspace routes always have a member (checked by the contract plugin)

export function b3Handlers(d: ServiceDeps): Handlers {
  return {
    "session.me": (ctx) => session.me(d, ctx),
    "invites.accept": (ctx, { body }) => acceptInvite(d, ctx.user, (body as In<typeof AcceptInviteInputSchema>).token),
    "clients.list": (ctx) => clients.list(d, ctx),

    "members.list": (ctx) => members.list(d, ws(ctx)),
    "members.invite": (ctx, { body }) => members.invite(d, ws(ctx), body as In<typeof InviteInputSchema>),
    "members.resend": (ctx, { params }) => members.resend(d, ws(ctx), params.id),
    "members.setRole": (ctx, { params, body }) => members.setRole(d, ws(ctx), params.id, (body as In<typeof SetRoleInputSchema>).role),
    "members.remove": (ctx, { params }) => members.remove(d, ws(ctx), params.id),
    "members.transferOwnership": (ctx, { params }) => members.transferOwnership(d, ws(ctx), params.id),
    "members.setTelegram": (ctx, { params }) => members.unlinkTelegram(d, ws(ctx), params.id),

    "workspace.get": (ctx) => workspace.get(d, ws(ctx)),
    "workspace.update": (ctx, { body }) => workspace.update(d, ws(ctx), body as In<typeof WorkspacePatchSchema>),
    "workspace.setMode": (ctx, { params, body }) => workspace.setMode(d, ws(ctx), params.platform, (body as In<typeof SetModeInputSchema>).mode),
    "workspace.pause": (ctx, { body }) => workspace.pause(d, ws(ctx), (body as In<typeof PauseInputSchema>).until),
    "workspace.resume": (ctx) => workspace.resume(d, ws(ctx)),

    "clients.overview": (ctx) => clients.overview(d, ws(ctx)),
    "clients.create": (ctx, { body }) => clients.create(d, ws(ctx), body as In<typeof ClientCreateInputSchema>),
  };
}
