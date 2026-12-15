/* Onboarding (api.md §2.3, B4): static content and starters, tone samples, the photo stand-ins, the draft (autosave,
   last write wins), the first week's plan and finishing setup in one transaction. The stand-ins are the same pure
   functions the mock uses (shared/rules/onboarding-content), so the demo and the real app answer alike. */
import { mediaRepo, onboardingRepo, postsRepo, productsRepo, withWorkspace, workspacesRepo, type ScopedTx } from "@contentbee/db";
import { isUuid } from "../plugins/contract";
import * as F from "@contentbee/shared/fixtures";
import { markets } from "@contentbee/shared/markets/registry";
import { languages } from "@contentbee/shared/markets/languages";
import { registry } from "@contentbee/shared/platforms/registry";
import type { Format, PlatformId } from "@contentbee/shared/platforms/types";
import type { BrandColor, ColorRole } from "@contentbee/shared/rules/brand-colors";
import { instantToWallTime } from "@contentbee/shared/rules/format";
import { aiFilledFields } from "@contentbee/shared/rules/product-ai";
import {
  analyseStarterPhotos, finishFromDraft, firstPlanFor, recognisePhotoGroups, resolveStarters, starterById, toneSamplesFor, type PhotoGroup, type SampleProduct, type RecognisedProduct, type Starter,
} from "@contentbee/shared/rules/onboarding-content";
import type { OnboardingDraft, PlanItem } from "@contentbee/shared/types";
import { HttpError } from "../errors";
import type { WorkspaceCtx } from "../plugins/contract";
import { aiOn, readPhotos } from "./ai";
import { audit, type ServiceDeps } from "./common";
import { createIdeas, here, toWall } from "./posts";
import { regionOf } from "./views";
import { view } from "./workspace";

const starters = () => resolveStarters(F.onboarding);
function starter(id: string): Starter {
  const s = starterById(id, starters());
  if (!s) throw new HttpError("invalid", "That business type isn't available.", { starterId: "unknown" });
  return s;
}

export function get(deps: ServiceDeps, ctx: WorkspaceCtx) {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const row = await onboardingRepo.get(s);
    const { steps, tones, pages, telegramCode, who, ages } = F.onboarding;
    // A new workspace starts with an empty row ({}): no draft yet.
    const data = row?.data as Partial<OnboardingDraft> | undefined;
    return { steps, tones, pages, telegramCode, who, ages, starters: starters(), draft: data?.starterId ? (data as OnboardingDraft) : null };
  });
}

export function toneSamples(deps: ServiceDeps, ctx: WorkspaceCtx, starterId: string, country: string, product: SampleProduct = null) {
  const k = starter(starterId);
  const byCountry = markets.regionFor(country);
  if (byCountry) return Promise.resolve(toneSamplesFor(k, F.onboarding.tones, byCountry, product));
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const w = await workspacesRepo.getCurrent(s);
    return toneSamplesFor(k, F.onboarding.tones, w ? regionOf(w) : markets.regions()[0], product);
  });
}

/** The business type's example photos (no groups) or the uploaded photos grouped by product. Never a price.
 *  A1: groups that send their media ids are read by the AI (metered; a reached cap is plan_limit); the rest, and every
 *  group when AI is off, get the rule-based stand-in. A group the AI can't read comes back empty for the owner to fill. */
export async function analysePhotos(deps: ServiceDeps, ctx: WorkspaceCtx, input: { starterId: string; groups?: (PhotoGroup & { mediaIds?: string[] })[]; offset: number }) {
  const k = starter(input.starterId);
  if (!input.groups) return analyseStarterPhotos(k);
  const ai = aiOn(deps) ? deps : null;
  if (!ai || !input.groups.some((g) => g.mediaIds?.length)) {
    if (!k.products.length) throw new HttpError("invalid", "We couldn't read the photos right now. Please try again.");
    return recognisePhotoGroups(k, input.groups, input.offset);
  }
  const out: RecognisedProduct[] = [];
  for (const [i, g] of input.groups.entries()) {
    if (!g.mediaIds?.length) {
      if (k.products.length) out.push(...recognisePhotoGroups(k, [g], input.offset + i));
      continue;
    }
    try {
      const p = await readPhotos(ai, ctx, g.mediaIds);
      out.push({ key: g.key, name: p.name, category: p.category, shape: p.shape, color: p.colorHex, tags: p.tags, description: p.description, ai: { type: p.type, colorName: p.colorName, material: p.material, fields: p.isProduct ? aiFilledFields(p) : [] } });
    } catch (e) {
      if (e instanceof HttpError && (e.code === "plan_limit" || e.code === "invalid" && e.fields?.images)) throw e;
      // The AI couldn't read this one: an empty product the owner fills in (never a made-up one).
      out.push({ key: g.key, name: "", category: "", shape: "other", color: g.color ?? "#999999", tags: [], description: "", ai: { type: "", colorName: "", material: null, fields: [] } });
    }
  }
  return out;
}

export function saveDraft(deps: ServiceDeps, ctx: WorkspaceCtx, d: OnboardingDraft): Promise<{ saved: true }> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    await onboardingRepo.save(s, d.step, d);
    return { saved: true as const };
  });
}

/** The first week of posts (rule-based stand-in; B6 makes them real posts). Starts today in the workspace's time zone. */
export function firstPlan(deps: ServiceDeps, ctx: WorkspaceCtx, d: OnboardingDraft): Promise<PlanItem[]> {
  const k = starter(d.starterId);
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const w = await workspacesRepo.getCurrent(s);
    const tz = (markets.regionFor(d.country) ?? (w ? regionOf(w) : markets.regions()[0])).timezone;
    const now = deps.clock.now();
    const today = instantToWallTime(now, tz).slice(0, 10);
    const posts = await postsRepo.list(s, { from: now, to: new Date(now.getTime() + 8 * 864e5) });
    const products = (await productsRepo.list(s)).map((p) => ({ id: p.id, name: p.name, color: p.color, shape: p.shape }));
    const catalogue = {
      posts: posts
        .filter((p) => p.scheduledAt && p.versions.length)
        .map((p) => ({
          id: p.id,
          title: p.title,
          platforms: p.versions.map((v) => v.platform as PlatformId),
          format: p.format as Format,
          scheduledAt: instantToWallTime(p.scheduledAt!, tz),
          productId: p.productId,
        })),
      products,
    };
    // Slots already past today are left out, so the count shown is what finishing creates.
    return firstPlanFor(d, k, today, catalogue, instantToWallTime(now, tz));
  });
}

/** Writes the answers into the workspace and makes it active, in one transaction, with the first week as idea posts (B6).
 *  Social accounts (B8) and the Telegram link (B9) are not part of it yet; the draft is deleted. */
/** An optional free-text draft field, trimmed; absent when not sent. */
function draftText(d: OnboardingDraft, key: "website" | "about", max: number): Record<string, string> {
  const v = (d as Record<string, unknown>)[key];
  return typeof v === "string" && v.trim() ? { [key]: v.trim().slice(0, max) } : {};
}

export function finish(deps: ServiceDeps, ctx: WorkspaceCtx, d: OnboardingDraft): Promise<{ next: "/app" }> {
  starter(d.starterId);
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const w = await workspacesRepo.getCurrent(s);
    if (!w) throw new HttpError("not_found", "That workspace no longer exists.");
    const current = await view(s, deps.clock.now());
    const r = finishFromDraft(d, current, { ages: F.onboarding.ages, regionFor: markets.regionFor, includeCatalogue: true });
    const region = r.region ?? regionOf(w);
    const allowed = new Set(languages.captionLanguages().map((l) => l.code));
    const captions = r.captions.filter((c) => allowed.has(c));
    const caps = captions.length ? captions : current.languages.captions;

    await workspacesRepo.update(s, {
      ...r.workspace,
      regionMarket: region.market,
      regionCountry: region.country,
      timezone: region.timezone,
      currency: region.currency,
      locale: region.locale,
      timeFormat: region.timeFormat,
      weekStart: region.weekStart,
      markets: w.markets.length ? w.markets : [region.market],
      captionLanguages: caps,
      defaultLanguage: caps[0],
      status: w.status === "setup" ? "active" : w.status,
      // (A1) The business's own site, and what the owner kept from reading it (optional draft fields).
      ...draftText(d, "website", 500),
      ...draftText(d, "about", 1000),
    });

    // Colours keep their roles: main, background, text, then the rest (the kit page lists them by position).
    const order: ColorRole[] = ["primary", "background", "text", "secondary", "accent"];
    const colors: BrandColor[] = [...d.palette].sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role)).slice(0, 6).map((c) => ({ hex: c.hex, role: c.role }));
    // The uploaded logo (and its dark-background version) become the brand kit's logo.
    const logo = await usable(s, [d.logo?.mediaId, d.logo?.darkMediaId], "logo");
    await workspacesRepo.upsertBrandKit(s, {
      tone: r.brand.tone,
      ...(colors.length ? { colors } : {}),
      ...(d.logo?.mediaId && logo.has(d.logo.mediaId) ? { logoMediaId: d.logo.mediaId } : {}),
      ...(d.logo?.darkMediaId && logo.has(d.logo.darkMediaId) ? { logoDarkMediaId: d.logo.darkMediaId } : {}),
    });

    for (const [platform, mode] of Object.entries(r.modes)) {
      const m = registry.list({ includeMock: true, statuses: ["enabled", "beta"] }).find((x) => x.id === platform);
      if (m && mode) await workspacesRepo.setMode(s, platform as PlatformId, mode);
    }

    // Products: the ones the owner added, and the example products they kept unless the workspace already has them.
    const have = new Set((await productsRepo.list(s)).map((p) => p.name.toLowerCase()));
    for (const { key: _key, images, availability, ...p } of r.products) {
      if (have.has(p.name.toLowerCase())) continue;
      have.add(p.name.toLowerCase());
      const photos = await usable(s, (images ?? []).map((im) => im.id), "image");
      const made = await productsRepo.create(s, {
        ...p,
        price: p.priceKnown ? p.price : null,
        priceKnown: !!p.priceKnown,
        confirmedTags: p.confirmedTags ?? [],
        description: p.description ?? "",
        url: p.url ?? "",
        sku: p.sku ?? "",
        availability,
      });
      // The original photos stay with the product as references for the image agent (DECISIONS 2026-12-12).
      await mediaRepo.setProductPhotos(s, made.id, (images ?? []).map((im) => im.id).filter((id) => photos.has(id)));
    }

    // The first week becomes real idea posts (a workspace that already has its own week keeps it).
    const h = await here(s, deps);
    const today = h.nowWall.slice(0, 10);
    const live = await postsRepo.list(s);
    const prods = await productsRepo.list(s);
    const plan = firstPlanFor(d, starter(d.starterId), today, {
      posts: live.filter((p) => p.scheduledAt && p.versions.length).map((p) => ({ id: p.id, title: p.title, platforms: p.versions.map((v) => v.platform as PlatformId), format: p.format as Format, scheduledAt: toWall(h, p.scheduledAt!), productId: p.productId })),
      products: prods.map((p) => ({ id: p.id, name: p.name, color: p.color, shape: p.shape })),
    }, h.nowWall);
    const fresh = plan.filter((i) => !live.some((p) => p.id === i.id));
    await createIdeas(
      h,
      fresh.map((i) => ({
        title: i.title,
        at: i.scheduledAt,
        productId: (i.product && prods.find((p) => p.name === i.product!.name)?.id) ?? null,
        format: i.format as Format,
        platforms: i.platforms,
        pillar: "Product",
      })),
      ctx.member.id,
    );

    await onboardingRepo.remove(s);
    await audit(s, ctx, "workspace.onboarded", "Finished setting up the workspace", { type: "workspace", id: ctx.workspaceId });
    return { next: "/app" as const };
  });
}

/** The uploaded files of this workspace among these ids that are ready to use (example photos and half-finished
 *  uploads are skipped, so finishing never fails over a photo). */
async function usable(s: ScopedTx, ids: (string | undefined)[], kind: "image" | "logo"): Promise<Set<string>> {
  const want = ids.filter((id): id is string => isUuid(id));
  const rows = await mediaRepo.getMany(s, want);
  return new Set(rows.filter((m) => m.status === "ready" && !m.parentId && (kind === "logo" ? m.kind === "logo" : m.kind !== "video")).map((m) => m.id));
}
