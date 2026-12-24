/* (B11a) Handlers for the billing routes (Billing page, the plan page at sign-up, the fake provider's hosted checkout
   and the development test tools). The contract plugin has already checked the session, the workspace and the role. */
import type { z } from "zod";
import type { BillingEmailInputSchema, ChangePlanInputSchema, CheckoutInputSchema, DevAdvanceInputSchema, DevPostsInputSchema, FakePayInputSchema, TopupInputSchema } from "@contentbee/shared/contract";
import type { Ctx, Handlers, WorkspaceCtx } from "../plugins/contract";
import type { ServiceDeps } from "../services/common";
import * as billing from "../services/billing";

type In<S extends z.ZodType> = z.infer<S>;
const ws = (c: Ctx) => c as WorkspaceCtx;

/** The routes that exist only with the fake provider and its test tools. */
export const FAKE_BILLING_ROUTES = new Set(["billing.fakeSession", "billing.fakePay"]);
export const DEV_BILLING_ROUTES = new Set(["billing.devAdvance", "billing.devPosts"]);

export function b11Handlers(d: ServiceDeps): Handlers {
  return {
    "billing.get": (ctx) => billing.view(d, ws(ctx)),
    "billing.checkout": (ctx, { body }) => billing.checkout(d, ws(ctx), body as In<typeof CheckoutInputSchema>),
    "billing.changePlan": (ctx, { body }) => billing.changePlan(d, ws(ctx), body as In<typeof ChangePlanInputSchema>),
    "billing.cancel": (ctx) => billing.cancel(d, ws(ctx)),
    "billing.resume": (ctx) => billing.resume(d, ws(ctx)),
    "billing.startNow": (ctx) => billing.startNow(d, ws(ctx)),
    "billing.setEmail": (ctx, { body }) => billing.setEmail(d, ws(ctx), (body as In<typeof BillingEmailInputSchema>).email),
    "billing.portal": (ctx) => billing.portal(d, ws(ctx)),
    "billing.topup": (ctx, { body }) => billing.topup(d, ws(ctx), (body as In<typeof TopupInputSchema>).pack),
    "billing.devAdvance": (ctx, { body }) => billing.devAdvance(d, ws(ctx), (body as In<typeof DevAdvanceInputSchema>).days),
    "billing.devPosts": (ctx, { body }) => billing.devPosts(d, ws(ctx), (body as In<typeof DevPostsInputSchema>).count),
    "billing.fakeSession": (_ctx, { params }) => billing.fakeSession(d, params.id),
    "billing.fakePay": (_ctx, { params, body }) => billing.fakePay(d, params.id, body as In<typeof FakePayInputSchema>),
  };
}
