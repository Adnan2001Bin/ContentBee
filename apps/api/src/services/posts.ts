/* Posts (api.md §2.4–§2.6): the calendar, the studio and approvals. Every status change goes through the shared state
   machine (shared/rules/posts.ts); the quality gate on submit and the Autopilot decision are the same pure functions
   the editor and the automation page use. Times leave and arrive as workspace wall times. */
import { accountsRepo, billingRepo, automationRepo, campaignsRepo, learningRepo, mediaRepo, postsRepo, productsRepo, withWorkspace, workspacesRepo, type ScopedTx } from "@contentbee/db";
import { editSignal, editTeaches, parseRejectReason, type RejectDetail } from "@contentbee/shared/rules/learning";
import { registry } from "@contentbee/shared/platforms/registry";
import type { Format, PlatformId } from "@contentbee/shared/platforms/types";
import { instantToWallTime, wallTimeToInstant } from "@contentbee/shared/rules/format";
import { captionPrice } from "@contentbee/shared/rules/business-kind";
import {
  planGrid, LOCKED_STATUSES, nextStatus, refusal, studioStart, submitProblem, type IdeaSpec, type PostEvent, type StudioStart,
} from "@contentbee/shared/rules/posts";
import { defaultRatio, rewrite as rewriteText, type RewriteKind } from "@contentbee/shared/rules/studio";
import { editWords, type AiFallback, type PostAi } from "@contentbee/shared/rules/captions";
import type { CapScope } from "@contentbee/shared/rules/ai";
import { findPrices } from "@contentbee/shared/rules/quality";
import type { LanguageCode } from "@contentbee/shared/markets/types";
import { attachOwnPhotos, autopilotCheck, autopilotInput, dbReviewMemo, learningDue, postContent, recheckSchedule, finishedJob, ImageError, insertIdeas, loadGate, makePostImage, PostTextError, reviewLoaded, ruleGate, startJob, startLearning, storeGate, writePostSimple, type GateLoad, type JobView } from "@contentbee/ai";
import { gateRunChecks, reviewFresh, type PostReview } from "@contentbee/shared/rules/review";
import type { PostPlan } from "@contentbee/shared/rules/strategy";
import type { PostImage } from "@contentbee/shared/rules/images";
import { candidateVideo, usedVideo, type VideoOutput, type VideoUse } from "@contentbee/shared/rules/video";
import { formatForMedia } from "@contentbee/shared/rules/own-video";
import { imageEngineOn } from "@contentbee/config";
import { needText, postMediaNeed, textPostNote, textPostNeedsEdit, textPostPlan, textPostText } from "@contentbee/shared/rules/own-photo";
import { aiOn, textEditResult } from "./ai";
import type { ContentItem, Giveaway, PostStatus, PostVersion, Product, QualityCheck, WallTime, Workspace } from "@contentbee/shared/types";
import { POST_STATUSES } from "@contentbee/shared/types";
import { HttpError } from "../errors";
import { limitError, takePosts, usageNotice } from "./billing";
import type { WorkspaceCtx } from "../plugins/contract";
import { audit, type AuditVia, type ServiceDeps } from "./common";
import { fileUrl, toImageRef } from "./media";
import { toProduct } from "./products";
import { view } from "./workspace";
import { isOutOfStock } from "@contentbee/shared/rules/brand-kit";
import { GIVEAWAY_MISSING, giveawayProblem, needsGiveawayDetails } from "@contentbee/shared/rules/facts";

const GONE = "That post no longer exists.";
const STALE = "Someone else changed this post in the meantime. Reload to see their version.";

type PostRow = postsRepo.PostWithVersions;

/* ---------- context: the workspace, its clock and planning grid ---------- */

export type Here = { s: ScopedTx; ws: Workspace; tz: string; now: Date; nowWall: WallTime };

export async function here(s: ScopedTx, deps: ServiceDeps): Promise<Here> {
  const now = deps.clock.now();
  const ws = await view(s, now);
  const tz = ws.region.timezone;
  return { s, ws, tz, now, nowWall: instantToWallTime(now, tz) };
}

export const toInstant = (h: Pick<Here, "tz">, wall: WallTime) => wallTimeToInstant(wall, h.tz);
export const toWall = (h: Pick<Here, "tz">, d: Date) => instantToWallTime(d, h.tz);
/** Every platform a post may name (its own choices are checked against these). What a new post or a plan starts with is
 *  the workspace's own list: `accountsRepo.workPlatforms`. */
export const enabledIds = () => registry.enabled().map((m) => m.id);

/** The planning grid: the mean of the workspace's best-time grids; (A5 re-test) a platform without its own data yet
 *  uses the starting guess for the business's category and region (markets/best-times.ts). */
export async function planningGrid(s: ScopedTx): Promise<number[][] | undefined> {
  const w = await workspacesRepo.getCurrent(s);
  return planGrid(await automationRepo.bestTimes(s), await accountsRepo.workPlatforms(s), w?.category ?? "", w?.regionCountry ?? "");
}

/** Every live post's wall time (what the planner needs to find free hours). */
export async function slots(h: Here): Promise<{ scheduledAt: WallTime }[]> {
  return (await postsRepo.list(h.s)).filter((p) => p.scheduledAt).map((p) => ({ scheduledAt: toWall(h, p.scheduledAt!) }));
}

/* ---------- rows → the page's ContentItem ---------- */

async function views(h: Here, rows: PostRow[]): Promise<ContentItem[]> {
  const ids = rows.map((r) => r.id);
  const [media, quality, metrics, videos] = await Promise.all([postsRepo.media(h.s, ids), postsRepo.latestQuality(h.s, ids), postsRepo.latestMetrics(h.s, ids), automationRepo.videos(h.s, rows.filter((r) => r.hasVideo).map((r) => r.id))]);
  return rows.map((r) => toItem(h, r, media.get(r.id) ?? [], quality.get(r.id), metrics.get(r.id), videoOf(r.workspaceId, videos.get(r.id), media.get(r.id) ?? [])));
}
export const one = async (h: Here, r: PostRow) => (await views(h, [r]))[0];

/** Versions saved in the studio have a ratio; the rest are built from the captions by the editor (versionFor). */
/** (A8) The engine's video when it is the post's media (after "Use video"), with its file addresses. (A8 re-test) The
 *  render in use is stored on the project (`info.used`), so a newer render ("New video") never hides it; that newer
 *  one comes as `newVideo` until a person uses it or keeps the current one. */
function videoOf(ws: string, row: automationRepo.VideoRow | undefined, media: mediaRepo.MediaRow[]): { video: VideoOutput | null; newVideo: VideoOutput | null } {
  if (!row) return { video: null, newVideo: null };
  const info = (row.info ?? {}) as VideoUse;
  const ids = media.map((m) => m.id);
  const files = (o: VideoOutput | null): VideoOutput | null => (o ? { ...o, src: fileUrl(ws, o.mediaId), coverSrc: fileUrl(ws, o.mediaId, true) } : null);
  return { video: files(usedVideo(info, ids)), newVideo: files(candidateVideo(info, ids, row)) };
}

function toItem(h: Here, r: PostRow, media: mediaRepo.MediaRow[], q: postsRepo.QualityRunRow | undefined, m: postsRepo.MetricsRow | undefined, v: { video: VideoOutput | null; newVideo: VideoOutput | null } = { video: null, newVideo: null }): ContentItem {
  const { video, newVideo } = v;
  const platforms = r.versions.map((v) => v.platform as PlatformId);
  const edited = r.versions.filter((v) => v.ratio);
  const issues = q?.blocking ? (q.checks as (QualityCheck & { issue?: string })[]).filter((c) => c.status === "fail").map((c) => c.issue ?? c.label) : [];
  return {
    id: r.id,
    title: r.title,
    productId: r.productId,
    platforms,
    format: r.format as Format,
    status: r.status as PostStatus,
    scheduledAt: r.scheduledAt ? toWall(h, r.scheduledAt) : h.nowWall,
    score: r.score,
    pillar: r.pillar,
    campaignId: r.campaignId,
    step: r.step as ContentItem["step"],
    changesRequested: r.changesRequested,
    captions: { ...((r.versions[0]?.captions ?? {}) as Record<string, string>) },
    ...(r.variantB ? { variantB: r.variantB as Record<string, string> } : {}),
    ...(issues.length ? { issues } : {}),
    ...(r.failReason ? { failReason: r.failReason } : {}),
    ...(r.note ? { note: r.note } : {}),
    ...(r.hasVideo ? { hasVideo: true } : {}),
    ...(edited.length ? { versions: Object.fromEntries(edited.map((v) => [v.platform, { captions: v.captions as Record<string, string>, hashtags: v.hashtags, ratio: v.ratio }])) } : {}),
    ...(r.imageSeed !== null ? { imageSeed: r.imageSeed } : {}),
    ...(media.length ? { media: media.map(toImageRef) } : {}),
    metrics: m ? { reach: m.reach, likes: m.likes, comments: m.comments, saves: m.saves, shares: m.shares, engagementRate: m.engagementRate } : null,
    version: r.version,
    ...(r.ai ? { ai: r.ai as PostAi } : {}),
    ...(q?.review ? { review: q.review as PostReview } : {}),
    ...(r.giveaway ? { giveaway: r.giveaway as Giveaway } : {}),
    ...(r.plan ? { plan: r.plan as PostPlan } : {}),
    // (I1) the engine's image only while the image engine is on (kept in the row, so turning it back on restores it)
    ...(r.image && imageEngineOn() ? { image: withSrc(r.workspaceId, r.image as PostImage) } : {}),
    ...(video ? { video } : {}),
    ...(video && newVideo ? { newVideo } : {}),
    // (I1) what the post still needs from the owner (a photo, more photos, their video)
    mediaNeed: postMediaNeed({ status: r.status, format: r.format as Format, platforms, media: media.map((x) => ({ kind: x.kind === "video" ? "video" : "image" })), video }, imageEngineOn(), (p) => registry.manifest(p)),
  };
}

/** (A7) The engine's renders with their file addresses (signed on request, like every photo). */
// (A7.5 browser test) the page needs only the design's presentation and background (the label, the gate's line, the
// badge and "Re-render" are written from them); the full design stays on the server
const slimDesign = (d: PostImage["design"]) => (d ? ({ presentation: d.presentation ?? null, background: d.background } as unknown as PostImage["design"]) : undefined);
const withSrc = (ws: string, img: PostImage): PostImage => {
  const { design, ...rest } = img;
  return { ...rest, ...(design ? { design: slimDesign(design) } : {}), renders: img.renders.map((x) => ({ ...x, src: fileUrl(ws, x.mediaId), thumb: fileUrl(ws, x.mediaId, true) })) };
};

export async function found(s: ScopedTx, id: string): Promise<PostRow> {
  const r = await postsRepo.get(s, id);
  if (!r) throw new HttpError("not_found", GONE);
  return r;
}

/** The status after an event, or the page's sentence as `conflict`. */
function move(r: Pick<PostRow, "status">, event: PostEvent): PostStatus {
  const to = nextStatus(r.status as PostStatus, event);
  if (!to) throw new HttpError("conflict", refusal(r.status as PostStatus, event));
  return to;
}

/** New idea posts (planner, research, campaigns): one version row per platform with empty captions. */
export async function createIdeas(h: Here, specs: IdeaSpec[], createdBy: string | null): Promise<PostRow[]> {
  // (A5) One way to make planned posts: the AI layer's, which the strategy agent's jobs use too.
  // (B11a) Only as many as the plan has left are made; none left: the plan-limit refusal (the three choices)
  const rows = await insertIdeas(h.s, { tz: h.tz, captionLanguages: h.ws.languages.captions, now: h.now }, specs, createdBy);
  if (specs.length && !rows.length) {
    const a = await billingRepo.allowance(h.s);
    if (a.enforce) throw await limitError(h.s, a);
  }
  return rows;
}

/* ---------- reads ---------- */

export type PostQuery = { status?: string; platform?: PlatformId; campaignId?: string; from?: WallTime; to?: WallTime };

export function list(deps: ServiceDeps, ctx: WorkspaceCtx, q: PostQuery): Promise<ContentItem[]> {
  const statuses = q.status ? q.status.split(",").map((x) => x.trim()).filter(Boolean) : [];
  if (statuses.some((x) => !(POST_STATUSES as readonly string[]).includes(x))) throw new HttpError("invalid", "That status isn't known.", { status: "unknown" });
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    const rows = await postsRepo.list(s, {
      statuses,
      platform: q.platform,
      campaignId: q.campaignId,
      from: q.from ? toInstant(h, q.from.length === 10 ? `${q.from}T00:00` : q.from) : undefined,
      to: q.to ? toInstant(h, q.to.length === 10 ? `${q.to}T00:00` : q.to) : undefined,
    });
    return views(h, rows);
  });
}

export function get(deps: ServiceDeps, ctx: WorkspaceCtx, id: string): Promise<ContentItem> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => one(await here(s, deps), await found(s, id)));
}

export function counts(deps: ServiceDeps, ctx: WorkspaceCtx) {
  return withWorkspace(deps.db, ctx.workspaceId, (s) => postsRepo.counts(s));
}

async function productOf(s: ScopedTx, id: string | null): Promise<Product | null> {
  if (!id) return null;
  const p = await productsRepo.get(s, id);
  return p ? toProduct(p) : null;
}

/** The latest stored run; a post never checked gets the live gate of its first platform (nothing stored). (I1 fix
 *  round 1) With the image engine off the run's rule rows are made again on the post as it is now (an older run may
 *  hold the engine's rows: a template card, an image ratio), and its stored review rows follow. */
export function qualityChecks(deps: ServiceDeps, ctx: WorkspaceCtx, id: string): Promise<QualityCheck[]> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    await found(s, id);
    const run = (await postsRepo.latestQuality(s, [id])).get(id);
    if (run && !imageEngineOn()) return gateRunChecks(await ruleGate(s, id), (run.review as PostReview | null) ?? null).checks;
    if (run) return (run.checks as QualityCheck[]).map(({ label, status, note }) => ({ label, status, ...(note ? { note } : {}) }));
    const [first] = await ruleGate(s, id);
    if (!first) return [];
    return first.checks.map(({ label, status, note }) => ({ label, status, ...(note ? { note } : {}) }));
  });
}

/* ---------- calendar ---------- */

export function reschedule(deps: ServiceDeps, ctx: WorkspaceCtx, id: string, at: WallTime, via: AuditVia = "web"): Promise<ContentItem> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    const r = await found(s, id);
    move(r, "reschedule");
    if (at < h.nowWall) throw new HttpError("invalid", "Pick a time in the future.", { at: "past" });
    await postsRepo.update(s, id, { scheduledAt: toInstant(h, at) });
    await audit(s, ctx, "post.rescheduled", `Moved “${r.title}” to ${at.replace("T", " ")}`, { type: "post", id }, via);
    return one(h, await found(s, id));
  });
}

export function remove(deps: ServiceDeps, ctx: WorkspaceCtx, id: string): Promise<{ post: ContentItem; index: number }> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    const r = await found(s, id);
    move(r, "remove");
    const post = await one(h, r);
    const index = (await postsRepo.list(s)).findIndex((x) => x.id === id);
    await postsRepo.softDelete(s, id, h.now);
    await audit(s, ctx, "post.removed", `Deleted “${r.title}”`, { type: "post", id });
    return { post, index: Math.max(0, index) };
  });
}

/** Undo of a delete. A second click is harmless. */
export function restore(deps: ServiceDeps, ctx: WorkspaceCtx, id: string): Promise<ContentItem> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    const live = await postsRepo.get(s, id);
    if (live) return one(h, live);
    const row = await postsRepo.restore(s, id);
    if (!row) throw new HttpError("not_found", GONE);
    await audit(s, ctx, "post.restored", `Restored “${row.title}”`, { type: "post", id });
    return one(h, await found(s, id));
  });
}

/* ---------- studio ---------- */

export type Draft = { title: string; platforms: PlatformId[]; versions: Partial<Record<PlatformId, PostVersion>>; scheduledAt: WallTime; media?: string[]; giveaway?: Giveaway | null; format?: "reel" | "video" };

/** A new post from the studio's start screen. With an Idempotency-Key a repeated request returns the first post. */
export async function create(deps: ServiceDeps, ctx: WorkspaceCtx, input: StudioStart, key?: string, via: AuditVia = "web"): Promise<ContentItem> {
  const out = await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    if (key) {
      const first = await postsRepo.byIdempotencyKey(s, key);
      if (first) return one(h, first);
    }
    // (B11a) a new post counts against the plan's posts
    await takePosts(s, 1);
    const product = input.productId ? await productOf(s, input.productId) : null;
    const start = studioStart(input, { product: product ?? undefined, workspace: h.ws, now: h.nowWall, posts: await slots(h), grid: await planningGrid(s) });
    if ("problem" in start) throw new HttpError("invalid", start.problem);
    const platforms = await accountsRepo.workPlatforms(s);
    const row = await postsRepo.create(
      s,
      { title: start.title, productId: start.productId, format: "image", status: "draft", scheduledAt: toInstant(h, start.at), pillar: start.pillar, createdBy: ctx.member.id, idempotencyKey: key ?? null },
      platforms.map((platform) => ({ platform, captions: start.captions, hashtags: [], ratio: "" })),
    );
    // (I1 fix round 1) "Start from a product" with the engine off: the product's own photo, as planning attaches it
    await billingRepo.countPost(s, row.id, h.now);
    const attached = await attachOwnPhotos(s, { id: row.id, productId: start.productId, format: "image", platforms });
    await audit(s, ctx, "post.created", via === "telegram" ? `Added “${row.title}” from Telegram` : `Started “${row.title}” in the studio`, { type: "post", id: row.id }, via);
    return one(h, attached.length ? await found(s, row.id) : row);
  });
  await usageNotice(deps, ctx.workspaceId);
  return out;
}

/** Writes the studio draft onto the post (the same checks as the mock), counting its version up. */
async function applyDraft(h: Here, r: PostRow, d: Draft, event: PostEvent, expected?: number): Promise<PostRow> {
  const status = move(r, event === "submit" ? "save" : event);
  if (expected !== undefined && expected !== r.version) throw new HttpError("conflict", STALE);
  if (!d.title.trim()) throw new HttpError("invalid", "Give the post a name.", { title: "required" });
  if (!d.platforms.length) throw new HttpError("invalid", "Pick at least one platform.", { platforms: "required" });
  const enabled = enabledIds();
  if (d.platforms.some((p) => !enabled.includes(p))) throw new HttpError("invalid", "One of these platforms isn't available yet.", { platforms: "unknown" });
  const current = r.scheduledAt ? toWall(h, r.scheduledAt) : null;
  if (d.scheduledAt !== current && d.scheduledAt < h.nowWall) throw new HttpError("invalid", "That time has already passed. Pick a later time.", { scheduledAt: "past" });
  if (d.media) {
    const rows = await mediaRepo.getMany(h.s, d.media);
    if (rows.length !== new Set(d.media).size || rows.some((m) => m.status !== "ready" || m.parentId || m.deletedAt)) {
      throw new HttpError("invalid", "A photo isn't ready yet or was removed. Upload it again.", { media: "not_ready" });
    }
  }
  // (A3 fix) The giveaway the owner set: complete or not at all (an unchanged one may have ended since).
  let giveaway: Giveaway | null | undefined;
  if (d.giveaway !== undefined) {
    const g = d.giveaway && (d.giveaway.prize.trim() || d.giveaway.howToEnter.trim() || d.giveaway.endsOn) ? { prize: d.giveaway.prize.trim(), howToEnter: d.giveaway.howToEnter.trim(), endsOn: d.giveaway.endsOn } : null;
    const changed = JSON.stringify(g) !== JSON.stringify(r.giveaway ?? null);
    const problem = g ? giveawayProblem(g, changed ? h.nowWall.slice(0, 10) : undefined) : null;
    if (problem) throw new HttpError("invalid", `Giveaway: ${problem}`, { giveaway: "incomplete" });
    giveaway = g;
  }
  const base = (r.versions[0]?.captions ?? {}) as Record<string, string>;
  const before = await postContent(h.s, r.id);
  await editSignals(h, r, d);
  const row = await postsRepo.update(h.s, r.id, { title: d.title.trim(), scheduledAt: toInstant(h, d.scheduledAt), status, ...(giveaway !== undefined ? { giveaway } : {}) }, r.version);
  if (!row) throw new HttpError("conflict", STALE);
  await postsRepo.setVersions(
    h.s,
    r.id,
    d.platforms.map((platform) => {
      const v = d.versions[platform];
      return v ? { platform, captions: v.captions, hashtags: v.hashtags, ratio: v.ratio } : { platform, captions: base, hashtags: [], ratio: "" };
    }),
  );
  if (d.media) await postsRepo.setMedia(h.s, r.id, d.media);
  // (V1) the owner's video makes it a video post (a format its platforms take); photos make a video idea a photo post
  if (d.media || d.format) {
    const kinds = ((await postsRepo.media(h.s, [r.id])).get(r.id) ?? []).map((m) => ({ kind: m.kind === "video" ? ("video" as const) : ("image" as const) }));
    const format = formatForMedia(r.format as Format, kinds, d.platforms.map((id) => registry.manifest(id)), d.format);
    if (format !== r.format) await postsRepo.update(h.s, r.id, { format });
  }
  await offScheduleIfNeeded(h, { id: r.id, title: d.title.trim() }, before, status);
  return found(h.s, r.id);
}

/** (A9) A person's edit of the AI's caption teaches the learning loop: each caption that was one of the AI's options and
 *  now reads materially different is kept as a signal (before and after, cut short). */
async function editSignals(h: Here, r: PostRow, d: Draft): Promise<void> {
  const ai = r.ai as PostAi | null;
  if (!ai?.versions) return;
  for (const v of r.versions) {
    const next = d.versions[v.platform as PlatformId];
    if (!next) continue;
    for (const [lang, now] of Object.entries(next.captions ?? {})) {
      const was = ((v.captions ?? {}) as Record<string, string>)[lang] ?? "";
      const options = ai.versions[v.platform as PlatformId]?.captions[lang]?.options ?? [];
      if (!options.some((o) => o.text.trim() === was.trim()) || !editTeaches(was, now)) continue;
      await learningRepo.addSignal(h.s, { kind: "edit", postId: r.id, memberId: null, detail: editSignal({ title: d.title.trim() || r.title, platform: v.platform, lang, before: was, after: now }), at: h.now });
    }
  }
}

/** (A9) After a rejection or an edit: the learning loop runs once enough new signals wait (joins a run already going).
 *  Never fails the request that triggered it. */
export async function learnIfDue(deps: ServiceDeps, ctx: WorkspaceCtx): Promise<void> {
  try {
    if (await learningDue(deps.db, ctx.workspaceId)) await startLearning({ db: deps.db, clock: deps.clock, rt: aiOn(deps) ? deps.ai! : null }, { workspaceId: ctx.workspaceId, memberId: ctx.member?.id ?? null });
  } catch {
    /* learning waits for the next signal or the hourly sweep */
  }
}

/** (V1 fix round 1) A saved change to an approved or scheduled post that the rules send to a person takes it off the
 *  schedule (back to draft) until it is sent and approved: what was approved is what goes out (shared rule). */
async function offScheduleIfNeeded(h: Here, r: Pick<PostRow, "id" | "title">, before: Awaited<ReturnType<typeof postContent>>, status: PostStatus): Promise<void> {
  if (!before) return;
  const d = await recheckSchedule(h.s, r.id, before, status);
  if (d) await audit(h.s, {}, "post.off_schedule", `Took “${r.title}” off the schedule: the change needs an approval (${d.reason.replace(/\.$/, "")})`, { type: "post", id: r.id });
}

export async function save(deps: ServiceDeps, ctx: WorkspaceCtx, id: string, d: Draft, expected?: number): Promise<ContentItem> {
  const item = await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    return one(h, await applyDraft(h, await found(s, id), d, "save", expected));
  });
  await learnIfDue(deps, ctx);
  return item;
}

/** Saves (kept even when the gate refuses, like the editor expects), then runs the shared quality gate: a failed check
 *  refuses with the checks; otherwise review, or straight onto the schedule when Autopilot passes it on every platform. */
export async function submit(deps: ServiceDeps, ctx: WorkspaceCtx, id: string, d: Draft, expected?: number): Promise<ContentItem> {
  const item = await submitPost(deps, ctx, id, d, expected);
  await learnIfDue(deps, ctx);
  // After the commit: people who approve hear about it on Telegram (B9). A failed send never fails the submit.
  if (item.status === "review" && deps.bot) await deps.bot.notify(ctx.workspaceId, { kind: "approval_waiting", postId: id }).catch(() => {});
  return item;
}

async function submitPost(deps: ServiceDeps, ctx: WorkspaceCtx, id: string, d: Draft, expected?: number): Promise<ContentItem> {
  await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    const r = await found(s, id);
    move(r, "submit");
    await applyDraft(h, r, d, "submit", expected);
  });
  // 1. The hard rules and the fact rules (code): a failure refuses, the draft stays saved.
  const g = await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    const r = await found(s, id);
    const item = await one(h, r);
    const problem = submitProblem(await ruleGate(s, id), item.captions, (p) => registry.manifest(p).name);
    // The draft is saved even so; `version` lets the tab keep editing it without a stale If-Match.
    if (problem) throw new HttpError("invalid", problem, { version: String(r.version) });
    return loadGate(s, id);
  });
  // 2. The AI reviewer (outside any transaction; a quick call). Code's checks only when the AI can't.
  const review = await gateReview(deps, ctx, g);
  // 3. One score with reasons, stored; Autopilot decides on it.
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    const r = await found(s, id);
    const { score } = await storeGate(s, id, h.now, await ruleGate(s, id), review);
    const input = await autopilotInput(s, id, review, score);
    // (I1) a post that needs the owner's photo or video always waits for a person
    const auto = input && !(await needOf(h, r)) ? (await autopilotCheck(s, input.post, input)).auto : false;
    const status = move(r, auto ? "autoApprove" : "submit");
    await postsRepo.update(s, id, { status, score, changesRequested: false });
    await audit(s, ctx, "post.submitted", `Sent “${r.title}” for approval`, { type: "post", id });
    if (auto) {
      await postsRepo.addApproval(s, { postId: id, memberId: null, action: "auto_approve", via: "autopilot", at: h.now });
      await audit(s, {}, "post.auto_approved", `Autopilot approved “${r.title}”`, { type: "post", id }, "autopilot");
    }
    return one(h, await found(s, id));
  });
}

/** (A3) The review for the gate: the stored one when it is the AI's and the captions haven't changed since; otherwise the
 *  AI reviewer now (20 s), or code's checks only when the AI is off, over budget or down. */
async function gateReview(deps: ServiceDeps, ctx: WorkspaceCtx, g: GateLoad): Promise<PostReview> {
  if (g.latest?.by === "ai" && reviewFresh(g.latest, g.captions)) return g.latest;
  return reviewLoaded(aiOn(deps) ? deps.ai : null, { workspaceId: ctx.workspaceId, memberId: ctx.member.id, requestId: String(ctx.req.id) }, g, {
    now: deps.clock.now(),
    tries: g.latest?.tries ?? 0,
    signal: AbortSignal.timeout(REVIEW_TIMEOUT_MS),
    // A3 fix: the same caption with the same facts keeps the verdict it got before (writing, an earlier check).
    memo: dbReviewMemo(deps.db, ctx.workspaceId, () => deps.clock.now()),
  });
}
const REVIEW_TIMEOUT_MS = 20_000;

/** (A3) Runs the gate on the saved post (the editor's "Check with AI", and Telegram after a change): stores the run and
 *  the score; the status doesn't change. */
export async function review(deps: ServiceDeps, ctx: WorkspaceCtx, id: string): Promise<ContentItem> {
  const g = await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const r = await found(s, id);
    if (LOCKED_STATUSES.includes(r.status as PostStatus)) throw new HttpError("conflict", refusal(r.status as PostStatus, "save"));
    return loadGate(s, id);
  });
  const rv = await gateReview(deps, ctx, g);
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    await storeGate(s, id, h.now, await ruleGate(s, id), rv);
    return one(h, await found(s, id));
  });
}

export type RewriteInput = { text: string; kind: RewriteKind; productId: string | null; source?: string; lang?: string; platform?: PlatformId };

export type RewriteResult = { text: string; fallback: AiFallback | null; capScope: CapScope | null };

/** The rewrite chips and Translate (A2): the text engine when the AI is on; the rule-based stand-in when it is off, over
 *  budget, down or its answer fails the checks (the text is never left broken). The answer says when the stand-in was
 *  used and why, so the page doesn't call it an AI rewrite. */
export async function rewrite(deps: ServiceDeps, ctx: WorkspaceCtx, input: RewriteInput): Promise<RewriteResult> {
  const prep = await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    const product = input.productId ? await productOf(s, input.productId) : null;
    if (input.productId && !product) throw new HttpError("not_found", "That product no longer exists.");
    const lang = input.lang && h.ws.languages.captions.includes(input.lang as LanguageCode) ? input.lang : h.ws.languages.default;
    const price = product ? captionPrice(product, h.ws.region, h.ws.category, lang) : null;
    const ruled = (t: string) => rewriteText(t, input.kind, { price, region: h.ws.region, source: input.source });
    return { h, lang, price, platforms: input.platform ? [input.platform] : await accountsRepo.workPlatforms(s), standIn: input.kind === "translate" ? ruled(input.text) : editWords(input.text, h.ws.category, ruled) };
  });
  const simple = (fallback: AiFallback | null, capScope: CapScope | null = null): RewriteResult => ({ text: prep.standIn, fallback, capScope });
  if (!aiOn(deps)) return simple("off");
  const { h, lang, price } = prep;
  // Nothing for the AI to do: no price to add (or it is there already), or nothing to translate from.
  if (input.kind === "price" && (!price || findPrices(input.text, h.ws.region).length)) return simple(null);
  if (input.kind === "translate" && (!input.source?.trim() || !input.lang)) return simple(null);
  const edited = await textEditResult(deps, ctx, { kind: input.kind, text: input.text, source: input.source, lang, productId: input.productId, platforms: prep.platforms });
  return edited.text != null ? { text: edited.text, fallback: null, capScope: null } : simple(edited.fallback ?? "failed", edited.capScope);
}

/** (A2) "Write it": the text engine writes the post as a job (202); with the AI off, the simple version is written at
 *  once and the job is already finished. */
export async function generate(deps: ServiceDeps, ctx: WorkspaceCtx, id: string, brief?: string) {
  await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const r = await found(s, id);
    move(r, "save");
    if (!r.versions.length) throw new HttpError("invalid", "Pick at least one platform first.", { platforms: "required" });
    const p = r.productId ? await productsRepo.get(s, r.productId) : null;
    if (p && isOutOfStock(p)) throw new HttpError("invalid", `${p.name} is out of stock, so the AI doesn't write posts that promote it.`, { productId: "out_of_stock" });
    // (A3 fix) A giveaway post without its details could never pass the offer rule: the owner adds them first.
    const camp = r.campaignId ? await campaignsRepo.get(s, r.campaignId) : null;
    if (needsGiveawayDetails({ title: r.title, campaignName: camp?.name, giveaway: r.giveaway as Giveaway | null })) throw new HttpError("invalid", GIVEAWAY_MISSING, { giveaway: "missing" });
  });
  const ref = { workspaceId: ctx.workspaceId, memberId: ctx.member.id };
  if (!aiOn(deps)) {
    try {
      const out = await writePostSimple(deps.db, deps.clock.now(), ref, id);
      return finishedJob({ db: deps.db, clock: deps.clock }, ref, "post.generate", { postId: id }, out);
    } catch (e) {
      if (e instanceof PostTextError) throw new HttpError("conflict", e.message);
      throw e;
    }
  }
  return startJob(deps.ai, ref, "post.generate", { postId: id, ...(brief?.trim() ? { brief: brief.trim() } : {}) }, id);
}

/** (A2) Puts one of the AI's caption options in a platform version's caption (approvals; the editor saves it itself). */
export function useOption(deps: ServiceDeps, ctx: WorkspaceCtx, id: string, input: { platform: PlatformId; lang: string; index: number }): Promise<ContentItem> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    await postsRepo.lock(s, id);
    const r = await found(s, id);
    const status = move(r, "save");
    const before = await postContent(s, id);
    const option = (r.ai as PostAi | null)?.versions[input.platform]?.captions[input.lang]?.options[input.index];
    if (!option || !r.versions.some((v) => v.platform === input.platform)) throw new HttpError("invalid", "That caption option isn't there any more. Reload the post.", { index: "unknown" });
    await postsRepo.setVersions(
      s,
      id,
      r.versions.map((v) =>
        v.platform === input.platform
          ? { platform: v.platform, captions: { ...(v.captions as Record<string, string>), [input.lang]: option.text }, hashtags: v.hashtags, ratio: v.ratio || defaultRatio(registry.manifest(input.platform)) }
          : { platform: v.platform, captions: v.captions as Record<string, string>, hashtags: v.hashtags, ratio: v.ratio },
      ),
    );
    await postsRepo.update(s, id, { status });
    await offScheduleIfNeeded(h, r, before, status);
    await audit(s, ctx, "post.option_used", `Picked another AI caption for “${r.title}” (${registry.manifest(input.platform).name})`, { type: "post", id });
    return one(h, await found(s, id));
  });
}

/** The stand-in (AI off): the next of five drawn backgrounds; the product itself is never changed. */
function nextSeed(deps: ServiceDeps, ctx: WorkspaceCtx, id: string): Promise<number> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const r = await found(s, id);
    if (LOCKED_STATUSES.includes(r.status as PostStatus)) throw new HttpError("conflict", refusal(r.status as PostStatus, "save"));
    const seed = ((r.imageSeed ?? 0) + 1) % 5;
    await postsRepo.setImageSeed(s, id, seed);
    return seed;
  });
}

async function imageReady(deps: ServiceDeps, ctx: WorkspaceCtx, id: string) {
  await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const r = await found(s, id);
    if (LOCKED_STATUSES.includes(r.status as PostStatus)) throw new HttpError("conflict", refusal(r.status as PostStatus, "save"));
    if (r.format === "text") throw new HttpError("invalid", "A text post has no image. Change the format to make one.", { format: "text" });
  });
}

const imageHttp = (e: unknown) => (e instanceof ImageError ? new HttpError(e.code === "gone" ? "not_found" : e.code === "locked" ? "conflict" : "invalid", e.message) : e);

/** (A7) "New image" / "Another image": the image engine as a job (202; the page follows it, then reads the post). With
 *  the AI off the stand-in answers at once (the next drawn background) as an already finished job. */
export async function newImage(deps: ServiceDeps, ctx: WorkspaceCtx, id: string, via: "web" | "telegram" = "web"): Promise<JobView> {
  const ref = { workspaceId: ctx.workspaceId, memberId: ctx.member.id };
  if (!aiOn(deps) || !deps.ai.images) {
    const seed = await nextSeed(deps, ctx, id);
    return finishedJob({ db: deps.db, clock: deps.clock }, ref, "image.generate", { postId: id }, { postId: id, seed });
  }
  await imageReady(deps, ctx, id);
  return startJob(deps.ai, ref, "image.generate", { postId: id, via }, id);
}

/** (A7.5 browser test) "Re-render": the same image job with `keep`: the post's saved design again (same look, set,
 *  presentation, background) with the product's current name and price; the same budget, gate and job rules as "New
 *  image", and the image it replaces is kept one level back. Only an image designed by the engine can be re-rendered;
 *  with the AI off the stand-in's drawing stays as it is (a finished job). */
export async function rerenderImage(deps: ServiceDeps, ctx: WorkspaceCtx, id: string, via: "web" | "telegram" = "web"): Promise<JobView> {
  const ref = { workspaceId: ctx.workspaceId, memberId: ctx.member.id };
  if (!aiOn(deps) || !deps.ai.images) {
    const seed = await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
      const r = await found(s, id);
      if (LOCKED_STATUSES.includes(r.status as PostStatus)) throw new HttpError("conflict", refusal(r.status as PostStatus, "save"));
      return r.imageSeed ?? 0;
    });
    return finishedJob({ db: deps.db, clock: deps.clock }, ref, "image.generate", { postId: id, keep: true }, { postId: id, seed });
  }
  await imageReady(deps, ctx, id);
  const designed = await withWorkspace(deps.db, ctx.workspaceId, async (s) => !!((await found(s, id)).image as PostImage | null)?.design);
  if (!designed) throw new HttpError("invalid", "This post has no designed image to re-render yet. Use New image first.");
  return startJob(deps.ai, ref, "image.generate", { postId: id, via, keep: true }, id);
}

/** (A7) The same image engine, run now (Telegram: the update already runs on its own queue). Null when the AI is off
 *  (the stand-in's seed moved instead). */
export async function newImageNow(deps: ServiceDeps, ctx: WorkspaceCtx, id: string, via: "web" | "telegram"): Promise<{ image: PostImage | null; seed: number | null }> {
  if (!aiOn(deps) || !deps.ai.images) return { image: null, seed: await nextSeed(deps, ctx, id) };
  await imageReady(deps, ctx, id);
  const ai = deps.ai;
  try {
    const image = await makePostImage({ meter: ai.meter, images: ai.images!, db: deps.db, clock: deps.clock }, { workspaceId: ctx.workspaceId, memberId: ctx.member.id }, id, { via });
    await ai.events?.emit(ctx.workspaceId, { type: "post.updated", postId: id }).catch(() => {});
    return { image, seed: null };
  } catch (e) {
    throw imageHttp(e);
  }
}

/* ---------- approvals ---------- */

type Via = "web" | "telegram";

/** (I1) What the post still needs from the owner before it can be approved (none with the image engine on, except
 *  the owner's video for a Reel). */
async function needOf(h: Here, r: PostRow) {
  const media = (await postsRepo.media(h.s, [r.id])).get(r.id) ?? [];
  const video = r.hasVideo && media.some((m) => m.kind === "video");
  return postMediaNeed({ status: r.status, format: r.format as Format, platforms: r.versions.map((v) => v.platform as PlatformId), media: media.map((x) => ({ kind: x.kind === "video" ? "video" : "image" })), video: video || null }, imageEngineOn(), (p) => registry.manifest(p));
}

/** (I1) Why a post that needs media can't be approved as it is: what to add, or approve it without (a text post). */
function needRefusal(r: PostRow, need: NonNullable<Awaited<ReturnType<typeof needOf>>>): string {
  const plan = textPostPlan(r.versions.map((v) => v.platform as PlatformId), (p) => registry.manifest(p));
  if (!plan.keep.length) return `${needText(need)} Add it first.`;
  return `${needText(need)} Add it, or use “Approve as text post”: ${textPostNote(plan, (p) => registry.manifest(p).name)}`;
}

async function approveRow(h: Here, ctx: WorkspaceCtx, r: PostRow, via: Via, strict: boolean) {
  const status = move(r, "approve");
  // (I1) a post that needs the owner's photo can't be approved without it (except as a text post). A video post may be
  // approved before its video arrives: it waits for it (V1), and ContentBee asks for it.
  const need = await needOf(h, r);
  if (need && need.kind !== "video") throw new HttpError("invalid", needRefusal(r, need), { media: need.kind });
  const q = (await postsRepo.latestQuality(h.s, [r.id])).get(r.id);
  const issues = q?.blocking && (q.checks as QualityCheck[]).some((c) => c.status === "fail");
  if (issues) throw new HttpError("invalid", "Fix the problems the checks found before approving.");
  if (strict && r.changesRequested) throw new HttpError("invalid", "Fix the problems first, then approve.");
  await postsRepo.update(h.s, r.id, { status, changesRequested: false });
  await postsRepo.addApproval(h.s, { postId: r.id, memberId: ctx.member.id, action: "approve", via, at: h.now });
  await audit(h.s, ctx, "post.approved", `Approved “${r.title}”`, { type: "post", id: r.id }, via);
}

export function approve(deps: ServiceDeps, ctx: WorkspaceCtx, id: string, via: Via): Promise<ContentItem> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    await approveRow(h, ctx, await found(s, id), via, false);
    return one(h, await found(s, id));
  });
}

export async function reject(deps: ServiceDeps, ctx: WorkspaceCtx, id: string, reason: string, via: Via): Promise<ContentItem> {
  const item = await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    const r = await found(s, id);
    const status = move(r, "reject");
    await postsRepo.update(s, id, { status, changesRequested: true, note: reason.trim() || r.note });
    await postsRepo.addApproval(s, { postId: id, memberId: ctx.member.id, action: "reject", reason: reason.trim() || null, via, at: h.now });
    await audit(s, ctx, "post.rejected", `Sent back “${r.title}”${reason.trim() ? `: ${reason.trim()}` : ""}`, { type: "post", id }, via);
    // (A9) the rejection teaches the learning loop: its reasons (the chips and the note), the post's hour, format, pillar
    const why = parseRejectReason(reason);
    const wall = r.scheduledAt ? toWall(h, r.scheduledAt) : null;
    const detail: RejectDetail = { title: r.title, reasons: why.reasons, note: why.note, hour: wall ? Number(wall.slice(11, 13)) : null, format: r.format, pillar: r.pillar, platforms: r.versions.map((v) => v.platform) };
    await learningRepo.addSignal(s, { kind: "reject", postId: id, memberId: ctx.member.id, detail, at: h.now });
    return one(h, await found(s, id));
  });
  await learnIfDue(deps, ctx);
  return item;
}

/** Approves the ones that can be; skips (by title) the rest: issues, changes asked, not waiting, or gone. */
export function approveMany(deps: ServiceDeps, ctx: WorkspaceCtx, ids: string[]): Promise<{ approved: number; skipped: string[] }> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    let approved = 0;
    const skipped: string[] = [];
    for (const id of [...new Set(ids)]) {
      const r = await postsRepo.get(s, id);
      if (!r) continue;
      const q = (await postsRepo.latestQuality(s, [id])).get(id);
      const issues = q?.blocking && (q.checks as QualityCheck[]).some((c) => c.status === "fail");
      if (r.status !== "review" || issues || r.changesRequested || ((await needOf(h, r))?.kind ?? "video") !== "video") {
        skipped.push(r.title);
        continue;
      }
      await approveRow(h, ctx, r, "web", true);
      approved++;
    }
    return { approved, skipped };
  });
}

/** (I1) "Approve as text post": a post that needs a photo is approved without one. It becomes a text post with its
 *  caption re-made for text (the text engine's "text_post" edit with the AI on, Haiku; code's version otherwise or when
 *  that fails; either way no word pointing at a picture survives), only on the platforms whose manifest takes text-only
 *  posts; the others are taken off the post and said so (shown before approving, in the answer and in the audit). */
export async function approveWithoutMedia(deps: ServiceDeps, ctx: WorkspaceCtx, id: string, via: Via): Promise<ContentItem> {
  const prep = await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    const r = await found(s, id);
    move(r, "approve");
    const need = await needOf(h, r);
    if (!need) throw new HttpError("invalid", "This post has its photo or video. Approve it as it is.");
    if (need.kind === "video") throw new HttpError("invalid", `${needText(need)} A video post can't go out as text.`, { media: "video" });
    const plan = textPostPlan(r.versions.map((v) => v.platform as PlatformId), (p) => registry.manifest(p));
    if (!plan.keep.length) throw new HttpError("conflict", textPostNote(plan, (p) => registry.manifest(p).name), { media: need.kind });
    return { r, plan, lang: h.ws.languages.default };
  });
  const { r, plan } = prep;
  // The captions for text, outside any transaction (the AI call waits 20 s at most).
  const kept = r.versions.filter((v) => plan.keep.includes(v.platform as PlatformId));
  const versions: postsRepo.VersionInput[] = [];
  let byAi = false;
  for (const v of kept) {
    const captions: Record<string, string> = {};
    for (const [lang, text] of Object.entries((v.captions ?? {}) as Record<string, string>)) {
      if (!text.trim()) {
        captions[lang] = text;
        continue;
      }
      // (LI1 live test) a caption that points at no picture goes out as approved: no AI call, no new words
      const ai = textPostNeedsEdit(text) ? await textEditResult(deps, ctx, { kind: "text_post", text, lang, productId: r.productId, platforms: [v.platform as PlatformId], hashtags: v.hashtags }) : { text: null };
      // (I1 fix round 1) the AI's caption only when it reads as if it was always a text post (no picture words it
      // brought in, nothing pointing at a picture); else code's version of the original
      const made = textPostText(text, ai.text);
      byAi ||= made.by === "ai";
      captions[lang] = made.text;
    }
    versions.push({ platform: v.platform, captions, hashtags: v.hashtags, ratio: "" });
  }
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    const now = await found(s, id);
    if (now.version !== r.version) throw new HttpError("conflict", STALE);
    const status = move(now, "approve");
    const note = textPostNote(plan, (p) => registry.manifest(p).name);
    await postsRepo.setVersions(s, id, versions);
    await postsRepo.setMedia(s, id, []);
    await postsRepo.update(s, id, { format: "text", status, changesRequested: false });
    await postsRepo.addApproval(s, { postId: id, memberId: ctx.member.id, action: "approve", via, at: h.now });
    await audit(s, ctx, "post.text_only", `Approved “${r.title}” without a photo: ${note}`, { type: "post", id }, via, { kept: plan.keep, skipped: plan.skip, caption: byAi ? "ai" : versions.some((v, i) => JSON.stringify(v.captions) !== JSON.stringify(kept[i]?.captions ?? {})) ? "code" : "kept" });
    await audit(s, ctx, "post.approved", `Approved “${r.title}”`, { type: "post", id }, via);
    return one(h, await found(s, id));
  });
}

/** Undo of an approval: back to review while publishing hasn't started. */
export function unapprove(deps: ServiceDeps, ctx: WorkspaceCtx, id: string): Promise<ContentItem> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    const r = await found(s, id);
    const status = move(r, "unapprove");
    if (await postsRepo.hasActiveJob(s, id)) throw new HttpError("conflict", refusal(r.status as PostStatus, "unapprove"));
    await postsRepo.update(s, id, { status });
    await postsRepo.addApproval(s, { postId: id, memberId: ctx.member.id, action: "unapprove", via: "web", at: h.now });
    await audit(s, ctx, "post.unapproved", `Moved “${r.title}” back to review`, { type: "post", id });
    return one(h, await found(s, id));
  });
}
