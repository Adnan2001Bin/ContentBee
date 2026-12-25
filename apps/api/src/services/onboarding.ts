/* Onboarding (api.md §2.3, B4): static content and starters, tone samples, the photo stand-ins, the draft (autosave,
   last write wins), the first week's plan and finishing setup in one transaction. The stand-ins are the same pure
   functions the mock uses (shared/rules/onboarding-content), so the demo and the real app answer alike. */
import { billingRepo, mediaRepo, onboardingRepo, postsRepo, productsRepo, withWorkspace, workspacesRepo, type ScopedTx } from "@contentbee/db";
import { isUuid } from "../plugins/contract";
import * as F from "@contentbee/shared/fixtures";
import { markets } from "@contentbee/shared/markets/registry";
import { registry } from "@contentbee/shared/platforms/registry";
import type { Format, PlatformId } from "@contentbee/shared/platforms/types";
import type { BrandColor, ColorRole } from "@contentbee/shared/rules/brand-colors";
import { businessKind, isSoftware } from "@contentbee/shared/rules/business-kind";
import { instantToWallTime } from "@contentbee/shared/rules/format";
import { aiFilledFields } from "@contentbee/shared/rules/product-ai";
import { createHash } from "node:crypto";
import { AiError, firstWeekAi, type FirstWeekInput } from "@contentbee/ai";
import { audienceText, aboutText } from "@contentbee/shared/rules/onboarding";
import {
  analyseStarterPhotos, finishFromDraft, firstPlanFor, firstPlanPlatforms, firstPlanProducts, recognisePhotoGroups, resolveStarters, starterById, toneSamplesFor, type PhotoGroup, type SampleProduct, type RecognisedProduct, type Starter,
} from "@contentbee/shared/rules/onboarding-content";
import type { OnboardingDraft, PlanItem } from "@contentbee/shared/types";
import type { IdeaSpec } from "@contentbee/shared/rules/posts";
import { captionCodes, regionOffered } from "@contentbee/shared/rules/system-settings";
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
    // (A5 re-test) The stored first plan stays on the server.
    const { firstPlan: _plan, ...data } = (row?.data ?? {}) as Partial<OnboardingDraft> & { firstPlan?: unknown };
    return { steps, tones, pages, telegramCode, who, ages, starters: starters(), draft: data?.starterId ? (data as OnboardingDraft) : null };
  });
}

export async function toneSamples(deps: ServiceDeps, ctx: WorkspaceCtx, starterId: string, country: string, product: SampleProduct = null) {
  const k = starter(starterId);
  const byCountry = markets.regionFor(country);
  if (byCountry) return toneSamplesFor(k, F.onboarding.tones, byCountry, product);
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const w = await workspacesRepo.getCurrent(s);
    return toneSamplesFor(k, F.onboarding.tones, w ? regionOf(w) : markets.regions()[0], product);
  });
}

/** The business type's example photos (no groups) or the uploaded photos grouped by product. Never a price.
 *  A1: groups that send their media ids are read by the AI (metered; a reached cap is plan_limit); the rest, and every
 *  group when AI is off, get the rule-based stand-in. A group the AI can't read comes back empty for the owner to fill.
 *  (BT1) A software type's pictures are read as screenshots of a plan or feature (a short video by its cover). */
export async function analysePhotos(deps: ServiceDeps, ctx: WorkspaceCtx, input: { starterId: string; groups?: (PhotoGroup & { mediaIds?: string[] })[]; offset: number }) {
  const k = starter(input.starterId);
  if (!input.groups) return analyseStarterPhotos(k);
  const ai = aiOn(deps) ? deps : null;
  if (!ai || !input.groups.some((g) => g.mediaIds?.length)) {
    if (!k.products.length) throw new HttpError("invalid", "We couldn't read the photos right now. Please try again.");
    return recognisePhotoGroups(k, input.groups, input.offset);
  }
  const { product: item } = businessKind(k.id);
  const out: RecognisedProduct[] = [];
  for (const [i, g] of input.groups.entries()) {
    if (!g.mediaIds?.length) {
      if (k.products.length) out.push(...recognisePhotoGroups(k, [g], input.offset + i));
      continue;
    }
    try {
      const p = await readPhotos(ai, ctx, g.mediaIds, k.id);
      out.push({ key: g.key, name: p.name, category: p.category, shape: p.shape, color: p.colorHex, tags: p.tags, description: p.description, ai: { type: p.type, colorName: p.colorName, material: p.material, fields: p.isProduct ? aiFilledFields(p) : [] } });
    } catch (e) {
      if (e instanceof HttpError && (e.code === "plan_limit" || e.code === "invalid" && e.fields?.images)) throw e;
      // The AI couldn't read this one: an empty product the owner fills in (never a made-up one).
      out.push({ key: g.key, name: "", category: "", shape: item.look ? "other" : item.art, color: g.color ?? "#999999", tags: [], description: "", ai: { type: "", colorName: "", material: null, fields: [] } });
    }
  }
  return out;
}

export function saveDraft(deps: ServiceDeps, ctx: WorkspaceCtx, d: OnboardingDraft): Promise<{ saved: true }> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    // (A5 re-test) Keep the first plan the owner was shown (finishing uses it while the draft still matches it).
    const kept = ((await onboardingRepo.get(s))?.data as { firstPlan?: StoredPlan } | undefined)?.firstPlan;
    await onboardingRepo.save(s, d.step, kept ? { ...d, firstPlan: kept } : d);
    return { saved: true as const };
  });
}

/** (A5 re-test) The first plan shown at the end of onboarding, kept with the draft so finishing writes exactly it:
 *  `key` is what it was planned from (the draft's business type, country, products, platforms and languages, and the
 *  day; (BT1) for software also its own words and its plans' prices and links, which decide what a post may say about a
 *  trial); a draft that changed since gets a new plan. */
type StoredPlan = { key: string; items: PlanItem[] };

function planKey(d: OnboardingDraft, today: string): string {
  const software = isSoftware(d.starterId);
  const own = (p: OnboardingDraft["products"][number]) => (software ? [p.price, p.billingPeriod ?? null, p.linkKind ?? null, p.description] : []);
  const what = { starter: d.starterId, country: d.country, captions: d.captions, accounts: Object.keys(d.accounts).filter((k) => d.accounts[k as PlatformId]).sort(), products: d.products.map((p) => [p.key, p.name, p.category, p.availability, p.tags, ...own(p)]), today, ...(software ? { about: aboutText(d) } : {}) };
  return createHash("sha256").update(JSON.stringify(what)).digest("hex").slice(0, 24);
}

/** The first week of posts: (A5 re-test) planned by the strategy agent when the AI is on (from the draft: its business
 *  type, products, region and season, the platforms connected, the starting-guess best times), else by the rule
 *  planner, which also stands in when the AI is over budget, failing or plans nothing. Starts today in the workspace's
 *  time zone; slots already past are left out, so the count shown is what finishing creates. The plan is kept with the
 *  draft for finishing. */
export async function firstPlan(deps: ServiceDeps, ctx: WorkspaceCtx, d: OnboardingDraft): Promise<PlanItem[]> {
  const k = starter(d.starterId);
  const offered = await deps.settings.get();
  const prep = await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const w = await workspacesRepo.getCurrent(s);
    const region = regionOffered(offered, d.country, w?.regionMarket) ?? (w ? regionOf(w) : markets.regions()[0]);
    const now = deps.clock.now();
    const nowWall = instantToWallTime(now, region.timezone);
    const today = nowWall.slice(0, 10);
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
          scheduledAt: instantToWallTime(p.scheduledAt!, region.timezone),
          productId: p.productId,
        })),
      products,
    };
    return { region, nowWall, today, rules: firstPlanFor(d, k, today, catalogue, nowWall), captions: captionCodes(offered, w?.captionLanguages ?? []) };
  });
  let items = prep.rules.map((x) => ({ ...x, ...(x.by ? { fallback: aiOn(deps) ? null : ("off" as const) } : {}) }));
  // The demo business's own week (its catalogue left as it is) stays as it is; any other first week asks the AI.
  const own = prep.rules.length > 0 && prep.rules.every((x) => !x.by);
  if (aiOn(deps) && !own) {
    try {
      const plan = await firstWeekAi(deps.ai, { workspaceId: ctx.workspaceId, memberId: ctx.member.id }, firstWeekInput(d, k, prep.region, prep.nowWall, prep.captions));
      if (plan.specs.length) items = plan.specs.map((x, i) => planItem(x, i, d));
      else items = prep.rules.map((x) => ({ ...x, fallback: "failed" as const }));
    } catch (e) {
      if (!(e instanceof AiError)) throw e;
      items = prep.rules.map((x) => ({ ...x, fallback: e.kind === "cap" ? ("cap" as const) : ("failed" as const) }));
    }
  }
  await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const row = await onboardingRepo.get(s);
    const stored: StoredPlan = { key: planKey(d, prep.today), items };
    await onboardingRepo.save(s, row?.step ?? d.step, { ...((row?.data as object | undefined) ?? d), firstPlan: stored });
  });
  return items;
}

/** What the strategy agent knows about the business while it is being set up. */
function firstWeekInput(d: OnboardingDraft, k: Starter, region: ReturnType<typeof regionOf>, nowWall: string, allowed: readonly string[]): FirstWeekInput {
  const captions = d.captions.filter((c) => allowed.includes(c));
  return {
    name: d.name.trim() || k.name,
    category: d.starterId,
    about: [aboutText(d), typeof (d as { about?: unknown }).about === "string" ? String((d as { about?: string }).about) : ""].filter(Boolean).join(" "),
    audience: audienceText(d, F.onboarding.ages),
    city: d.city.trim(),
    region,
    captionLanguages: captions.length ? captions : ["en"],
    tone: d.tone,
    products: firstPlanProducts(d, nowWall.slice(0, 10)).map((p) => ({ key: p.key, name: p.name.trim(), category: p.category, tags: p.tags, description: p.description, colorName: p.ai?.colorName ?? "", ...(isSoftware(d.starterId) ? { price: p.price, billingPeriod: p.billingPeriod, linkKind: p.linkKind } : {}) })),
    platforms: firstPlanPlatforms(d),
    nowWall,
  };
}

/** A planned idea as the onboarding preview shows it (`productId` holds the draft product's key). */
function planItem(x: IdeaSpec, i: number, d: OnboardingDraft): PlanItem {
  const pr = x.productId ? d.products.find((p) => p.key === x.productId) : null;
  const { planner, product: item } = businessKind(d.starterId);
  return {
    id: `plan-${i}`,
    title: x.title,
    platforms: x.platforms ?? firstPlanPlatforms(d),
    format: x.format,
    scheduledAt: x.at,
    product: pr ? { name: pr.name.trim(), color: pr.color, shape: pr.shape ?? item.art } : null,
    productKey: pr?.key ?? null,
    pillar: x.pillar ?? planner.pillars[0],
    why: x.plan?.why ?? "",
    by: "ai",
    fallback: null,
  };
}

/** Writes the answers into the workspace and makes it active, in one transaction, with the first week as idea posts (B6).
 *  Social accounts (B8) and the Telegram link (B9) are not part of it yet; the draft is deleted. */
/** An optional free-text draft field, trimmed; absent when not sent. */
function draftText(d: OnboardingDraft, key: "website" | "about", max: number): Record<string, string> {
  const v = (d as Record<string, unknown>)[key];
  return typeof v === "string" && v.trim() ? { [key]: v.trim().slice(0, max) } : {};
}

export async function finish(deps: ServiceDeps, ctx: WorkspaceCtx, d: OnboardingDraft): Promise<{ next: "/app" }> {
  starter(d.starterId);
  // (AD2) the countries and caption languages on offer now (and what this workspace already has)
  const offered = await deps.settings.get();
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const w = await workspacesRepo.getCurrent(s);
    if (!w) throw new HttpError("not_found", "That workspace no longer exists.");
    const current = await view(s, deps.clock.now());
    const r = finishFromDraft(d, current, { ages: F.onboarding.ages, regionFor: (country) => regionOffered(offered, country, w.regionMarket), includeCatalogue: true });
    const region = r.region ?? regionOf(w);
    const allowed = captionCodes(offered, w.captionLanguages);
    const captions = r.captions.filter((c) => allowed.includes(c));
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
      // (BT1) a software business starts with its own calls to action (from what its plans' links open)
      ...(r.brand.ctas ? { ctas: r.brand.ctas } : {}),
      ...(colors.length ? { colors } : {}),
      ...(d.logo?.mediaId && logo.has(d.logo.mediaId) ? { logoMediaId: d.logo.mediaId } : {}),
      ...(d.logo?.darkMediaId && logo.has(d.logo.darkMediaId) ? { logoDarkMediaId: d.logo.darkMediaId } : {}),
    });

    // (B11a) Autopilot only on a plan that has it (otherwise Approval mode)
    const autopilot = (await billingRepo.state(s)).gates.includes("autopilot");
    for (const [platform, mode] of Object.entries(r.modes)) {
      const m = registry.list({ includeMock: true, statuses: ["enabled", "beta"] }).find((x) => x.id === platform);
      if (m && mode) await workspacesRepo.setMode(s, platform as PlatformId, mode === "autopilot" && !autopilot ? "approval" : mode);
    }

    // Products: the ones the owner added, and the example products they kept unless the workspace already has them.
    // (A5 re-test) Each draft product's key → its product, so the first week's posts link to them.
    const existing = await productsRepo.list(s);
    const have = new Set(existing.map((p) => p.name.toLowerCase()));
    const byKey = new Map<string, string>();
    const { planner, product: item } = businessKind(d.starterId);
    for (const { key, images, availability, ...p } of r.products) {
      const same = existing.find((x) => x.name.toLowerCase() === p.name.toLowerCase());
      if (same) byKey.set(key, same.id);
      if (have.has(p.name.toLowerCase())) continue;
      have.add(p.name.toLowerCase());
      const photos = await usable(s, (images ?? []).map((im) => im.id), "image", item.video);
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
      byKey.set(key, made.id);
      // The original photos stay with the product as references for the image agent (DECISIONS 2026-12-12).
      await mediaRepo.setProductPhotos(s, made.id, (images ?? []).map((im) => im.id).filter((id) => photos.has(id)));
    }

    // The first week becomes real idea posts (a workspace that already has its own week keeps it).
    const h = await here(s, deps);
    const today = h.nowWall.slice(0, 10);
    const live = await postsRepo.list(s);
    const prods = await productsRepo.list(s);
    // (A5 re-test) The plan the owner was shown (the AI's or the rule planner's) while the draft still matches it;
    // otherwise the rule planner's, made now.
    const stored = ((await onboardingRepo.get(s))?.data as { firstPlan?: StoredPlan } | undefined)?.firstPlan;
    const plan =
      stored && stored.key === planKey(d, today)
        ? stored.items.filter((i) => i.scheduledAt >= h.nowWall)
        : firstPlanFor(d, starter(d.starterId), today, {
            posts: live.filter((p) => p.scheduledAt && p.versions.length).map((p) => ({ id: p.id, title: p.title, platforms: p.versions.map((v) => v.platform as PlatformId), format: p.format as Format, scheduledAt: toWall(h, p.scheduledAt!), productId: p.productId })),
            products: prods.map((p) => ({ id: p.id, name: p.name, color: p.color, shape: p.shape })),
          }, h.nowWall);
    const fresh = plan.filter((i) => !live.some((p) => p.id === i.id));
    await createIdeas(
      h,
      fresh.map((i) => ({
        title: i.title,
        at: i.scheduledAt,
        productId: (i.productKey && byKey.get(i.productKey)) || (i.product && prods.find((p) => p.name === i.product!.name)?.id) || null,
        format: i.format as Format,
        platforms: i.platforms,
        pillar: i.pillar ?? planner.pillars[0],
        ...(i.why ? { plan: { why: i.why.slice(0, 300), by: i.by ?? "rules", fallback: i.fallback ?? null } } : {}),
      })),
      ctx.member.id,
    );

    await onboardingRepo.remove(s);
    await audit(s, ctx, "workspace.onboarded", "Finished setting up the workspace", { type: "workspace", id: ctx.workspaceId });
    return { next: "/app" as const };
  });
}

/** The uploaded files of this workspace among these ids that are ready to use (example photos and half-finished
 *  uploads are skipped, so finishing never fails over a photo). `videos` (BT1): a short video of a plan counts too. */
async function usable(s: ScopedTx, ids: (string | undefined)[], kind: "image" | "logo", videos = false): Promise<Set<string>> {
  const want = ids.filter((id): id is string => isUuid(id));
  const rows = await mediaRepo.getMany(s, want);
  return new Set(rows.filter((m) => m.status === "ready" && !m.parentId && (kind === "logo" ? m.kind === "logo" : videos || m.kind !== "video")).map((m) => m.id));
}
