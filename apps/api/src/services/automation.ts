/* Autopilot rules (api.md §2.6), the video studio (§2.5) and the clock. The 7-day projection uses the shared
   `projectWeek`. (A8) Videos: with the video engine, "Make video" writes the storyboard (the AI, or the simple
   `planScenes`) and renders on the worker as one job, "Render" renders again, and "Use video" puts the MP4 on the post;
   without it (AI off, the demo) the stand-in answers at once. */
import { accountsRepo, aiRepo, automationRepo, campaignsRepo, mediaRepo, postsRepo, productsRepo, withWorkspace } from "@contentbee/db";
import * as F from "@contentbee/shared/fixtures";
import { fitPlatforms, takesFormat } from "@contentbee/shared/platforms/formats";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { projectWeek, RECOMMENDED_RULES } from "@contentbee/shared/rules/automation";
import { planNextWeekAudit } from "@contentbee/shared/rules/auto-plan";
import { capMessage } from "@contentbee/shared/rules/ai";
import { priceText, productKindOf } from "@contentbee/shared/rules/business-kind";
import { LOCKED_STATUSES, refusal } from "@contentbee/shared/rules/posts";
import { planScenes, planWordScenes, videoRatio } from "@contentbee/shared/rules/studio";
import { usedVideo, VIDEO_TEMPLATES, type VideoOutput, type VideoUse } from "@contentbee/shared/rules/video";
import type { PostReview } from "@contentbee/shared/rules/review";
import type { AutomationRules, ContentItem, MusicTrack, PostStatus, VideoProject, VideoScene, VideoTextStyle } from "@contentbee/shared/types";
import { AiError, hardFailures, infoOf, musicList, ruleGate, runAlive, startJob, storeGate, VIDEO_STOPPED_TEXT, type AiRuntime } from "@contentbee/ai";
import type { ScopedTx } from "@contentbee/db";
import { aiHttpError } from "./ai";
import { fileUrl } from "./media";
import { HttpError } from "../errors";
import type { WorkspaceCtx } from "../plugins/contract";
import { audit, type ServiceDeps } from "./common";
import { found, here, one, toWall, type Here } from "./posts";
import { toProduct } from "./products";

/* ---------- clock ---------- */

/** Server time and its wall time in the workspace's zone (pinned in dev and e2e, like the demo). */
export function clock(deps: ServiceDeps, ctx: WorkspaceCtx): Promise<{ iso: string; wall: string }> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    return { iso: h.now.toISOString(), wall: h.nowWall };
  });
}

/* ---------- automation ---------- */

const DEFAULT_QUIET: [string, string] = ["23:00", "08:00"];

async function rulesView(h: Here): Promise<AutomationRules> {
  const row = await automationRepo.rules(h.s);
  const base = {
    formats: { ...RECOMMENDED_RULES.formats, ...((row?.formats ?? {}) as AutomationRules["formats"]) },
    minScore: row?.minScore ?? RECOMMENDED_RULES.minScore,
    alwaysAsk: row?.alwaysAsk ?? RECOMMENDED_RULES.alwaysAsk,
    maxPerDay: row?.maxPerDay ?? RECOMMENDED_RULES.maxPerDay,
    quietHours: [row?.quietFrom ?? DEFAULT_QUIET[0], row?.quietTo ?? DEFAULT_QUIET[1]] as [string, string],
    report: row?.report ?? "",
  };
  // (AWP) not an Autopilot rule: Reset to recommended leaves it as it is
  const planNextWeek = row?.planNextWeek ?? true;
  // The next 7 days as they would go under these rules.
  const posts = (await postsRepo.list(h.s, { from: h.now, to: new Date(h.now.getTime() + 7 * 864e5) })).map((p) => ({
    id: p.id,
    format: p.format as ContentItem["format"],
    score: p.score,
    title: p.title,
    captions: (p.versions[0]?.captions ?? {}) as Record<string, string>,
    step: p.step as ContentItem["step"],
    platforms: p.versions.map((v) => v.platform as PlatformId),
    scheduledAt: toWall(h, p.scheduledAt!),
    status: p.status as PostStatus,
  }));
  const platforms = registry.enabled().map((m) => ({ id: m.id, name: m.name }));
  const projected = projectWeek(posts, platforms, h.ws.modes, { ...base, projected: { auto: 0, ask: 0, total: 0 } });
  return { ...base, projected, planNextWeek };
}

export function getRules(deps: ServiceDeps, ctx: WorkspaceCtx): Promise<AutomationRules> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => rulesView(await here(s, deps)));
}

export type RulesPatch = Partial<Pick<AutomationRules, "formats" | "minScore" | "alwaysAsk" | "maxPerDay" | "quietHours" | "report" | "planNextWeek">>;

export function updateRules(deps: ServiceDeps, ctx: WorkspaceCtx, patch: RulesPatch): Promise<AutomationRules> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    await automationRepo.lockRules(s); // concurrent changes merge one after the other
    const h = await here(s, deps);
    const current = await rulesView(h);
    await automationRepo.upsertRules(s, {
      formats: { ...current.formats, ...(patch.formats ?? {}) },
      minScore: patch.minScore ?? current.minScore,
      alwaysAsk: patch.alwaysAsk ? [...new Set(patch.alwaysAsk.map((t) => t.trim()).filter(Boolean))] : current.alwaysAsk,
      maxPerDay: patch.maxPerDay ?? current.maxPerDay,
      quietFrom: (patch.quietHours ?? current.quietHours)[0],
      quietTo: (patch.quietHours ?? current.quietHours)[1],
      report: patch.report ?? current.report,
      planNextWeek: patch.planNextWeek ?? current.planNextWeek,
    });
    // (AWP) the weekly plan's setting has its own audit line; the Autopilot rules theirs (only when one of them changed)
    const { planNextWeek, ...rulesPart } = patch;
    if (planNextWeek !== undefined && planNextWeek !== current.planNextWeek) await audit(s, ctx, "automation.plan_next_week", planNextWeekAudit(planNextWeek));
    if (Object.keys(rulesPart).length || planNextWeek === undefined) await audit(s, ctx, "automation.updated", "Changed the Autopilot rules");
    return rulesView(h);
  });
}

export function resetRules(deps: ServiceDeps, ctx: WorkspaceCtx): Promise<AutomationRules> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    await automationRepo.lockRules(s);
    const h = await here(s, deps);
    const r = structuredClone(RECOMMENDED_RULES);
    await automationRepo.upsertRules(s, { formats: r.formats, minScore: r.minScore, alwaysAsk: r.alwaysAsk, maxPerDay: r.maxPerDay });
    await audit(s, ctx, "automation.reset", "Reset the Autopilot rules to the recommended ones");
    return rulesView(h);
  });
}

/* ---------- video ---------- */

const STEPS = ["Prepare scenes", "Add text", "Add music", "Render 1080×1920", "Check quality"];
/** The template list (the shared registry, the same the demo shows) and the demo's music list (until a music library
 *  is set up: then the library's tracks). */
const TEMPLATES = VIDEO_TEMPLATES.map((t) => ({ key: t.key, description: t.description }));
const MUSIC: MusicTrack[] = F.video.music.map((m, i) => ({ ...m, selected: i === 0 }));

/** (A8) The real engine is on: the AI runtime with a video engine (else the stand-in answers, like the demo). */
const engineOn = (deps: ServiceDeps): deps is ServiceDeps & { ai: AiRuntime & { videos: NonNullable<AiRuntime["videos"]>; images: NonNullable<AiRuntime["images"]> } } => !!deps.ai?.videos && !!deps.ai.images;

const withFiles = (ws: string, o: VideoOutput): VideoOutput => ({ ...o, src: fileUrl(ws, o.mediaId), coverSrc: fileUrl(ws, o.mediaId, true) });

/** (A8 browser test) A render whose job is no longer queued or running (the worker died, the sweeper failed it) is not
 *  "rendering" any more: it reads as failed, so edits and "Try again" work. */
const STOPPED = VIDEO_STOPPED_TEXT;

/** `alive`: queued, or running with an unexpired lease (a dead worker's run is not). */
type RunState = { status: string; error: string | null; alive: boolean } | null;

/** The project's render job, when the project says it is rendering (its status decides "waiting" and stale states). */
async function renderRun(s: ScopedTx, row: automationRepo.VideoRow | null, now: Date): Promise<RunState> {
  const id = row?.renderState === "rendering" ? infoOf(row).jobId : null;
  if (!id) return null;
  const r = await aiRepo.getRun(s, id);
  return r ? { status: r.status, error: r.error ?? null, alive: runAlive(r, now) } : { status: "gone", error: null, alive: false };
}

/** The project as the studio reads it (with its render job's state). */
async function projectOf(deps: ServiceDeps, s: ScopedTx, post: { id: string; title: string }, row: automationRepo.VideoRow | null): Promise<VideoProject> {
  return toProject(deps, s.workspaceId, post, row, await renderRun(s, row, deps.clock.now()));
}

function toProject(deps: ServiceDeps, ws: string, post: { id: string; title: string }, row: automationRepo.VideoRow | null, run: RunState = null): VideoProject {
  const library = engineOn(deps) && deps.ai.videos.music.length ? musicList(deps.ai.videos.music, null) : null;
  const engine = engineOn(deps) ? ("on" as const) : ("off" as const);
  if (!row) return { postId: post.id, title: post.title, lengthSec: 15, ratio: "9:16", template: TEMPLATES[0].key, templates: TEMPLATES, scenes: [], music: library ?? MUSIC, render: { state: "idle", steps: STEPS }, engine };
  const saved = row.music as MusicTrack[];
  const music = library ? musicList(deps.ai!.videos!.music, saved.find((m) => m.selected)?.title ?? null) : saved.length ? saved : MUSIC;
  const info = infoOf(row);
  const output = info.output && row.outputMediaId === info.output.mediaId ? withFiles(ws, info.output) : null;
  // a job that ended without telling the project (the worker died; the sweeper failed it) reads as failed
  const stale = row.renderState === "rendering" && !!run && !run.alive;
  const state = (stale ? "failed" : row.renderState) as VideoProject["render"]["state"];
  const error = stale ? (run!.status === "failed" && run!.error ? run!.error : STOPPED) : row.renderState === "failed" ? info.error : null;
  return {
    postId: post.id,
    title: row.title || post.title,
    lengthSec: row.lengthSec,
    ratio: row.ratio,
    template: row.template || TEMPLATES[0].key,
    templates: TEMPLATES,
    scenes: row.scenes as VideoScene[],
    music,
    render: {
      state,
      steps: (row.renderSteps as string[]).length ? (row.renderSteps as string[]) : STEPS,
      ...(info.jobId && !stale ? { jobId: info.jobId } : {}),
      ...(state === "rendering" && info.progress != null ? { progress: info.progress } : {}),
      // renders run one at a time: a job still queued, or one waiting for the render step, waits for another video
      ...(state === "rendering" && (run?.status === "queued" || (run?.status === "running" && info.waiting)) ? { waiting: true } : {}),
      ...(output ? { output } : {}),
      // (A8 re-test) the render on the post (a newer output is a candidate until it is used)
      ...(info.used?.mediaId ? { usedMediaId: info.used.mediaId } : {}),
      ...(state === "failed" && error ? { error } : {}),
    },
    engine,
    ...(row.textStyle ? { textStyle: row.textStyle as VideoTextStyle } : {}),
    // always sent: the studio's switch reads a missing value as on, so "off" must be said
    subtitles: row.subtitles,
    ...(info.storyboard ? { storyboard: info.storyboard } : {}),
  };
}

export function getVideo(deps: ServiceDeps, ctx: WorkspaceCtx, postId: string): Promise<VideoProject> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const p = await found(s, postId);
    return projectOf(deps, s, p, await automationRepo.video(s, postId));
  });
}

/** (A8) Can this workspace start a render? Its AI budget for the day and the month (read, nothing reserved: the job
 *  reserves the render's own cost, and a cap reached meanwhile fails the job honestly). */
async function capCheck(deps: ServiceDeps & { ai: AiRuntime }, ctx: WorkspaceCtx): Promise<void> {
  const sum = await deps.ai.meter.summary(ctx.workspaceId);
  const scope = sum.day.spentMicros >= sum.day.capMicros ? "day" : sum.month.spentMicros >= sum.month.capMicros ? "month" : null;
  if (scope) throw aiHttpError(new AiError("cap", capMessage(scope), { retryable: false, detail: scope }));
}

/** (A8) Starts the render job (with the storyboard first when `plan`): the project shows "rendering" with the job. The
 *  project is marked before the job starts, so a job that finishes at once (an inline queue) is never overwritten. */
export async function startRender(deps: ServiceDeps & { ai: AiRuntime }, ctx: WorkspaceCtx, postId: string, o: { plan: boolean; template?: string; via: "web" | "telegram"; notify?: boolean; fresh?: boolean }): Promise<VideoProject> {
  await capCheck(deps, ctx);
  const ref = { workspaceId: ctx.workspaceId, memberId: ctx.member.id };
  const title = await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const p = await found(s, postId);
    if (LOCKED_STATUSES.includes(p.status as PostStatus)) throw new HttpError("conflict", refusal(p.status as PostStatus, "save"));
    const v = await automationRepo.video(s, postId);
    // one render at a time per video (a job that died without saying so doesn't block the next one)
    const running = v?.renderState === "rendering" ? infoOf(v).jobId : null;
    const live = running ? await aiRepo.getRun(s, running) : null;
    if (live && runAlive(live, deps.clock.now())) throw new HttpError("conflict", "The video is already being made.");
    if (!o.plan && !((v?.scenes ?? []) as VideoScene[]).length) throw new HttpError("invalid", "Make the video first.");
    if (o.plan && !(await planItems(s, p)).length && !postWords(p)) throw new HttpError("invalid", NO_WORDS);
    await automationRepo.upsertVideo(s, postId, {
      title: v?.title || p.title,
      ...(o.template ? { template: o.template } : {}),
      ...(v ? {} : { music: MUSIC }),
      renderState: "rendering",
      renderSteps: STEPS,
      info: { ...infoOf(v), jobId: null, progress: 0, error: null, waiting: false },
    });
    await audit(s, ctx, "video.render", `Started a video for “${p.title}”`, { type: "post", id: postId }, o.via);
    return p.title;
  });
  let job: Awaited<ReturnType<typeof startJob>>;
  try {
    job = await startJob(deps.ai, ref, "video.render", { postId, plan: o.plan, fresh: o.fresh ?? o.plan, ...(o.template ? { template: o.template } : {}), via: o.via, ...(o.notify ? { notifyMemberId: ctx.member.id } : {}) }, postId);
  } catch (e) {
    await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
      const v = await automationRepo.video(s, postId);
      await automationRepo.upsertVideo(s, postId, { renderState: "failed", info: { ...infoOf(v), jobId: null, error: "The video couldn't start. Try again." } });
    });
    throw e;
  }
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const p = await found(s, postId);
    let row = await automationRepo.video(s, postId);
    // the job id goes on the project unless the job already got there (or finished)
    if (row && row.renderState === "rendering" && !infoOf(row).jobId && job.status !== "done" && job.status !== "failed") row = await automationRepo.upsertVideo(s, postId, { info: { ...infoOf(row), jobId: job.id } });
    return projectOf(deps, s, { id: p.id, title: p.title || title }, row);
  });
}

/** The products a video shows: the post's product and its campaign's. (A8 browser test) Never other products: a post
 *  without one gets a video of its own words. */
async function planItems(s: ScopedTx, p: { productId: string | null; campaignId: string | null }) {
  const camp = p.campaignId ? await campaignsRepo.get(s, p.campaignId) : null;
  const ids = [...new Set([p.productId, ...(camp?.productIds ?? [])].filter((x): x is string => !!x))];
  if (!ids.length) return [];
  const all = await productsRepo.list(s);
  return ids.map((id) => all.find((x) => x.id === id)).filter((x): x is NonNullable<typeof x> => !!x);
}

const NO_WORDS = "Write the post's text first: a video without a product is made from its words.";
/** A post's own words (its title and its first caption), for a video without a product. (A8 re-test) Its caption is
 *  needed: a title alone (a blank post's "New post") made a one-card video. */
const postWords = (p: { title: string; versions: { captions: unknown }[] }) => {
  const caps = (p.versions[0]?.captions ?? {}) as Record<string, string>;
  const caption = Object.values(caps).find((c) => c?.trim()) ?? "";
  return caption.trim() ? { title: p.title, caption } : null;
};

/** Scenes from the post's product (and its campaign's), or the first products not out of stock, for a template.
 *  (A8) With the engine: the storyboard (the AI, or the simple one) and the render run as one job. */
export async function makeVideo(deps: ServiceDeps, ctx: WorkspaceCtx, postId: string, template: string): Promise<VideoProject> {
  if (!TEMPLATES.some((t) => t.key === template)) throw new HttpError("invalid", "Pick one of the templates.", { template: "unknown" });
  if (engineOn(deps)) return startRender(deps, ctx, postId, { plan: true, template, via: "web" });
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    const p = await found(s, postId);
    const products = await planItems(s, p);
    const priced = (x: (typeof products)[number]) => (x.price === null ? null : priceText(toProduct(x), h.ws.region, productKindOf(h.ws.category)) || null);
    const items = products.map((x) => ({ productId: x.id, name: x.name, price: priced(x) }));
    const current = toProject(deps, ctx.workspaceId, p, await automationRepo.video(s, postId));
    const words = items.length ? null : postWords(p);
    if (!items.length && !words) throw new HttpError("invalid", NO_WORDS);
    const scenes = words ? planWordScenes(template, words.title, words.caption, current.lengthSec) : planScenes(template, items, p.title, current.lengthSec);
    const row = await automationRepo.upsertVideo(s, postId, { title: current.title, template, scenes, music: current.music, renderState: "done", renderSteps: STEPS });
    return toProject(deps, ctx.workspaceId, p, row);
  });
}

export type VideoPatch = Partial<Pick<VideoProject, "template" | "textStyle" | "subtitles" | "scenes">> & { music?: string };

/** Edits the video; a finished render goes back to idle (it needs rendering again). */
export function updateVideo(deps: ServiceDeps, ctx: WorkspaceCtx, postId: string, patch: VideoPatch): Promise<VideoProject> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const p = await found(s, postId);
    const before = await automationRepo.video(s, postId);
    const v = await projectOf(deps, s, p, before);
    if (patch.template !== undefined && !TEMPLATES.some((t) => t.key === patch.template)) throw new HttpError("invalid", "Pick one of the templates.", { template: "unknown" });
    if (patch.music !== undefined && !v.music.some((m) => m.title === patch.music)) throw new HttpError("invalid", "Pick one of the tracks.", { music: "unknown" });
    if (v.render.state === "rendering" && engineOn(deps)) throw new HttpError("conflict", "The video is being made. Wait for it to finish, then change it.");
    const row = await automationRepo.upsertVideo(s, postId, {
      title: v.title,
      template: patch.template ?? v.template,
      ...(patch.scenes ? { scenes: patch.scenes } : {}),
      ...(patch.textStyle !== undefined ? { textStyle: patch.textStyle } : {}),
      ...(patch.subtitles !== undefined ? { subtitles: patch.subtitles } : {}),
      music: patch.music ? v.music.map((m) => ({ ...m, selected: m.title === patch.music })) : v.music,
      renderState: v.render.state === "done" ? "idle" : v.render.state,
      renderSteps: v.render.steps,
      // a stopped job leaves the project: it says why it failed; (A8 re-test) a track the person picks is theirs (kept
      // on every render; code's own pick may change with a new video)
      ...(v.render.state === "failed" && v.render.error ? { info: { ...infoOf(before), jobId: null, error: v.render.error, ...(patch.music ? { musicBy: "owner" as const } : {}) } } : patch.music ? { info: { ...infoOf(before), musicBy: "owner" as const } } : {}),
    });
    return projectOf(deps, s, p, row);
  });
}

/** Renders the video. (A8) With the engine: a job on the worker (progress on the project and over SSE), metered and
 *  cap-checked; without it (AI off, the demo) the stand-in finishes at once. */
export async function renderVideo(deps: ServiceDeps, ctx: WorkspaceCtx, postId: string, via: "web" | "telegram" = "web", o: { fresh?: boolean } = {}): Promise<VideoProject> {
  if (engineOn(deps)) return startRender(deps, ctx, postId, { plan: false, via, fresh: !!o.fresh });
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const p = await found(s, postId);
    const v = toProject(deps, ctx.workspaceId, p, await automationRepo.video(s, postId));
    if (!v.scenes.length) throw new HttpError("invalid", "Make the video first.");
    // (A8 re-test 2) a real file made before the engine was turned off stays; a stand-in "render" would pretend
    if (v.render.output) throw new HttpError("invalid", "Video making is off here, so a new render can't be made. The current video is fine and can go on the post.");
    return toProject(deps, ctx.workspaceId, p, await automationRepo.upsertVideo(s, postId, { title: v.title, template: v.template, renderState: "done", renderSteps: v.render.steps }));
  });
}

/** (A8) Telegram's "New video": renders again (the storyboard first when there is none), and the result goes to the
 *  person's chat. Null when the engine is off (the app's studio link instead). */
export async function newVideoFromTelegram(deps: ServiceDeps, ctx: WorkspaceCtx, postId: string): Promise<VideoProject | null> {
  if (!engineOn(deps)) return null;
  const has = await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    await found(s, postId);
    return ((((await automationRepo.video(s, postId))?.scenes ?? []) as VideoScene[]).length) > 0;
  });
  // (A8 re-test) "New video" is a new look: other scenes and music than the last video's
  return startRender(deps, ctx, postId, has ? { plan: false, via: "telegram", notify: true, fresh: true } : { plan: true, template: TEMPLATES[0].key, via: "telegram", notify: true });
}

/** Puts the finished video on the post: a reel, on the platforms that take reels ((LI1) one without Reels posts it as an
 *  ordinary video; a post only for those is a video post). (A8) With the engine the rendered
 *  MP4 becomes the post's media (publishing sends it), and the gate runs again with the video's checks. */
export function useVideo(deps: ServiceDeps, ctx: WorkspaceCtx, postId: string): Promise<ContentItem> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    const p = await found(s, postId);
    const v = await automationRepo.video(s, postId);
    if (!v || !(v.scenes as VideoScene[]).length) throw new HttpError("invalid", "Make the video first.");
    if (LOCKED_STATUSES.includes(p.status as PostStatus)) throw new HttpError("conflict", refusal(p.status as PostStatus, "save"));
    // (A8 browser test) only a real file goes on the post: the AI off makes a scene preview, not a video. (A8 re-test)
    // A file made before the engine was turned off is still a real video.
    const out = infoOf(v).output ?? null;
    if (!engineOn(deps) && !out) throw new HttpError("invalid", "Video making is off here, so there is no video file to put on the post.");
    if ((await renderRun(s, v, deps.clock.now()))?.alive) throw new HttpError("conflict", "The video is still being made.");
    // (A8 re-test 2) with the engine off the file is what there is (an edit since can't be rendered): it may still go on
    if (!out || (v.renderState !== "done" && engineOn(deps)) || v.outputMediaId !== out.mediaId) throw new HttpError("invalid", "Render the video first.");
    const reels = (id: string) => takesFormat(registry.manifest(id as PlatformId), "reel");
    let keep = p.versions.filter((x) => reels(x.platform));
    if (!keep.length) {
      const base = (p.versions[0]?.captions ?? {}) as Record<string, string>;
      keep = (await accountsRepo.workPlatforms(s)).filter(reels).map((platform, position) => ({ ...p.versions[0], workspaceId: s.workspaceId, postId, platform, position, captions: base, hashtags: [], ratio: "" }));
    }
    const { format } = fitPlatforms("reel", keep.map((x) => x.platform as PlatformId), (id) => registry.manifest(id));
    // each version takes the video's shape from the registry (not the image ratio it had)
    const shape = (id: string) => videoRatio(registry.manifest(id as PlatformId), out) ?? "";
    await postsRepo.setVersions(s, postId, keep.map((x) => ({ platform: x.platform, captions: x.captions as Record<string, string>, hashtags: x.hashtags, ratio: shape(x.platform) })));
    // (A8 re-test) the render in use is stored on the project: a newer render never hides it
    const was = infoOf(v).used?.mediaId ?? null;
    await postsRepo.setMedia(s, postId, [out.mediaId]);
    await automationRepo.upsertVideo(s, postId, { info: { ...infoOf(v), used: out } });
    if (was && was !== out.mediaId) await mediaRepo.softDelete(s, was, deps.clock.now());
    await postsRepo.update(s, postId, { hasVideo: true, format });
    await audit(s, ctx, "post.video_added", `Added a video to “${p.title}”`, { type: "post", id: postId });
    {
      // the post was checked before: the gate runs again with the video's lines (its frame check and each platform's limits)
      const q = (await postsRepo.latestQuality(s, [postId])).get(postId);
      if (q) {
        const rule = await ruleGate(s, postId);
        await storeGate(s, postId, h.now, rule, (q.review as PostReview | null) ?? null, { blocking: !!q.blocking && hardFailures(rule).length > 0 });
      }
    }
    return one(h, await found(s, postId));
  });
}

/** (A8 re-test) "Keep the current one": the newer render that isn't on the post is thrown away (its file too); the
 *  project points at the video the post uses again, so the studio, approvals and Telegram all show that one. */
export function keepVideo(deps: ServiceDeps, ctx: WorkspaceCtx, postId: string): Promise<ContentItem> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    const p = await found(s, postId);
    if (LOCKED_STATUSES.includes(p.status as PostStatus)) throw new HttpError("conflict", refusal(p.status as PostStatus, "save"));
    const v = await automationRepo.video(s, postId);
    if ((await renderRun(s, v, deps.clock.now()))?.alive) throw new HttpError("conflict", "The video is still being made.");
    const media = ((await postsRepo.media(s, [postId])).get(postId) ?? []).map((m) => m.id);
    const used = usedVideo(infoOf(v) as VideoUse, media);
    if (!v || !used) throw new HttpError("invalid", "This post has no video to keep.");
    const out = infoOf(v).output ?? null;
    if (out && out.mediaId !== used.mediaId && !media.includes(out.mediaId)) await mediaRepo.softDelete(s, out.mediaId, deps.clock.now());
    await automationRepo.upsertVideo(s, postId, { outputMediaId: used.mediaId, renderState: "done", info: { ...infoOf(v), used, output: used, error: null } });
    await audit(s, ctx, "post.video_kept", `Kept the current video on “${p.title}”`, { type: "post", id: postId });
    return one(h, await found(s, postId));
  });
}
