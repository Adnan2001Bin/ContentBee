/* Handlers for the B9 routes: Telegram link status, link code, chat log and test message (the caller's own). */
import type { Ctx, Handlers, WorkspaceCtx } from "../plugins/contract";
import type { ServiceDeps } from "../services/common";
import * as tg from "../services/telegram";

const ws = (c: Ctx) => c as WorkspaceCtx;

export function b9Handlers(d: ServiceDeps): Handlers {
  return {
    "telegram.status": (ctx) => tg.status(d, ws(ctx)),
    "telegram.linkCode": (ctx) => tg.linkCode(d, ws(ctx)),
    "telegram.messages": (ctx) => tg.messages(d, ws(ctx)),
    "telegram.test": (ctx) => tg.test(d, ws(ctx)),
  };
}
