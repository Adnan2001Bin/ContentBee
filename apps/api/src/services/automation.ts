/* Autopilot rules (api.md §2.6), the video studio (§2.5) and the clock. The 7-day projection uses the shared
   `projectWeek`; video scenes come from the shared stand-in (`planScenes`) until real rendering (Phase 4). */
import { automationRepo, campaignsRepo, postsRepo, productsRepo, withWorkspace } from "@contentbee/db";
import * as F from "@contentbee/shared/fixtures";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { projectWeek, RECOMMENDED_RULES } from "@contentbee/shared/rules/automation";
import { formatMoney } from "@contentbee/shared/rules/format";
import { LOCKED_STATUSES, refusal } from "@contentbee/shared/rules/posts";
import { planScenes } from "@contentbee/shared/rules/studio";
import type { AutomationRules, ContentItem, MusicTrack, PostStatus, VideoProject, VideoScene, VideoTextStyle } from "@contentbee/shared/types";
import { HttpError } from "../errors";
import type { WorkspaceCtx } from "../plugins/contract";
import { audit, type ServiceDeps } from "./common";
import { found, here, one, toWall, type Here } from "./posts";
import { isOutOfStock } from "@contentbee/shared/rules/brand-kit";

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
  return { ...base, projected };
}

export function getRules(deps: ServiceDeps, ctx: WorkspaceCtx): Promise<AutomationRules> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => rulesView(await here(s, deps)));
}

export type RulesPatch = Partial<Pick<AutomationRules, "formats" | "minScore" | "alwaysAsk" | "maxPerDay" | "quietHours" | "report">>;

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
    });
    await audit(s, ctx, "automation.updated", "Changed the Autopilot rules");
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
/** The template and music library (static content, the same the demo shows). */
const TEMPLATES = F.video.templates;
const MUSIC: MusicTrack[] = F.video.music.map((m, i) => ({ ...m, selected: i === 0 }));

function toProject(post: { id: string; title: string }, row: automationRepo.VideoRow | null): VideoProject {
  if (!row) return { postId: post.id, title: post.title, lengthSec: 15, ratio: "9:16", template: TEMPLATES[0].key, templates: TEMPLATES, scenes: [], music: MUSIC, render: { state: "idle", steps: STEPS } };
  const music = (row.music as MusicTrack[]).length ? (row.music as MusicTrack[]) : MUSIC;
  return {
    postId: post.id,
    title: row.title || post.title,
    lengthSec: row.lengthSec,
    ratio: row.ratio,
    template: row.template || TEMPLATES[0].key,
    templates: TEMPLATES,
    scenes: row.scenes as VideoScene[],
    music,
    render: { state: row.renderState as VideoProject["render"]["state"], steps: (row.renderSteps as string[]).length ? (row.renderSteps as string[]) : STEPS },
    ...(row.textStyle ? { textStyle: row.textStyle as VideoTextStyle } : {}),
    ...(row.subtitles ? { subtitles: true } : {}),
  };
}

export function getVideo(deps: ServiceDeps, ctx: WorkspaceCtx, postId: string): Promise<VideoProject> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const p = await found(s, postId);
    return toProject(p, await automationRepo.video(s, postId));
  });
}

/** Scenes from the post's product (and its campaign's), or the first products not out of stock, for a template. */
export function makeVideo(deps: ServiceDeps, ctx: WorkspaceCtx, postId: string, template: string): Promise<VideoProject> {
  if (!TEMPLATES.some((t) => t.key === template)) throw new HttpError("invalid", "Pick one of the templates.", { template: "unknown" });
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    const p = await found(s, postId);
    const camp = p.campaignId ? await campaignsRepo.get(s, p.campaignId) : null;
    const all = await productsRepo.list(s);
    const ids = [...new Set([p.productId, ...(camp?.productIds ?? [])].filter((x): x is string => !!x))];
    const products = (ids.length ? ids.map((id) => all.find((x) => x.id === id)) : all.filter((x) => !isOutOfStock(x)).slice(0, 3)).filter((x): x is NonNullable<typeof x> => !!x);
    const items = products.map((x) => ({ productId: x.id, name: x.name, price: x.priceKnown && x.price !== null ? formatMoney(x.price, h.ws.region) : null }));
    const current = toProject(p, await automationRepo.video(s, postId));
    const scenes = planScenes(template, items, p.title, current.lengthSec);
    const row = await automationRepo.upsertVideo(s, postId, { title: current.title, template, scenes, music: current.music, renderState: "done", renderSteps: STEPS });
    return toProject(p, row);
  });
}

export type VideoPatch = Partial<Pick<VideoProject, "template" | "textStyle" | "subtitles" | "scenes">> & { music?: string };

/** Edits the video; a finished render goes back to idle (it needs rendering again). */
export function updateVideo(deps: ServiceDeps, ctx: WorkspaceCtx, postId: string, patch: VideoPatch): Promise<VideoProject> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const p = await found(s, postId);
    const v = toProject(p, await automationRepo.video(s, postId));
    if (patch.template !== undefined && !TEMPLATES.some((t) => t.key === patch.template)) throw new HttpError("invalid", "Pick one of the templates.", { template: "unknown" });
    if (patch.music !== undefined && !v.music.some((m) => m.title === patch.music)) throw new HttpError("invalid", "Pick one of the tracks.", { music: "unknown" });
    const row = await automationRepo.upsertVideo(s, postId, {
      title: v.title,
      template: patch.template ?? v.template,
      ...(patch.scenes ? { scenes: patch.scenes } : {}),
      ...(patch.textStyle !== undefined ? { textStyle: patch.textStyle } : {}),
      ...(patch.subtitles !== undefined ? { subtitles: patch.subtitles } : {}),
      music: patch.music ? v.music.map((m) => ({ ...m, selected: m.title === patch.music })) : v.music,
      renderState: v.render.state === "done" ? "idle" : v.render.state,
      renderSteps: v.render.steps,
    });
    return toProject(p, row);
  });
}

/** Render stand-in: finishes at once. Phase 4 renders in a job (credits counted in B11). */
export function renderVideo(deps: ServiceDeps, ctx: WorkspaceCtx, postId: string): Promise<VideoProject> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const p = await found(s, postId);
    const v = toProject(p, await automationRepo.video(s, postId));
    if (!v.scenes.length) throw new HttpError("invalid", "Make the video first.");
    return toProject(p, await automationRepo.upsertVideo(s, postId, { title: v.title, template: v.template, renderState: "done", renderSteps: v.render.steps }));
  });
}

/** Puts the finished video on the post: a reel, on the platforms that take reels. */
export function useVideo(deps: ServiceDeps, ctx: WorkspaceCtx, postId: string): Promise<ContentItem> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    const p = await found(s, postId);
    const v = await automationRepo.video(s, postId);
    if (!v || !(v.scenes as VideoScene[]).length) throw new HttpError("invalid", "Make the video first.");
    if (LOCKED_STATUSES.includes(p.status as PostStatus)) throw new HttpError("conflict", refusal(p.status as PostStatus, "save"));
    const reels = (id: string) => registry.manifest(id as PlatformId).formats.includes("reel");
    let keep = p.versions.filter((x) => reels(x.platform));
    if (!keep.length) {
      const base = (p.versions[0]?.captions ?? {}) as Record<string, string>;
      keep = registry.enabled().filter((m) => m.formats.includes("reel")).map((m, position) => ({ ...p.versions[0], workspaceId: s.workspaceId, postId, platform: m.id, position, captions: base, hashtags: [], ratio: "" }));
    }
    await postsRepo.setVersions(s, postId, keep.map((x) => ({ platform: x.platform, captions: x.captions as Record<string, string>, hashtags: x.hashtags, ratio: x.ratio })));
    await postsRepo.update(s, postId, { hasVideo: true, format: "reel" });
    await audit(s, ctx, "post.video_added", `Added a video to “${p.title}”`, { type: "post", id: postId });
    return one(h, await found(s, postId));
  });
}


