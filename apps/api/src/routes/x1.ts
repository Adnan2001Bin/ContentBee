/* (X1) Handlers for the browser route's routes (Settings → Accounts). The contract plugin has already checked the
   session, the workspace and the role. */
import type { z } from "zod";
import type { LinkBrowserAccountInputSchema, PauseBrowserInputSchema, PlatformNoticeInputSchema, ScanInputSchema, SetRouteInputSchema } from "@contentbee/shared/contract";
import type { Ctx, Handlers, WorkspaceCtx } from "../plugins/contract";
import type { ServiceDeps } from "../services/common";
import * as browser from "../services/browser";

type In<S extends z.ZodType> = z.infer<S>;
const ws = (c: Ctx) => c as WorkspaceCtx;

export function x1Handlers(d: ServiceDeps): Handlers {
  const gw = () => d.browserGateway ?? null;
  return {
    "browser.status": (ctx) => browser.status(d, ws(ctx)),
    "browser.setRoute": (ctx, { body }) => browser.setRoute(d, ws(ctx), body as In<typeof SetRouteInputSchema>, gw()),
    "browser.pairCode": (ctx) => browser.pairCode(d, ws(ctx)),
    "browser.disconnect": (ctx, { params }) => browser.disconnect(d, ws(ctx), params.id, gw()),
    "browser.pause": (ctx, { body }) => browser.pause(d, ws(ctx), (body as In<typeof PauseBrowserInputSchema>).paused, gw()),
    "browser.notice": (ctx, { body }) => browser.acceptNotice(d, ws(ctx), body as In<typeof PlatformNoticeInputSchema>),
    "browser.scan": (ctx, { body }) => browser.scan(d, ws(ctx), gw(), body as In<typeof ScanInputSchema>),
    "browser.link": (ctx, { body }) => browser.link(d, ws(ctx), body as In<typeof LinkBrowserAccountInputSchema>),
  };
}
