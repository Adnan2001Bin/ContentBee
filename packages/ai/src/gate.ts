/* The quality gate around one post (A3, specs/ai/architecture.md §10): the hard rules and the fact rules (code,
   shared/rules/quality.ts + facts.ts), then the AI reviewer (agents/reviewer.ts), one score with reasons, the
   "needs a person" flag, and Autopilot's decision on the real score. The same functions run on submit in the app, after
   a Telegram change, after the text engine writes, and when Autopilot hands a pre-written post on. Reads and writes go
   through withWorkspace; the AI call itself runs outside any transaction (a quick call, 20 s). */
import { imageEngineOn } from "@contentbee/config";
import { isVideoFormat } from "@contentbee/shared/rules/own-video";
import { aiRepo, automationRepo, campaignsRepo, postsRepo, productsRepo, withWorkspace, workspacesRepo, type Db, type ScopedTx } from "@contentbee/db";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { allWords, autopilotDecision, RECOMMENDED_RULES, scheduledChangeNeedsApproval, type Decision, type PostContent } from "@contentbee/shared/rules/automation";
import { instantToWallTime, wallTimeToInstant } from "@contentbee/shared/rules/format";
import { isSoftware } from "@contentbee/shared/rules/business-kind";
import { gateFor, nextStatus, postContentOf } from "@contentbee/shared/rules/posts";
import { usedVideo, type VideoUse } from "@contentbee/shared/rules/video";
import type { GateCheck } from "@contentbee/shared/rules/quality";
import { captionsHash, gateRunChecks, reviewChecks, reviewReasons, type PostReview, type ReviewItem } from "@contentbee/shared/rules/review";
import type { PostAi } from "@contentbee/shared/rules/captions";
import { ownWriting } from "@contentbee/shared/rules/writing";
import type { AutomationRules, BillingPeriod, ContentItem, LinkKind, PostStatus, Product, PublishMode, QualityCheck, Workspace } from "@contentbee/shared/types";
import { codeItems, reviewTexts, type ReviewMemo, type ReviewMemoEntry, type ReviewTarget } from "./agents/reviewer";
import { visualBacking, type PostFacts } from "./agents/text";
import type { CallRef } from "./meter";
import { capScopeOf, fallbackFor, loadPostFacts } from "./post-facts";
import { reviewPromptVersion } from "./prompts/review";
import type { Runner } from "./run";
import { AiError } from "./types";

/** How many earlier captions the near-copy check compares with. */
export const RECENT_CAPTIONS = 30;

const name = (id: PlatformId) => (registry.has(id) ? registry.manifest(id).name : id);

/** Everything the gate needs about one post, read inside the workspace. */
export type GateLoad = {
  postId: string;
  title: string;
  status: string;
  facts: PostFacts;
  brain: string;
  /** Captions per platform version (what is checked). */
  captions: Partial<Record<PlatformId, Record<string, string>>>;
  /** Earlier posts' captions (newest first), for the near-copy check. */
  recent: { title: string; text: string }[];
  /** The words are the text engine's (not a person's, not the simple version). */
  aiText: boolean;
  /** The latest stored review, if any. */
  latest: PostReview | null;
};

export async function loadGate(s: ScopedTx, postId: string): Promise<GateLoad> {
  const loaded = await loadPostFacts(s, postId);
  const r = (await postsRepo.get(s, postId))!;
  const captions: GateLoad["captions"] = {};
  for (const v of r.versions) captions[v.platform as PlatformId] = { ...((v.captions ?? {}) as Record<string, string>) };
  const others = (await postsRepo.list(s))
    .filter((p) => p.id !== postId && p.status !== "idea")
    .sort((a, b) => (b.scheduledAt?.getTime() ?? 0) - (a.scheduledAt?.getTime() ?? 0))
    .slice(0, RECENT_CAPTIONS);
  const recent = others.flatMap((p) => {
    const texts = new Set(p.versions.flatMap((v) => Object.values((v.captions ?? {}) as Record<string, string>)).filter((t) => t?.trim()));
    return [...texts].map((text) => ({ title: p.title, text }));
  });
  const run = (await postsRepo.latestQuality(s, [postId])).get(postId);
  const ai = r.ai as PostAi | null;
  return { postId, title: r.title, status: r.status, facts: loaded.facts, brain: loaded.brain, captions, recent, aiText: !!ai && !ai.fallback, latest: (run?.review as PostReview | null) ?? null };
}

/** The captions to check: every non-empty caption of every platform version the post is on. */
export function targetsOf(captions: GateLoad["captions"]): ReviewTarget[] {
  return Object.entries(captions).flatMap(([platform, byLang]) =>
    Object.entries(byLang ?? {})
      .filter(([, t]) => t?.trim())
      .map(([lang, text]) => ({ key: `${platform}|${lang}`, platform: platform as PlatformId, lang, text })),
  );
}

/** Builds the review from findings. `software` (BT1): the software rules' prompt version judged it. */
export function buildReview(items: ReviewItem[], o: { by: "ai" | "rules"; at: Date; tries: number; textHash: string; model?: string; software?: boolean; unavailable?: PostReview["unavailable"]; capScope?: PostReview["capScope"] }): PostReview {
  return {
    by: o.by,
    at: o.at.toISOString(),
    checks: reviewChecks(items, name),
    items,
    needsPerson: items.some((i) => i.status === "fail"),
    reasons: reviewReasons(items, name),
    tries: o.tries,
    textHash: o.textHash,
    ...(o.by === "ai" ? { model: o.model ?? "", promptVersion: reviewPromptVersion(!!o.software, ownWriting(items.map((i) => i.platform)).length > 0) } : {}),
    ...(o.by === "rules" ? { unavailable: o.unavailable ?? "off", ...(o.capScope ? { capScope: o.capScope } : {}) } : {}),
  };
}

/** Reviews the post's captions: the AI reviewer when `rt` is given and works, else code's checks only (the reason is
 *  kept). Never throws for an AI failure. */
export async function reviewLoaded(rt: Runner | null, ref: CallRef, g: GateLoad, o: { now: Date; tries?: number; signal?: AbortSignal; memo?: ReviewMemo | null }): Promise<PostReview> {
  const targets = targetsOf(g.captions);
  const textHash = captionsHash(g.captions);
  // (BT1) Software: a post isn't about its picture and a plan has no visible details, so these two don't look at it.
  const software = !!g.facts.business;
  const own = software ? null : { own: [g.title, g.facts.product?.name ?? "", ...Object.values(g.facts.product?.names ?? {})].filter(Boolean).join("\n") };
  const visual = software ? null : { backing: visualBacking(g.facts, [g.title, g.facts.campaign?.name ?? "", g.facts.campaign?.goal ?? ""].join("\n")), ai: g.aiText };
  const code = targets.flatMap((t) => codeItems(t, g.recent, g.facts.audience, own, visual));
  const base = { at: o.now, tries: o.tries ?? 0, textHash, software };
  // The AI's items hold the script check; code's near copies, copied audience text and instructions stay.
  const merged = (r: { items: Map<string, ReviewItem[]> }) =>
    targets.flatMap((t) => [...(r.items.get(t.key) ?? code.filter((c) => c.platform === t.platform && c.lang === t.lang && c.kind === "language")), ...code.filter((c) => c.platform === t.platform && c.lang === t.lang && c.kind !== "language")]);
  if (!rt) return withoutAi(g, code, ref, targets, merged, { ...base, unavailable: "off" }, o.memo ?? null);
  if (!targets.length) return buildReview([], { ...base, by: "ai", model: "" });
  try {
    const r = await reviewTexts(rt, ref, g.facts, targets, g.brain, { ...(o.signal ? { signal: o.signal } : {}), memo: o.memo ?? null });
    return buildReview(merged(r), { ...base, by: "ai", model: r.model });
  } catch (e) {
    if (!(e instanceof AiError)) throw e;
    return withoutAi(g, code, ref, targets, merged, { ...base, unavailable: fallbackFor(e) ?? "failed", capScope: capScopeOf(e) }, o.memo ?? null);
  }
}

/** (A6 fix) The review when the AI reviewer can't run (off, over budget, down). The verdicts it already gave these
 *  exact captions with the same facts still count (the memo: an Undo back to a reviewed text keeps its review). Else
 *  code's checks, and an earlier "needs a person" from the AI stays until the AI checks again: a review by code alone
 *  never clears it (the reason says the AI hasn't checked the new words). */
async function withoutAi(
  g: GateLoad,
  code: ReviewItem[],
  ref: CallRef,
  targets: ReviewTarget[],
  merged: (r: { items: Map<string, ReviewItem[]> }) => ReviewItem[],
  o: { at: Date; tries: number; textHash: string; software?: boolean; unavailable: NonNullable<PostReview["unavailable"]>; capScope?: PostReview["capScope"] },
  memo: ReviewMemo | null,
): Promise<PostReview> {
  if (memo && targets.length) {
    const r = await reviewTexts(null, ref, g.facts, targets, g.brain, { memo }).catch(() => null);
    if (r && targets.every((t) => r.items.has(t.key))) return buildReview(merged(r), { at: o.at, tries: o.tries, textHash: o.textHash, by: "ai", model: r.model, software: o.software });
  }
  const review = buildReview(code, { at: o.at, tries: o.tries, textHash: o.textHash, by: "rules", unavailable: o.unavailable, ...(o.capScope ? { capScope: o.capScope } : {}) });
  const prev = g.latest;
  // The AI's reasons (or ones carried from it before); code's own findings are checked again above.
  const fromAi = !prev?.needsPerson ? [] : prev.by === "ai" ? prev.reasons : prev.reasons.filter((r) => r.startsWith(NOT_RECHECKED));
  if (!fromAi.length) return review;
  const kept = fromAi.map((r) => (r.startsWith(NOT_RECHECKED) ? r : `${NOT_RECHECKED}${r}`));
  return { ...review, needsPerson: true, reasons: [...review.reasons, ...kept].slice(0, 5) };
}

/** Starts a reason the AI gave for earlier words that it hasn't checked again. */
export const NOT_RECHECKED = "Not checked by the AI since: ";

/* ---------- the rule gate (hard rules + fact rules) ---------- */

const asProduct = (p: productsRepo.ProductRow): Product => ({
  id: p.id,
  name: p.name,
  category: p.category,
  price: p.price ?? 0,
  sizes: p.sizes,
  stock: p.stock,
  color: p.color,
  ...(p.colorName ? { colorName: p.colorName } : {}),
  shape: p.shape as Product["shape"],
  tags: p.tags,
  names: (p.names ?? {}) as Product["names"],
  description: p.description,
  priceKnown: p.priceKnown,
  ...(p.billingPeriod ? { billingPeriod: p.billingPeriod as BillingPeriod } : {}),
  ...(p.linkKind ? { linkKind: p.linkKind as LinkKind } : {}),
});

export type RuleGate = { platform: PlatformId; checks: GateCheck[]; score: number }[];

/** The hard and fact checks of every platform version, from what is saved. */
export async function ruleGate(s: ScopedTx, postId: string): Promise<RuleGate> {
  const r = await postsRepo.get(s, postId);
  if (!r) return [];
  const w = await workspacesRepo.getCurrent(s);
  const kit = await workspacesRepo.brandKit(s);
  const product = r.productId ? await productsRepo.get(s, r.productId) : null;
  const campaign = r.campaignId ? await campaignsRepo.get(s, r.campaignId) : null;
  const media = (await postsRepo.media(s, [postId])).get(postId) ?? [];
  const enabled = new Set(registry.enabled().map((m) => m.id));
  const platforms = r.versions.map((v) => v.platform as PlatformId).filter((p) => enabled.has(p));
  const item = {
    platforms,
    step: r.step as ContentItem["step"],
    giveaway: (r.giveaway as ContentItem["giveaway"]) ?? null,
    captions: { ...((r.versions[0]?.captions ?? {}) as Record<string, string>) },
    versions: Object.fromEntries(r.versions.filter((v) => v.ratio).map((v) => [v.platform, { captions: v.captions as Record<string, string>, hashtags: v.hashtags, ratio: v.ratio }])),
    media: media.map((m) => ({ id: m.id, src: "", thumb: "", name: m.name ?? "", ...(m.width ? { width: m.width } : {}), ...(m.height ? { height: m.height } : {}), ...(m.kind === "video" ? { kind: "video" as const, bytes: m.bytes, mime: m.mime, ...(m.durationMs != null ? { seconds: m.durationMs / 1000 } : {}), ...((m.info as { videoCodec?: string } | null)?.videoCodec ? { codec: (m.info as { videoCodec: string }).videoCodec } : {}) } : { bytes: m.bytes, mime: m.mime }) })),
    // (V1) the format: a Reel or video post is checked for the owner's video (each platform's rules), or waits for it
    format: r.format as ContentItem["format"],
    // (A7) the engine's image: its product-pixel check is the "unchanged" line
    image: imageEngineOn() ? ((r.image as ContentItem["image"]) ?? null) : null,
    // (A8) the engine's video when it is the post's media: its frame check and each platform's limits
    // (A8 re-test) the render in use (a newer, unused render doesn't change what the gate checks)
    video: r.hasVideo ? usedVideo(((await automationRepo.video(s, postId))?.info ?? null) as VideoUse | null, media.map((m) => m.id)) : null,
  } as Pick<ContentItem, "platforms" | "captions" | "versions" | "media" | "step" | "giveaway" | "image" | "video" | "format">;
  const workspace = {
    region: { currency: w?.currency ?? "USD", locale: w?.locale ?? "en-US" },
    // (BT1) a software business's posts have their own rules, read from what it sells and its own words
    brand: { banned: kit?.banned ?? [], tone: kit?.tone ?? "", hashtags: kit?.hashtags ?? [], ...(isSoftware(w?.category) ? { ctas: kit?.ctas ?? [] } : {}) },
    category: w?.category ?? "",
    name: w?.name ?? "",
    about: w?.about ?? "",
  } as unknown as Pick<Workspace, "region" | "brand" | "category" | "name" | "about">;
  // (I1) the image engine off (the default): the owner's photos as uploaded, checked per platform; none asks for one
  return gateFor(item, { manifest: (p) => registry.manifest(p), product: product ? asProduct(product) : null, workspace, campaign: campaign ? { name: campaign.name, goal: campaign.goal } : null, ownImages: !imageEngineOn() });
}

/** The hard rules' failures (they refuse a person's submit), as one sentence, or null. (I1) A missing photo comes
 *  first and is said plainly (it never refuses a submit: the approver adds it or approves a text post). */
export const hardFailures = (rule: RuleGate) => {
  const media = rule.some((g) => g.checks.some((c) => c.status === "fail" && c.fix === "media" && /added$/.test(c.label)));
  const rest = rule.flatMap((g) => g.checks.filter((c) => c.status === "fail" && !(c.fix === "media" && /added$/.test(c.label))).map((c) => `${name(g.platform)}: ${c.label}`));
  return media ? [NEEDS_MEDIA_REASON, ...rest] : rest;
};
/** (I1) The reason a post written ahead goes for approval without its photo. */
export const NEEDS_MEDIA_REASON = "it needs your photo (add it, or approve it as a text post)";

/** Stores one gate run (checks of the worst platform plus the review's) and the post's score. */
export async function storeGate(s: ScopedTx, postId: string, now: Date, rule: RuleGate, review: PostReview | null, o: { blocking?: boolean } = {}): Promise<{ score: number; checks: QualityCheck[] }> {
  const { score, checks } = gateRunChecks(rule, review);
  await postsRepo.addQuality(s, { postId, ranAt: now, score, checks, blocking: !!o.blocking, needsPerson: !!review?.needsPerson, review });
  await postsRepo.setScore(s, postId, score);
  return { score, checks };
}

/* ---------- Autopilot ---------- */

export type Rules = Pick<AutomationRules, "formats" | "minScore" | "alwaysAsk" | "maxPerDay">;

export function rulesOf(row: automationRepo.RulesRow | null): Rules {
  if (!row) return RECOMMENDED_RULES;
  return { formats: { ...RECOMMENDED_RULES.formats, ...(row.formats as AutomationRules["formats"]) }, minScore: row.minScore, alwaysAsk: row.alwaysAsk, maxPerDay: row.maxPerDay };
}

export type AutopilotPostIn = {
  id: string;
  platforms: PlatformId[];
  scheduledAt: Date | null;
  format: ContentItem["format"];
  score: number | null;
  title: string;
  captions: Record<string, string>;
  step: ContentItem["step"];
  review: PostReview | null;
  ai: { fallback: unknown } | null;
  /** (R3) The trend check's extra post: never approved by Autopilot. */
  trend?: boolean;
};

/** Every platform of the post is on Autopilot and passes the rules (A3: the real score and the review included), and
 *  none is over its daily cap that day. Returns the first reason it doesn't. */
export async function autopilotCheck(s: ScopedTx, p: AutopilotPostIn, o: { tz: string; modes: Record<string, string>; rules: Rules }): Promise<{ auto: boolean; reason: string }> {
  if (!p.platforms.length) return { auto: false, reason: "It isn't on any platform" };
  // (V1) a Reel or video post goes out by itself only with the owner's own video on it (else it waits for the upload)
  const hasOwnVideo = isVideoFormat(p.format) ? ((await postsRepo.media(s, [p.id])).get(p.id) ?? []).some((m) => m.kind === "video" && m.status === "ready") : undefined;
  for (const id of p.platforms) {
    const d = autopilotDecision({ ...p, ...(hasOwnVideo !== undefined ? { hasOwnVideo } : {}) }, { id, name: name(id) }, o.modes[id] as PublishMode | undefined, o.rules);
    if (!d.auto) return d;
  }
  if (!p.scheduledAt) return { auto: false, reason: "It has no time yet" };
  const day = instantToWallTime(p.scheduledAt, o.tz).slice(0, 10);
  const from = wallTimeToInstant(`${day}T00:00`, o.tz);
  const to = wallTimeToInstant(`${day}T23:59`, o.tz);
  const sameDay = (await postsRepo.list(s, { from, to, statuses: ["approved", "scheduled", "publishing", "published"] })).filter((x) => x.id !== p.id);
  const full = p.platforms.find((pl) => sameDay.filter((x) => x.versions.some((v) => v.platform === pl)).length >= o.rules.maxPerDay);
  return full ? { auto: false, reason: `${name(full)} already has ${o.rules.maxPerDay} posts that day` } : { auto: true, reason: "Passes your rules" };
}

/** The Autopilot view of a stored post. */
export async function autopilotInput(s: ScopedTx, postId: string, review: PostReview | null, score: number | null): Promise<{ post: AutopilotPostIn; tz: string; modes: Record<string, string>; rules: Rules } | null> {
  const r = await postsRepo.get(s, postId);
  if (!r) return null;
  const w = await workspacesRepo.getCurrent(s);
  const enabled = new Set(registry.enabled().map((m) => m.id));
  return {
    post: {
      id: r.id,
      platforms: r.versions.map((v) => v.platform as PlatformId).filter((p) => enabled.has(p)),
      scheduledAt: r.scheduledAt,
      format: r.format as ContentItem["format"],
      score,
      title: r.title,
      captions: { ...((r.versions[0]?.captions ?? {}) as Record<string, string>) },
      step: r.step as ContentItem["step"],
      review,
      ai: (r.ai as PostAi | null) ?? null,
      ...((r.plan as { trend?: unknown } | null)?.trend ? { trend: true } : {}),
    },
    tz: w?.timezone ?? "UTC",
    modes: await workspacesRepo.modes(s),
    rules: rulesOf(await automationRepo.rules(s)),
  };
}

/* ---------- (V1 fix round 1) a change to a post on the schedule ---------- */

/** What the post publishes now (platforms, format, media, words), read inside the workspace, exactly as the editor
 *  sees it (fix round 2): a platform version nobody edited yet (no ratio) reaches the app without its own words
 *  (`toItem`), so the editor shows it with versionFor (the post's captions and the brand's advised hashtags) and sends
 *  that back on save. The same shared `postContentOf` reads both sides, so a save that only moves the time or renames
 *  compares equal. Null: no such post. */
export async function postContent(s: ScopedTx, postId: string): Promise<PostContent | null> {
  const r = await postsRepo.get(s, postId);
  if (!r) return null;
  const media = (await postsRepo.media(s, [postId])).get(postId) ?? [];
  const kit = await workspacesRepo.brandKit(s);
  const edited = r.versions.filter((v) => v.ratio);
  const view = {
    platforms: r.versions.map((v) => v.platform as PlatformId).filter((id) => registry.has(id)),
    format: r.format as ContentItem["format"],
    captions: { ...((r.versions[0]?.captions ?? {}) as Record<string, string>) } as ContentItem["captions"],
    versions: edited.length ? Object.fromEntries(edited.map((v) => [v.platform, { captions: v.captions as Record<string, string>, hashtags: v.hashtags, ratio: v.ratio }])) : undefined,
    media: media.map((m) => ({ id: m.id, src: null, name: m.name, ...(m.kind === "video" ? { kind: "video" as const } : {}) })),
  } as Pick<ContentItem, "platforms" | "format" | "captions" | "versions" | "media" | "video">;
  return postContentOf(view, (id) => registry.manifest(id), kit?.hashtags ?? []);
}

/** After a saved change (the studio, an AI caption option, the text engine): when the post was approved or scheduled
 *  and the change needs a person under the workspace's rules (shared `scheduledChangeNeedsApproval`), the post leaves
 *  the schedule (state machine `offSchedule`: back to draft) until it is sent and approved. Returns why, or null. */
export async function recheckSchedule(s: ScopedTx, postId: string, before: PostContent, status: string): Promise<Decision | null> {
  if (!nextStatus(status as PostStatus, "offSchedule")) return null;
  const after = await postContent(s, postId);
  if (!after) return null;
  const review = ((await postsRepo.latestQuality(s, [postId])).get(postId)?.review ?? null) as PostReview | null;
  const r = await postsRepo.get(s, postId);
  const input = await autopilotInput(s, postId, review, r?.score ?? null);
  if (!r || !input) return null;
  const media = (await postsRepo.media(s, [postId])).get(postId) ?? [];
  const d = scheduledChangeNeedsApproval(
    status as PostStatus,
    before,
    { ...input.post, ...after, captions: allWords(after), hasOwnVideo: media.some((m) => m.kind === "video" && m.status === "ready") },
    { platforms: after.platforms.map((id) => ({ id, name: name(id) })), modes: input.modes as Partial<Record<PlatformId, PublishMode>>, rules: input.rules },
  );
  if (!d) return null;
  await postsRepo.update(s, postId, { status: nextStatus(status as PostStatus, "offSchedule")! });
  return d;
}

/* ---------- the stored verdict memo ---------- */

/** How long a remembered verdict counts (the brain block is part of its key, so a changed brain asks again). */
export const REVIEW_MEMO_MS = 7 * 24 * 3_600_000;

/** Verdicts remembered in the workspace's `ai_cache` (A3 fix): the same caption with the same facts gets the same
 *  verdict in "Check with AI", on submit and after a regeneration. */
export function dbReviewMemo(db: Db, workspaceId: string, now: () => Date): ReviewMemo {
  return {
    get: (keys) =>
      withWorkspace(db, workspaceId, async (s) => {
        const out = new Map<string, ReviewMemoEntry>();
        for (const k of keys) {
          const hit = await aiRepo.cacheGet<ReviewMemoEntry>(s, k, now());
          if (hit) out.set(k, hit);
        }
        return out;
      }),
    put: (entries) =>
      withWorkspace(db, workspaceId, async (s) => {
        const at = now();
        for (const [k, v] of entries) await aiRepo.cachePut(s, k, v, new Date(at.getTime() + REVIEW_MEMO_MS), at);
      }),
  };
}
