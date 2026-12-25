/* Handlers for the B4 routes: products, settings, notifications, audit, regions, plans, onboarding. Each one only maps
   the request to a service; the contract plugin has already checked the session, the workspace and the role. */
import type { z } from "zod";
import type {
  AnalysePhotoInputSchema,
  AnalysePhotosInputSchema,
  AuditQuerySchema,
  CutoutChoiceInputSchema,
  DeleteWorkspaceInputSchema,
  OnboardingDraftSchema,
  ProductInputSchema,
  ProductPatchSchema,
  QuietHoursSchema,
  SetCountryInputSchema,
  SetNotifyInputSchema,
  ToneSamplesQuerySchema,
  ReadWebsiteInputSchema,
} from "@contentbee/shared/contract";
import type { OnboardingDraft } from "@contentbee/shared/types";
import type { Handlers, WorkspaceCtx } from "../plugins/contract";
import * as activity from "../services/activity";
import * as ai from "../services/ai";
import type { ServiceDeps } from "../services/common";
import * as onboarding from "../services/onboarding";
import * as products from "../services/products";
import * as pub from "../services/public";
import * as settings from "../services/settings";

type In<S extends z.ZodType> = z.infer<S>;
const ws = (c: unknown) => c as WorkspaceCtx;
const draft = (b: unknown) => b as OnboardingDraft;

export function b4Handlers(d: ServiceDeps): Handlers {
  return {
    "products.list": (ctx) => products.list(d, ws(ctx)),
    "products.get": (ctx, { params }) => products.get(d, ws(ctx), params.id),
    "products.create": (ctx, { body }) => products.create(d, ws(ctx), body as In<typeof ProductInputSchema> as products.ProductInput),
    "products.update": (ctx, { params, body }) => products.update(d, ws(ctx), params.id, body as In<typeof ProductPatchSchema>),
    "products.remove": (ctx, { params }) => products.remove(d, ws(ctx), params.id),
    "products.restore": (ctx, { params }) => products.restore(d, ws(ctx), params.id),
    "products.analysePhoto": (ctx, { body }) => {
      const b = body as In<typeof AnalysePhotoInputSchema>;
      return products.analysePhoto(d, ws(ctx), b.n, b.mediaId);
    },
    "products.photoCutout": (ctx, { params }) => products.photoCutout(d, ws(ctx), params.mediaId).catch((e: unknown) => Promise.reject(ai.aiHttpError(e))),
    "products.setCutoutChoice": (ctx, { params, body }) => products.setCutoutChoice(d, ws(ctx), params.mediaId, (body as In<typeof CutoutChoiceInputSchema>).choice),

    "settings.get": (ctx) => settings.get(d, ws(ctx)),
    "settings.setCountry": (ctx, { body }) => settings.setCountry(d, ws(ctx), (body as In<typeof SetCountryInputSchema>).country),
    "settings.setNotify": (ctx, { body }) => {
      const b = body as In<typeof SetNotifyInputSchema>;
      return settings.setNotify(d, ws(ctx), b.key, b.channel, b.on);
    },
    "settings.setQuietHours": (ctx, { body }) => settings.setQuietHours(d, ws(ctx), body as In<typeof QuietHoursSchema>),
    "settings.exportAll": (ctx) => settings.exportAll(d, ws(ctx)),
    "settings.deleteWorkspace": (ctx, { body }) => settings.deleteWorkspace(d, ws(ctx), (body as In<typeof DeleteWorkspaceInputSchema>).confirmName),

    "notifications.list": (ctx) => activity.notifications(d, ws(ctx)),
    "notifications.markAllRead": (ctx) => activity.markAllRead(d, ws(ctx)),
    "audit.list": (ctx, { query }) => activity.auditLog(d, ws(ctx), (query as In<typeof AuditQuerySchema>).limit),

    "regions.list": () => pub.regions(d),
    "plans.list": () => pub.plans(d),
    // (AD2) what staff settings the app shows
    "system.settings": () => pub.settings(d),
    "system.announcements": (ctx) => pub.announcements(d, ws(ctx)),

    "onboarding.get": (ctx) => onboarding.get(d, ws(ctx)),
    "onboarding.toneSamples": (ctx, { query }) => {
      const q = query as In<typeof ToneSamplesQuerySchema>;
      return onboarding.toneSamples(d, ws(ctx), q.starter, q.country, q.product?.trim() ? { name: q.product.trim(), price: q.price ?? null, billingPeriod: q.billingPeriod, linkKind: q.linkKind } : null);
    },
    "onboarding.analysePhotos": (ctx, { body }) => onboarding.analysePhotos(d, ws(ctx), body as In<typeof AnalysePhotosInputSchema>),
    "onboarding.readWebsite": (ctx, { body }) => ai.readWebsite(d, ws(ctx), (body as In<typeof ReadWebsiteInputSchema>).url),
    "onboarding.saveDraft": (ctx, { body }) => onboarding.saveDraft(d, ws(ctx), draft(body as In<typeof OnboardingDraftSchema>)),
    "onboarding.firstPlan": (ctx, { body }) => onboarding.firstPlan(d, ws(ctx), draft(body)),
    "onboarding.finish": (ctx, { body }) => onboarding.finish(d, ws(ctx), draft(body)),
  };
}
