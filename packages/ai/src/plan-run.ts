/* Planning with the strategy agent (A5, ROADMAP A5, specs/ai/architecture.md §19): "Generate next week"
   (`plan.week`), a new campaign's proposal and "Fill empty slots" (`plan.campaign`) as AI jobs. Each loads the inputs
   inside the workspace (the business brain, the region and its season, this week's research, the business's own
   results, the best-time grids, products that may be promoted and fit the season, live campaigns and the offers they
   set, connected platforms, the posting pause and the week's posts), asks the strategy agent and lets code decide; the
   rule planner (shared/rules/posts.ts, campaign-plan.ts) stands in when the AI is off, over budget, failing or plans
   nothing usable, and says why. Planned posts are idea posts (a person approves every post); the team gets the
   "new posts planned" notice (Telegram through the notifier, in the app for members who keep that alert on). */
import { accountsRepo, aiRepo, analyticsRepo, auditRepo, automationRepo, billingRepo, campaignsRepo, learningRepo, mediaRepo, membersRepo, notificationsRepo, postsRepo, prefsRepo, productsRepo, researchRepo, trendsRepo, withWorkspace, workspacesRepo, type Db, type ScopedTx } from "@contentbee/db";
import { BRAND } from "@contentbee/shared/brand";
import { applyPlaybook, type PlaybookCtx } from "@contentbee/shared/rules/playbook";
import { billing as billingFixture } from "@contentbee/shared/fixtures";
import { billingDay } from "@contentbee/shared/rules/billing";
import { imageEngineOn } from "@contentbee/config";
import { pickPhotos } from "@contentbee/shared/rules/own-photo";
import { ownVideoChecks } from "@contentbee/shared/rules/own-video";
type PostRow = postsRepo.PostWithVersions;
import { countryCode, holidaysBetween } from "@contentbee/shared/markets/holidays";
import { markets } from "@contentbee/shared/markets/registry";
import type { WorkspaceRegion } from "@contentbee/shared/markets/types";
import { planFormats, takesFormat } from "@contentbee/shared/platforms/formats";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { workspacePlatforms } from "@contentbee/shared/rules/workspace-platforms";
import { promotable } from "@contentbee/shared/rules/brand-kit";
import { proposeSlots, type BusySlot, type ProposedPost } from "@contentbee/shared/rules/campaign-plan";
import { gridsWithStart, startingTimeNote } from "@contentbee/shared/markets/best-times";
import { announcesOffer, explicitOffer, giveawaySet, softwareFacts, withoutTrial, type BusinessWords, type SoftwareFacts } from "@contentbee/shared/rules/facts";
import { productKindOf } from "@contentbee/shared/rules/business-kind";
import { formatCaptionDate, formatTime, instantToWallTime, wallTimeToInstant, dayKey } from "@contentbee/shared/rules/format";
import { campaignGiveaway, combinedGrid, fillSlotIdeas, ideaFields, inStock, planWeek, type CampaignInput, type IdeaSpec } from "@contentbee/shared/rules/posts";
import { addDays, weekDates } from "@contentbee/shared/rules/region";
import { regionOfStored } from "@contentbee/shared/rules/region-guess";
import { CAMPAIGN_LOOKAHEAD_DAYS, campaignOffers, liveCampaigns, offSeasonProduct, seasonOn } from "@contentbee/shared/rules/research";
import { countText, plannedText, PLAN_MAX_PER_DAY, PLAN_MAX_PER_WEEK, PLAN_LAST_HOUR, type PlanBy, type PlanFallback } from "@contentbee/shared/rules/strategy";
import { can } from "@contentbee/shared/rules/roles";
import { avoidHours, LESSONS_IN_PROMPT, pickExperiment, weekNumber } from "@contentbee/shared/rules/learning";
import { mondayIndex } from "@contentbee/shared/rules/campaign-plan";
import type { Format } from "@contentbee/shared/platforms/types";
import { mergeNotify } from "@contentbee/shared/rules/notify";
import type { BillingPeriod, Giveaway, LinkKind, ResearchLabel, Role, SequenceStep, WallTime } from "@contentbee/shared/types";
import { fallbackOfPlan, planCampaignAi, planWeekAi, type CampaignFacts, type StrategyFacts, type WeekFacts } from "./agents/strategy";
import { uiLanguage } from "./agents/text";
import { loadBrain, renderBrain } from "./brain";
import { softwareBusiness, toTextProduct } from "./post-facts";
import type { AiNotifier } from "./meter";
import type { AiRuntime } from "./runtime";
import { AiError } from "./types";

const pad = (n: number) => String(n).padStart(2, "0");

export type PlanDeps = { db: Db; now: () => Date; rt: AiRuntime | null; notifier: AiNotifier | null };
/** `auto` (AWP): ContentBee's own weekly plan after the research (no person pressed a button). */
export type PlanRef = { workspaceId: string; memberId: string | null; runId?: string | null; auto?: boolean };

/** `already` (AWP): the week already had a plan (its posts are still there), so nothing was added; `week`: its first day. */
export type WeekOutcome = { by: PlanBy; fallback: PlanFallback | null; postIds: string[]; count: number; paused: boolean; model: string; provider: string; already?: boolean; week?: string };
export type ProposeOutcome = { by: PlanBy; fallback: PlanFallback | null; proposals: ProposedPost[]; model: string; provider: string };
export type FillOutcome = { by: PlanBy; fallback: PlanFallback | null; postIds: string[]; count: number; model: string; provider: string };

/** Days research findings stay fresh enough for planning. */
const RESEARCH_FRESH_DAYS = 14;

type Loaded = {
  facts: StrategyFacts;
  brain: string;
  region: WorkspaceRegion;
  tz: string;
  captionLanguages: string[];
  /** Every product (the campaign's own may be picked by the owner even when out of season). */
  products: Awaited<ReturnType<typeof productsRepo.list>>;
  /** (BT1) A business that sells software: its type and own words (null: it sells goods). */
  business: BusinessWords | null;
  grid: number[][] | undefined;
  /** The posting pause: until this wall time, or for good. */
  pausedUntil: WallTime | null;
  pausedForever: boolean;
  fmtShort: (date: string) => string;
  /** (A5 re-test) How a moved post's reason writes a date and an hour. */
  fmt: { date: (d: string) => string; time: (h: number) => string };
};

/** A product's own words: the only source of its colour in a plan (A5 re-test). */
export const productWords = (p: { name: string; colorName?: string | null; tags?: string[] | null; description?: string | null }) => [p.name, p.colorName ?? "", ...(p.tags ?? []), p.description ?? ""].filter(Boolean).join(" · ");

/** (BT1) What a software business's own words back in a plan: every plan and feature, and the campaign when it is one's. */
const softwareIn = (l: Pick<Loaded, "business" | "products">, campaign?: { name: string; goal: string }): SoftwareFacts | null => softwareFacts(l.business, l.products.map(toTextProduct), campaign);

export async function loadStrategy(s: ScopedTx, now: Date): Promise<Loaded> {
  const w = await workspacesRepo.getCurrent(s);
  if (!w) throw new Error("planning: the workspace is gone");
  const region = regionOfStored(w, markets.regions());
  const tz = region.timezone;
  const today = dayKey(now, tz);
  const nowWall = instantToWallTime(now, tz);
  const ui = uiLanguage();
  const cc = countryCode(region);
  const brain = await loadBrain(s);
  const seasons = markets.seasonsFor(region.country);
  const products = await productsRepo.list(s);
  // (BT1) what the business sells: a software business's holidays, topics and offers have their own rules
  const business = softwareBusiness(brain.data);
  const software = softwareIn({ business, products });
  const kind = productKindOf(w.category);
  // Products that may be promoted (stock not 0, promote not off); (A5 fix) out-of-season ones only when nothing else is.
  const promo = products.filter((p) => promotable({ stock: p.stock, promote: p.promote }));
  const inSeason = promo.filter((p) => !offSeasonProduct({ name: p.name, tags: p.tags, category: p.category }, today, seasons));
  const pick = (inSeason.length ? inSeason : promo).map((p) => ({ id: p.id, name: p.name, category: p.category, words: productWords(p), stock: p.stock }));
  const accounts = (await accountsRepo.list(s)).map((a) => a.platform);
  const connected = registry.enabled().map((m) => m.id).filter((id) => accounts.includes(id));
  // (LI1) none connected yet: the platforms every workspace starts with (an opt-in one joins when it is connected)
  const platforms: PlatformId[] = connected.length ? connected : workspacePlatforms([]);
  // (A5 re-test) Platforms without their own best-time data yet use the starting guess for the business's category and
  // region (markets/best-times.ts), and every planned post's reason says so.
  const start = gridsWithStart(await automationRepo.bestTimes(s), platforms, w.category ?? "", region.country);
  const grids = start.grids as Partial<Record<string, number[][]>>;
  const timeNote = start.guessed.length ? startingTimeNote(w.category ?? "", start.guessed as PlatformId[]) : null;
  // This week's research: only VERIFIED and ESTIMATED findings are evidence; AI suggestions are unproven ideas; a
  // finding whose quote wasn't on the cited page is never used (A5 fix).
  const last = await researchRepo.latest(s);
  const fresh = last && now.getTime() - last.updatedAt.getTime() < RESEARCH_FRESH_DAYS * 864e5 ? last : null;
  const rows = (fresh?.findings ?? []).filter((f) => !f.hidden && !(Array.isArray(f.rejected) && f.rejected.length));
  const top = fresh?.top as { label?: ResearchLabel; title?: string; ideas?: string[] } | undefined;
  const findings = [
    ...(top?.title && top.label && top.label !== "ai" ? [{ id: "top", label: top.label, title: top.title, detail: "" }] : []),
    ...rows.filter((f) => f.label === "verified" || f.label === "estimated").map((f) => ({ id: f.id, label: f.label as ResearchLabel, title: f.title, detail: f.detail })),
  ];
  const ideas = [...(top?.ideas ?? []), ...rows.filter((f) => f.label === "ai").map((f) => f.title)].slice(0, 6);
  const insightRows = await analyticsRepo.listInsights(s);
  const insights = insightRows.filter((i) => !i.undone).map((i) => ({ id: i.id, label: i.label as ResearchLabel, title: i.title, evidence: i.evidence }));
  // (A9) Lessons from the team's edits and rejections: only active ones reach the plan (an undone one changes nothing),
  // and the hours they (or an active best-time insight) say to avoid are kept off by code.
  const lessonRows = await learningRepo.listLessons(s);
  const lessons = lessonRows.filter((l) => !l.undone).slice(0, LESSONS_IN_PROMPT).map((l) => ({ id: l.id, text: l.text }));
  const avoid = avoidHours(
    lessonRows.map((l) => ({ undone: l.undone, effect: (l.effect ?? null) as { kind: "avoid_hour"; hour: number } | null })),
    insightRows.map((i) => ({ undone: i.undone, key: (i.source as { key?: string } | null)?.key })),
  );
  const holidays = holidaysBetween(region, today, addDays(today, 30), kind).map((h) => ({ id: h.id, name: h.name, date: h.date }));
  const near = new Set(holidays.map((h) => h.id));
  const farHolidays = [...new Set(holidaysBetween(region, today, addDays(today, 366), kind).filter((h) => !near.has(h.id)).map((h) => h.name))];
  // Campaigns running now or starting soon, not paused; only explicit offers count (A5 fix).
  const live = liveCampaigns(
    (await campaignsRepo.list(s)).map((c) => ({ id: c.id, name: c.name, goal: c.goal, status: c.status, start: c.startDate, end: c.endDate, paused: c.paused })),
    today,
    addDays(today, CAMPAIGN_LOOKAHEAD_DAYS),
  );
  // (BT1) a software business's own free trial is a fact, not an offer
  const offers = campaignOffers(live).filter((o) => !software || announcesOffer(o.text, software));
  const fmtDate = (date: string) => formatCaptionDate(date, ui, cc, { weekday: "long", day: "numeric", month: "long" });
  const weekdays = Array.from({ length: 7 }, (_, d) => formatCaptionDate(`2026-01-${pad(5 + d)}`, ui, cc, { weekday: "long" }));
  const mix = ((fresh?.mix as { pillar: string; percent: number }[] | undefined) ?? []).filter((m) => m && typeof m.pillar === "string");
  const pausedUntil = w.pausedForever ? null : w.pausedUntil && w.pausedUntil.getTime() > now.getTime() ? instantToWallTime(w.pausedUntil, tz) : null;
  const season = seasonOn(today, seasons);
  // (I1) the image engine off: the plan knows the owner's own photos per product and the own videos not used yet
  const media = imageEngineOn() ? null : await ownMedia(s, pick.map((p) => p.id));
  return {
    facts: {
      ...(media ? { media } : {}),
      today,
      nowWall,
      uiLanguage: ui,
      country: region.country,
      seasons,
      season,
      fmtDate,
      weekdays,
      platforms,
      grids,
      mix,
      products: pick,
      insights,
      ...(lessons.length ? { lessons } : {}),
      ...(avoid.length ? { avoid } : {}),
      findings,
      ideas,
      holidays,
      farHolidays,
      campaigns: live.map((c) => ({ id: c.id, name: c.name, start: c.start, end: c.end, offer: offers.find((o) => o.campaignId === c.id)?.text ?? null })),
      offers,
      timeNote,
      ...(software ? { businessType: w.category, software } : {}),
    },
    brain: brain.text,
    region,
    tz,
    captionLanguages: w.captionLanguages?.length ? w.captionLanguages : [brain.data.defaultLanguage],
    products,
    business,
    grid: combinedGrid(grids as Partial<Record<PlatformId, number[][]>>),
    pausedUntil,
    pausedForever: !!w.pausedForever,
    fmtShort: (date: string) => formatCaptionDate(date, ui, cc, { day: "numeric", month: "long" }),
    fmt: { date: fmtDate, time: (h: number) => formatTime(wallTimeToInstant(`${today}T${pad(h)}:00`, tz), region) },
  };
}

/** Idea posts from planner specs (the one way planned posts are made: the API's planning and research use it too). */
/** (I1) The owner's ready photos per product and own videos not on a post yet (the plan prefers what they have). (BT1)
 *  `videos`: a plan's or feature's own short videos (they only fit posts about it, so `ownVideos` leaves them out). */
async function ownMedia(s: ScopedTx, productIds: string[]): Promise<{ photos: Record<string, number>; ownVideos: number; videos?: Record<string, number> }> {
  const photos = await mediaRepo.productPhotos(s, productIds);
  const videos = await mediaRepo.listReady(s, { kind: "video", limit: 20 });
  const unused = await mediaRepo.unused(s, videos.map((v) => v.id));
  const own = new Map([...photos].map(([id, m]) => [id, m.filter((x) => x.kind === "video" && x.status === "ready").map((x) => x.id)]));
  const ofProducts = [...own.values()].flat();
  const free = new Set(ofProducts.length ? await mediaRepo.unused(s, ofProducts) : []);
  const clips = Object.fromEntries([...own].map(([id, v]) => [id, v.filter((x) => free.has(x)).length] as const).filter(([, n]) => n > 0));
  return {
    photos: Object.fromEntries([...photos].map(([id, m]) => [id, m.filter((x) => x.kind !== "video" && x.status === "ready").length])),
    ownVideos: unused.filter((id) => !ofProducts.includes(id)).length,
    ...(Object.keys(clips).length ? { videos: clips } : {}),
  };
}

/** Whether an own video can go out as this format on every one of these platforms (their manifests' limits). */
const videoFits = (v: mediaRepo.MediaRow, format: "reel" | "video", platforms: readonly PlatformId[]) =>
  platforms.every((p) => {
    const m = registry.manifest(p);
    return !takesFormat(m, format) || !ownVideoChecks(m, format, { seconds: v.durationMs != null ? v.durationMs / 1000 : null, width: v.width, height: v.height, bytes: Number(v.bytes ?? 0), mime: v.mime }).some((c) => c.status === "fail");
  });

/** (B11a) Each new post counts against the plan's posts (plan credits first, then top-ups): only as many as are left
 *  are made (all of them while the workspace is unbilled); `usageNotice` sends the 80% / 100% notice afterwards. */
export async function insertIdeas(s: ScopedTx, at: { tz: string; captionLanguages: string[]; now?: Date }, specs: IdeaSpec[], createdBy: string | null): Promise<PostRow[]> {
  const enabled = await accountsRepo.workPlatforms(s);
  const out: PostRow[] = [];
  const photosOf = new Map<string, mediaRepo.MediaRow[]>();
  const now = at.now ?? new Date();
  const { allowed } = await billingRepo.takePosts(s, specs.length);
  for (const spec of specs.slice(0, allowed)) {
    const f = ideaFields(spec, at.captionLanguages, enabled);
    const row = await postsRepo.create(
      s,
      { title: f.title, productId: f.productId, format: f.format, status: f.status, scheduledAt: wallTimeToInstant(f.scheduledAt, at.tz), pillar: f.pillar, campaignId: f.campaignId, step: f.step, createdBy, ...(f.giveaway ? { giveaway: f.giveaway } : {}), ...(f.plan ? { plan: f.plan } : {}) },
      f.platforms.map((platform) => ({ platform, captions: f.captions, hashtags: [], ratio: "" })),
    );
    await billingRepo.countPost(s, row.id, now);
    await attachOwnPhotos(s, { id: row.id, productId: f.productId, format: f.format, platforms: f.platforms }, photosOf);
    out.push(row);
  }
  return out;
}

/** (B11a) After new posts: the plan-usage notice at 80% / 100% (in the app here, on Telegram through the notifier). */
export async function usageNotice(d: { db: Db; now: () => Date; notifier?: AiNotifier | null }, workspaceId: string): Promise<void> {
  const now = d.now();
  const n = await withWorkspace(d.db, workspaceId, async (s) => {
    const w = await workspacesRepo.getCurrent(s);
    const region = { locale: w?.locale || billingFixture.locale, timezone: w?.timezone || "UTC" };
    return billingRepo.postNotice(s, now, (x) => billingDay(x, region, now));
  }).catch(() => null);
  if (n && d.notifier) await d.notifier.notify(workspaceId, { kind: "billing", text: n.text, link: "/app/billing", label: n.level === 100 ? "Upgrade or add posts" : "See usage" }).catch(() => {});
}

/** (I1) The image engine off: a photo post about a product gets the owner's own photos from the product library (the
 *  first that fits every platform; a carousel up to the platforms' maximum), exactly as uploaded. Without one the post
 *  asks the owner (shared/rules/own-photo.ts mediaNeedOf); nothing is ever generated. The one way a new post about a
 *  product gets its photos: planning, campaigns, research ideas and (I1 fix round 1) the studio's "Start from a
 *  product". (BT1) A Reel or video post about a plan or feature with an own short video gets that video (one no other
 *  post uses, that fits every platform). `cache` keeps one product's media across a batch. Returns the attached media
 *  ids. */
export async function attachOwnPhotos(s: ScopedTx, post: { id: string; productId: string | null; format: Format; platforms: readonly string[] }, cache: Map<string, mediaRepo.MediaRow[]> = new Map()): Promise<string[]> {
  if (imageEngineOn() || !post.productId || !["image", "carousel", "story", "reel", "video"].includes(post.format)) return [];
  const pid = post.productId;
  if (!cache.has(pid)) cache.set(pid, ((await mediaRepo.productPhotos(s, [pid])).get(pid) ?? []).filter((m) => m.status === "ready" && !m.parentId && m.width && m.height));
  const own = cache.get(pid) ?? [];
  if (post.format === "reel" || post.format === "video") {
    const format = post.format;
    const fits = own.filter((m) => m.kind === "video" && videoFits(m, format, post.platforms.filter((p): p is PlatformId => registry.has(p))));
    const [clip] = fits.length ? await mediaRepo.unused(s, fits.map((m) => m.id)) : [];
    if (clip) await postsRepo.setMedia(s, post.id, [clip]);
    return clip ? [clip] : [];
  }
  const picks = pickPhotos(own.filter((m) => m.kind !== "video").map((m) => ({ id: m.id, width: m.width!, height: m.height!, bytes: m.bytes, mime: m.mime })), post.format, post.platforms.filter((p) => registry.has(p)).map((p) => registry.manifest(p as PlatformId)));
  if (picks.length) await postsRepo.setMedia(s, post.id, picks.map((p) => p.id));
  return picks.map((p) => p.id);
}

/** The "new posts planned" notice in the app, for active members who may edit and keep that alert on in the app. */
export async function plannedInApp(s: ScopedTx, n: { count: number; what: string; link: string; exceptMemberId: string | null }, now: Date): Promise<number> {
  if (n.count < 1) return 0;
  let sent = 0;
  for (const m of await membersRepo.list(s)) {
    if (m.status !== "active" || m.id === n.exceptMemberId || !can(m.role as Role, "edit")) continue;
    const prefs = await prefsRepo.get(s, m.id);
    if (!mergeNotify(prefs?.notify as Parameters<typeof mergeNotify>[0]).posts_planned?.inapp) continue;
    await notificationsRepo.add(s, { kind: "posts_planned", memberId: m.id, text: plannedText(BRAND.name, n.count, n.what), link: n.link, at: now });
    sent++;
  }
  return sent;
}

async function tellPlanned(d: PlanDeps, ref: PlanRef, n: { count: number; what: string; link: string }): Promise<void> {
  if (n.count < 1 || !d.notifier) return;
  await d.notifier.notify(ref.workspaceId, { kind: "posts_planned", count: n.count, what: n.what, by: BRAND.name, link: n.link, exceptMemberId: ref.memberId }).catch(() => {});
}

/* ---------- the week ---------- */

type WeekCtx = { l: Loaded; days: WeekFacts["days"]; existing: WeekFacts["existing"]; rules: IdeaSpec[]; paused: boolean; first: string; already: boolean };

/** (AWP) The week already has a plan: another week plan is being made for it, or a finished one's posts are still on
 *  it (the button and ContentBee's automatic run never plan one week twice; deleting those posts allows a new plan). */
export async function weekHasPlan(s: ScopedTx, dates: string[], postIds: Set<string>, exceptRunId: string | null = null): Promise<boolean> {
  const runs = (await aiRepo.weekPlanRuns(s, dates[0], dates[dates.length - 1])).filter((r) => r.id !== exceptRunId);
  return runs.some((r) => r.status !== "done" || ((r.output as { postIds?: string[] } | null)?.postIds ?? []).some((id) => postIds.has(id)));
}

/** (BT1) A plan's or feature's own words, for the rule planner's check of its titles. */
function softwareWords(l: Pick<Loaded, "products">, id: string): { category?: string; description?: string; tags?: string[]; price?: number; priceKnown?: boolean; linkKind?: LinkKind | null } {
  const p = l.products.find((x) => x.id === id);
  return p ? { category: p.category, description: p.description, tags: p.tags, price: Number(p.price ?? 0), priceKnown: p.priceKnown && p.price != null, linkKind: p.linkKind as LinkKind | null } : {};
}

async function weekContext(s: ScopedTx, now: Date, date: string, runId: string | null = null): Promise<WeekCtx> {
  const l = await loadStrategy(s, now);
  const dates = weekDates(date, l.region.weekStart);
  const rows = await postsRepo.list(s, { from: wallTimeToInstant(`${dates[0]}T00:00`, l.tz), to: wallTimeToInstant(`${addDays(dates[6], 1)}T00:00`, l.tz) });
  const already = await weekHasPlan(s, dates, new Set(rows.map((r) => r.id)), runId);
  const existing = rows.filter((p) => p.scheduledAt).map((p) => {
    const wall = instantToWallTime(p.scheduledAt!, l.tz);
    return { date: wall.slice(0, 10), hour: Number(wall.slice(11, 13)), title: p.title, pillar: p.pillar, format: p.format };
  });
  // Paused: no post before the pause ends (for good: none at all).
  const blocked = (wall: string) => l.pausedForever || (!!l.pausedUntil && wall < l.pausedUntil);
  const days = dates.map((d) => {
    const taken = existing.filter((e) => e.date === d).length;
    if (d < l.facts.today || `${d}T${pad(PLAN_LAST_HOUR)}:00` <= l.facts.nowWall) return { date: d, room: 0, why: "in the past" };
    if (blocked(`${d}T${pad(PLAN_LAST_HOUR)}:00`)) return { date: d, room: 0, why: "posting is paused" };
    return { date: d, room: Math.max(0, PLAN_MAX_PER_DAY - taken), ...(taken >= PLAN_MAX_PER_DAY ? { why: "full" } : {}) };
  });
  const promo = l.facts.products.map((p) => ({ id: p.id, name: p.name, stock: null, promote: true, ...(l.business ? softwareWords(l, p.id) : {}) }));
  const rules = planWeek({ ...(l.business ? { business: l.business } : {}), date, weekStart: l.region.weekStart, now: l.facts.nowWall, posts: existing.map((e) => ({ scheduledAt: `${e.date}T${pad(e.hour)}:00` })), products: promo, grid: l.grid, timeNote: l.facts.timeNote ?? undefined, avoid: l.facts.avoid ?? [] }).filter((x) => !blocked(x.at));
  return { l, days, existing, rules, paused: l.pausedForever || days.some((d) => d.why === "posting is paused"), first: dates[0], already };
}

/** (R4) What the reach playbook goes by for a week's plan: the active insights with their keys (own results VERIFIED or
 *  ESTIMATED, the browser-read audience ESTIMATED), this week's platform signals, the owner's unused own videos that
 *  fit a Reel on every platform, each product's photo count and the audience's online hours. */
export async function playbookContext(s: ScopedTx, l: Pick<Loaded, "facts" | "captionLanguages" | "fmt" | "products">, now: Date): Promise<PlaybookCtx & { videoIds: string[] }> {
  const rows = (await analyticsRepo.listInsights(s)).filter((i) => !i.undone);
  const insights = rows.map((i) => ({ key: (i.source as { key?: string } | null)?.key ?? "", label: i.label as "verified" | "estimated" | "ai", title: i.title, evidence: i.evidence })).filter((i) => i.key);
  const audienceHours: Record<string, { title: string; evidence: string }> = {};
  for (const i of insights) if (i.key.startsWith("audience:hours:")) audienceHours[i.key.split(":")[2]] = { title: i.title, evidence: i.evidence };
  const signals = (await trendsRepo.weekSignals(s, now)).groups;
  const platforms = l.facts.platforms;
  const photos = await mediaRepo.productPhotos(s, l.products.map((p) => p.id));
  // (BT1) a plan's own video only fits a post about it (attachOwnPhotos), so the playbook leaves it out
  const ofProducts = new Set([...photos.values()].flat().map((m) => m.id));
  const videos = (await mediaRepo.listReady(s, { kind: "video", limit: 20 })).filter((v) => !ofProducts.has(v.id) && videoFits(v, "reel", platforms));
  const videoIds = await mediaRepo.unused(s, videos.map((v) => v.id));
  return {
    insights,
    signals,
    ownVideos: videoIds.length,
    videoIds,
    platforms,
    accepts: (ps, f) => planFormats((ps.length ? ps : platforms).map((id) => registry.manifest(id))).includes(f),
    photos: Object.fromEntries([...photos].map(([id, m]) => [id, m.filter((x) => x.kind === "image").length])),
    audienceHours,
    timeNote: l.facts.timeNote ?? null,
    fmt: { hour: l.fmt.time },
    lang: l.captionLanguages[0],
  };
}

/** (A9) How often each format was used this week (the format experiment tries the one used less). */
const formatsUsed = (existing: { format: string }[]): Partial<Record<Format, number>> => {
  const out: Partial<Record<Format, number>> = {};
  for (const e of existing) out[e.format as Format] = (out[e.format as Format] ?? 0) + 1;
  return out;
};

/** "Generate next week": idea posts for the week holding `date`, planned by the strategy agent (or the rule planner
 *  when the AI is off, over budget, failing or plans nothing usable). */
export async function planWeekRun(d: PlanDeps, ref: PlanRef, date: string, progress: (pct: number) => Promise<void> = async () => {}): Promise<WeekOutcome> {
  const ctx = await withWorkspace(d.db, ref.workspaceId, (s) => weekContext(s, d.now(), date, ref.runId ?? null));
  await progress(15);
  if (ctx.already) return { by: "rules", fallback: null, postIds: [], count: 0, paused: false, model: "", provider: "stand-in", already: true, week: ctx.first };
  let specs = ctx.rules;
  let by: PlanBy = "rules";
  let fallback: PlanFallback | null = d.rt ? null : "off";
  let model = "";
  let provider = "stand-in";
  const room = ctx.days.reduce((n, x) => n + x.room, 0);
  if (d.rt && room > 0) {
    try {
      const facts: WeekFacts = { ...ctx.l.facts, days: ctx.days, existing: ctx.existing, maxNew: Math.min(PLAN_MAX_PER_WEEK, room) };
      const res = await planWeekAi(d.rt, { workspaceId: ref.workspaceId, memberId: ref.memberId, runId: ref.runId ?? null, jobId: ref.runId ?? null }, facts, ctx.l.brain);
      model = res.model;
      provider = res.provider;
      if (res.value.length || !ctx.rules.length) {
        specs = res.value;
        by = "ai";
      } else fallback = "failed";
    } catch (e) {
      if (!(e instanceof AiError)) throw e;
      fallback = fallbackOfPlan(e.kind);
    }
  }
  if (by === "rules") specs = specs.map((x) => ({ ...x, plan: { why: x.plan?.why ?? "", by: "rules", fallback } }));
  // (AWP) ContentBee's own weekly plan: its posts say so on the calendar ("Planned by ContentBee")
  if (ref.auto) specs = specs.map((x) => ({ ...x, plan: { why: x.plan?.why ?? "", by: x.plan?.by ?? by, ...(x.plan?.fallback !== undefined ? { fallback: x.plan.fallback } : {}), auto: true } }));
  // (A9) one post of the week is a small experiment (a question as the hook, another hour or another format), labelled
  // as one; it keeps every limit (a free hour on its own day, never a video nobody filmed)
  // (B11a) the weekly A/B test and the reach playbook are Growth features (plan gate "playbook")
  const playbookOn = (await withWorkspace(d.db, ref.workspaceId, (s) => billingRepo.state(s))).gates.includes("playbook");
  const exp = !playbookOn ? null : pickExperiment(
    specs.filter((x) => !(ctx.l.pausedUntil && x.at < ctx.l.pausedUntil)),
    { week: weekNumber(ctx.first), grid: ctx.l.grid, avoid: ctx.l.facts.avoid ?? [], used: formatsUsed(ctx.existing), fmt: { hour: ctx.l.fmt.time }, dow: mondayIndex, accepts: (p, f) => planFormats((p.platforms?.length ? p.platforms : ctx.l.facts.platforms).map((id) => registry.manifest(id))).includes(f) },
  );
  if (exp) {
    const i = specs.indexOf(specs.filter((x) => !(ctx.l.pausedUntil && x.at < ctx.l.pausedUntil))[exp.index]);
    if (i >= 0 && exp.post.at > ctx.l.facts.nowWall) specs = specs.map((x, k) => (k === i ? exp.post : x));
  }
  // (R4) the reach playbook: formats by evidence (Reels from the owner's own unused videos first, a carousel for saves
  // where a product has the photos), every post's choices with their reasons and labels; the experiment and campaign
  // posts keep their format
  const pb = await withWorkspace(d.db, ref.workspaceId, (s) => playbookContext(s, ctx.l, d.now()));
  const played = playbookOn ? applyPlaybook(specs, pb) : { posts: specs, reelFromVideo: new Map<number, number>() };
  specs = played.posts;
  await progress(80);
  const what = `for the week of ${ctx.l.fmtShort(ctx.first)}${ref.auto ? " (automatically, after the weekly research)" : ""}`;
  const link = ref.auto ? `/app/calendar?date=${ctx.first}` : "/app/calendar";
  const now = d.now();
  const how = by === "ai" ? " with the AI" : fallback ? ` (simple plan: ${fallback})` : "";
  const made = await withWorkspace(d.db, ref.workspaceId, async (s) => {
    const rows = await insertIdeas(s, { tz: ctx.l.tz, captionLanguages: ctx.l.captionLanguages, now }, specs, ref.memberId);
    // (R4) each Reel the playbook made gets one of the owner's own unused videos (never the same one twice)
    for (const [k, i] of played.reelFromVideo.entries()) if (rows[i] && pb.videoIds[k]) await postsRepo.setMedia(s, rows[i].id, [pb.videoIds[k]]);
    const count = countText(rows.length, { one: "post", other: "posts" });
    // (A9 follow-up) the week's date as the workspace writes dates (its language and region), never ISO
    const week = ctx.l.fmtShort(ctx.first);
    const text = ref.auto ? `Planned by ${BRAND.name} automatically after the weekly research: ${count} for the week of ${week}${how}` : `Planned ${count} for the week of ${week}${how}`;
    await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: "ai", action: ref.auto ? "posts.auto_planned" : "posts.planned", detail: { what: text } });
    await plannedInApp(s, { count: rows.length, what, link, exceptMemberId: ref.memberId }, now);
    return rows;
  });
  // (AWP) the automatic plan sends its own summary to the approvers (post count per platform, a link to the week)
  if (ref.auto) {
    if (made.length && d.notifier) await d.notifier.notify(ref.workspaceId, { kind: "week_planned", week: ctx.first, postIds: made.map((r) => r.id) }).catch(() => {});
  } else await tellPlanned(d, ref, { count: made.length, what, link });
  if (made.length) await usageNotice(d, ref.workspaceId);
  return { by, fallback, postIds: made.map((r) => r.id), count: made.length, paused: ctx.paused && made.length === 0, model, provider, week: ctx.first };
}

/* ---------- campaigns ---------- */

/** The offer a campaign sets with its name and goal, or null. (BT1) A software business's free trial isn't one. */
const offerOf = (name: string, goal: string, software: SoftwareFacts | null) => (explicitOffer(software ? withoutTrial(`${name} · ${goal}`) : `${name} · ${goal}`) ? `${name}${goal ? `: ${goal}` : ""}` : null);

/** The campaign's products for the agent: the owner's picks that aren't out of stock, in-season ones first, each
 *  marked when it is out of season now (A5 re-test: in-season ones are preferred, products balanced across slots). */
function campaignProducts(l: Loaded, ids: string[]): StrategyFacts["products"] {
  const list = inStock(ids, l.products).map((p) => l.products.find((x) => x.id === p.id)!);
  const off = (p: (typeof list)[number]) => !!offSeasonProduct({ name: p.name, tags: p.tags, category: p.category }, l.facts.today, l.facts.seasons);
  return [...list.filter((p) => !off(p)), ...list.filter(off)].map((p) => ({ id: p.id, name: p.name, category: p.category, words: productWords(p), offSeason: off(p) }));
}

/** (A5 re-test) Every post on the calendar from `from` to `to` (dates), with its hour and platforms: the limits count
 *  them when a campaign's posts are placed. */
async function busyBetween(s: ScopedTx, tz: string, from: string, to: string, except?: string): Promise<BusySlot[]> {
  const rows = await postsRepo.list(s, { from: wallTimeToInstant(`${from}T00:00`, tz), to: wallTimeToInstant(`${addDays(to, 1)}T00:00`, tz) });
  return rows
    .filter((p) => p.scheduledAt && p.id !== except)
    .map((p) => {
      const wall = instantToWallTime(p.scheduledAt!, tz);
      return { date: wall.slice(0, 10), hour: Number(wall.slice(11, 13)), platforms: p.versions.map((v) => v.platform) };
    });
}

async function fillCampaign(d: PlanDeps, ref: PlanRef, l: Loaded, software: SoftwareFacts | null, c: CampaignFacts["campaign"], productIds: string[], slots: ProposedPost[], slotNotes: string[]): Promise<{ plan: ProposedPost[]; by: PlanBy; fallback: PlanFallback | null; model: string; provider: string }> {
  const rules = (fallback: PlanFallback | null) => slots.map((x) => ({ ...x, by: "rules" as const, fallback }));
  if (!d.rt) return { plan: rules("off"), by: "rules", fallback: "off", model: "", provider: "stand-in" };
  if (!slots.length) return { plan: [], by: "rules", fallback: null, model: "", provider: "stand-in" };
  try {
    const facts: CampaignFacts = { ...l.facts, ...(software ? { software } : {}), products: campaignProducts(l, productIds), campaign: c, slots, slotNotes };
    const res = await planCampaignAi(d.rt, { workspaceId: ref.workspaceId, memberId: ref.memberId, runId: ref.runId ?? null, jobId: ref.runId ?? null }, facts, l.brain);
    const ai = res.value.some((x) => x.by === "ai");
    // Slots the AI's answer didn't pass keep the rule planner's version (and say so).
    return { plan: res.value.map((x) => (x.by === "ai" ? x : { ...x, by: "rules" as const, fallback: "failed" as const })), by: ai ? "ai" : "rules", fallback: ai ? null : "failed", model: res.model, provider: res.provider };
  } catch (e) {
    if (!(e instanceof AiError)) throw e;
    const f = fallbackOfPlan(e.kind);
    return { plan: rules(f), by: "rules", fallback: f, model: "", provider: "stand-in" };
  }
}

/** A new campaign's plan (nothing saved): code lays out the slots (steps lined up with the dates, best free hours), the
 *  strategy agent fills what each is about. The API checked the input before the job started. */
export async function proposeRun(d: PlanDeps, ref: PlanRef, input: CampaignInput, progress: (pct: number) => Promise<void> = async () => {}): Promise<ProposeOutcome> {
  const { l, busy } = await withWorkspace(d.db, ref.workspaceId, async (s) => {
    const l = await loadStrategy(s, d.now());
    return { l, busy: await busyBetween(s, l.tz, addDays(input.start, -3), input.end) };
  });
  await progress(15);
  const products = campaignProducts(l, input.productIds);
  const software = softwareIn(l, { name: input.name, goal: input.goal });
  const planned = proposeSlots({ ...(software ? { businessType: l.facts.businessType } : {}), type: input.type, name: input.name.trim(), start: input.start, end: input.end, products, today: l.facts.today, nowWall: l.facts.nowWall, busy, platforms: input.platforms, fmt: l.fmt, timeNote: l.facts.timeNote }, l.grid);
  const slots = planned.map((x) => x.post);
  const campaign = { id: null, name: input.name.trim(), type: input.type, goal: input.goal, start: input.start, end: input.end, platforms: input.platforms, offer: offerOf(input.name, input.goal, software), giveaway: campaignGiveaway(input), notes: input.notes ?? "" };
  const r = await fillCampaign(d, ref, l, software, campaign, input.productIds, slots, planned.map((x) => x.note));
  return { by: r.by, fallback: r.fallback, proposals: r.plan, model: r.model, provider: r.provider };
}

/** "Fill empty slots": an idea post for every slot of the campaign's sequence without one (the rule planner's slots,
 *  lined up with the campaign's dates), made by the strategy agent when it can. */
export async function fillRun(d: PlanDeps, ref: PlanRef, campaignId: string, progress: (pct: number) => Promise<void> = async () => {}): Promise<FillOutcome> {
  const loaded = await withWorkspace(d.db, ref.workspaceId, async (s) => {
    const l = await loadStrategy(s, d.now());
    const c = await campaignsRepo.get(s, campaignId);
    if (!c) return null;
    const posts = await postsRepo.list(s, { campaignId });
    const giveaway = (posts.find((p) => p.giveaway)?.giveaway as Giveaway | null | undefined) ?? null;
    const busy = await busyBetween(s, l.tz, addDays(c.startDate, -3), c.endDate);
    const off = new Set(campaignProducts(l, c.productIds).filter((p) => p.offSeason).map((p) => p.id));
    const ideas = fillSlotIdeas(
      { id: c.id, name: c.name, start: c.startDate, end: c.endDate, sequence: c.sequence as SequenceStep[], platforms: c.platforms as PlatformId[], productIds: c.productIds },
      posts.map((p) => ({ step: p.step as SequenceStep | null })),
      l.products.map((p) => ({ id: p.id, name: p.name, stock: p.stock, ...(l.business ? softwareWords(l, p.id) : {}) })),
      l.facts.today,
      l.grid,
      giveaway,
      { busy, offSeason: (id) => off.has(id), fmt: l.fmt, timeNote: l.facts.timeNote, ...(l.business ? { business: l.business } : {}) },
    );
    return { l, c, ideas, giveaway };
  });
  if (!loaded) throw new AiError("invalid", "That campaign no longer exists.", { retryable: false });
  await progress(15);
  const { l, c, ideas, giveaway } = loaded;
  const slots: ProposedPost[] = ideas.map((x) => ({ step: x.step!, date: x.at.slice(0, 10), hour: Number(x.at.slice(11, 13)), productId: x.productId, title: x.title, format: x.format, why: x.plan?.why ?? "" }));
  const software = softwareIn(l, { name: c.name, goal: c.goal });
  const campaign = { id: c.id, name: c.name, type: "Something else", goal: c.goal, start: c.startDate, end: c.endDate, platforms: c.platforms as PlatformId[], offer: offerOf(c.name, c.goal, software), giveaway: giveawaySet(giveaway) ? giveaway : null, notes: "" };
  const r = await fillCampaign(d, ref, l, software, campaign, c.productIds, slots, ideas.map((x) => x.note ?? ""));
  const specs: IdeaSpec[] = ideas.map((x, i) => {
    const p = r.plan[i] ?? slots[i];
    return { ...x, title: p.title, productId: p.productId, format: p.format, at: `${p.date}T${pad(p.hour)}:00`, plan: { why: p.why ?? x.plan?.why ?? "", by: p.by ?? "rules", fallback: p.by === "ai" ? null : r.fallback } };
  });
  await progress(80);
  const now = d.now();
  const what = `for the campaign “${c.name}”`;
  const made = await withWorkspace(d.db, ref.workspaceId, async (s) => {
    const rows = await insertIdeas(s, { tz: l.tz, captionLanguages: l.captionLanguages, now }, specs, ref.memberId);
    await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: "ai", action: "campaign.filled", targetType: "campaign", targetId: c.id, detail: { what: `Drafted ${countText(rows.length, { one: "post", other: "posts" })} for “${c.name}”${r.by === "ai" ? " with the AI" : ""}` } });
    await plannedInApp(s, { count: rows.length, what, link: `/app/campaigns/${c.id}`, exceptMemberId: ref.memberId }, now);
    return rows;
  });
  await tellPlanned(d, ref, { count: made.length, what, link: `/app/campaigns/${c.id}` });
  if (made.length) await usageNotice(d, ref.workspaceId);
  return { by: r.by, fallback: r.fallback, postIds: made.map((x) => x.id), count: made.length, model: r.model, provider: r.provider };
}

/* ---------- (A5 re-test) the first week, at the end of onboarding ---------- */

/** What onboarding knows when it plans the first week (the workspace isn't written yet: everything comes from the
 *  draft). Products are the draft's, by their draft key. */
export type FirstWeekInput = {
  name: string;
  category: string;
  about: string;
  audience: string;
  city: string;
  region: WorkspaceRegion;
  captionLanguages: string[];
  tone: string;
  /** `price`, `billingPeriod`, `linkKind` (BT1): a software business's plan or feature. */
  products: { key: string; name: string; category: string; tags: string[]; description: string; colorName: string; price?: number | null; billingPeriod?: BillingPeriod | null; linkKind?: LinkKind | null }[];
  platforms: PlatformId[];
  nowWall: WallTime;
};

/** The facts and the brain for the first week's plan: 7 days from today, one post a day at most (the owner starts
 *  small), the starting-guess best times for the business type and region, the market's holidays and season. */
export function firstWeekFacts(i: FirstWeekInput): { facts: WeekFacts; brain: string } {
  const ui = uiLanguage();
  const cc = countryCode(i.region);
  const today = i.nowWall.slice(0, 10);
  const seasons = markets.seasonsFor(i.region.country);
  const fmtDate = (date: string) => formatCaptionDate(date, ui, cc, { weekday: "long", day: "numeric", month: "long" });
  const { grids } = gridsWithStart({}, i.platforms, i.category, i.region.country);
  // (BT1) a software business: what its draft's own words back
  const software = softwareFacts({ category: i.category, name: i.name, about: i.about }, i.products);
  const kind = productKindOf(i.category);
  const holidays = holidaysBetween(i.region, today, addDays(today, 30), kind).map((h) => ({ id: h.id, name: h.name, date: h.date }));
  const near = new Set(holidays.map((h) => h.id));
  const days = Array.from({ length: 7 }, (_, n) => addDays(today, n)).map((date) => (`${date}T${pad(PLAN_LAST_HOUR)}:00` <= i.nowWall ? { date, room: 0, why: "in the past" } : { date, room: 1 }));
  const facts: WeekFacts = {
    today,
    nowWall: i.nowWall,
    uiLanguage: ui,
    country: i.region.country,
    seasons,
    season: seasonOn(today, seasons),
    fmtDate,
    weekdays: Array.from({ length: 7 }, (_, d) => formatCaptionDate(`2026-01-${pad(5 + d)}`, ui, cc, { weekday: "long" })),
    platforms: i.platforms,
    grids,
    mix: [],
    products: i.products.map((p) => ({ id: p.key, name: p.name, category: p.category, words: productWords(p) })),
    insights: [],
    findings: [],
    ideas: [],
    holidays,
    farHolidays: [...new Set(holidaysBetween(i.region, today, addDays(today, 366), kind).filter((h) => !near.has(h.id)).map((h) => h.name))],
    campaigns: [],
    offers: [],
    timeNote: startingTimeNote(i.category, i.platforms),
    ...(software ? { businessType: i.category, software } : {}),
    days,
    existing: [],
    maxNew: days.filter((d) => d.room > 0).length,
  };
  const brain = renderBrain({
    name: i.name,
    category: i.category,
    about: i.about,
    audience: i.audience,
    city: i.city,
    country: i.region.country,
    delivery: [],
    ordersByInbox: false,
    website: "",
    hours: "",
    currency: i.region.currency,
    locale: i.region.locale,
    captionLanguages: i.captionLanguages,
    defaultLanguage: i.captionLanguages[0] ?? "en",
    tone: i.tone,
    hashtags: [],
    ctas: [],
    banned: [],
    products: i.products.map((p) => ({ name: p.name, category: p.category, price: software ? (p.price ?? null) : null, stock: null, sizes: "", tags: p.tags, description: p.description, promote: true, billingPeriod: p.billingPeriod ?? null, linkKind: p.linkKind ?? null })),
  });
  return { facts, brain };
}

/** The first week planned by the strategy agent (metered like any plan). The specs' `productId` is the draft
 *  product's key. Throws AiError (a cap before the call, a failure after the runner's retries). */
export async function firstWeekAi(rt: AiRuntime, ref: PlanRef, i: FirstWeekInput): Promise<{ specs: IdeaSpec[]; model: string; provider: string }> {
  const { facts, brain } = firstWeekFacts(i);
  const res = await planWeekAi(rt, { workspaceId: ref.workspaceId, memberId: ref.memberId, runId: ref.runId ?? null, jobId: ref.runId ?? null }, facts, brain);
  return { specs: res.value, model: res.model, provider: res.provider };
}
