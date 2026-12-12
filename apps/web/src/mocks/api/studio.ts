/* Mock content studio API (F8): save a post's platform versions, send it for approval through the quality gate,
   start a new post, AI rewrites and new images, and the video studio (make, edit, render, use). */
import { formatMoney } from "@contentbee/shared/rules/format";
import { qualityChecks, qualityScore } from "@contentbee/shared/rules/quality";
import { addDays } from "@contentbee/shared/rules/region";
import { planScenes, rewrite, versionFor, type RewriteKind } from "@contentbee/shared/rules/studio";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { studioControls } from "../controls";
import { addAudit, getDb, nowWall, me } from "../state";
import type { Captions, ContentItem, PostVersion, ProductImage, VideoProject, VideoTextStyle, WallTime } from "@contentbee/shared/types";
import { ApiError, authWrite, read, write } from "./core";
import { bestFreeHour, bestGrid, ideaPost } from "./planning";

const pad = (n: number) => String(n).padStart(2, "0");
const findPost = (id: string): ContentItem => {
  const p = getDb().posts.find((x) => x.id === id);
  if (!p) throw new ApiError("That post no longer exists.", "not_found");
  return p;
};
const LOCKED = ["published", "publishing"];

export type PostDraft = {
  title: string;
  platforms: PlatformId[];
  versions: Partial<Record<PlatformId, PostVersion>>;
  scheduledAt: WallTime;
  /** Photos picked in the studio (upload or library); [] = back to the AI image. Missing = unchanged. */
  media?: ProductImage[];
};

function apply(p: ContentItem, d: PostDraft) {
  if (LOCKED.includes(p.status)) throw new ApiError("This post is already out, so it can't be changed.", "conflict");
  if (!d.title.trim()) throw new ApiError("Give the post a name.", "invalid");
  if (!d.platforms.length) throw new ApiError("Pick at least one platform.", "invalid");
  if (d.scheduledAt !== p.scheduledAt && d.scheduledAt < nowWall()) throw new ApiError("That time has already passed. Pick a later time.", "invalid");
  p.title = d.title.trim();
  p.platforms = d.platforms;
  p.versions = d.versions;
  p.scheduledAt = d.scheduledAt;
  if (d.media) p.media = d.media.length ? d.media : undefined;
  const first = d.versions[d.platforms[0]];
  if (first) p.captions = { ...first.captions };
}

/** The live quality gate for every platform the post is on. */
export function gateFor(p: ContentItem) {
  const db = getDb();
  const ws = db.workspace;
  const product = p.productId ? db.products.find((x) => x.id === p.productId) ?? null : null;
  return p.platforms.map((id) => {
    const m = registry.manifest(id);
    const v = versionFor(p, m, ws.brand.hashtags);
    const checks = qualityChecks({ manifest: m, captions: v.captions, hashtags: v.hashtags, ratio: v.ratio, product, region: ws.region, banned: ws.brand.banned, tone: ws.brand.tone });
    return { platform: id, checks, score: qualityScore(checks) };
  });
}

export const studioPostApi = {
  save: (id: string, d: PostDraft) =>
    write(() => {
      const p = findPost(id);
      apply(p, d);
      if (p.status === "idea") p.status = "draft";
      return p;
    }),
  /** Saves, runs the quality gate and puts the post in the approval inbox. Failed checks block it. */
  submit: (id: string, d: PostDraft) =>
    write(() => {
      const p = findPost(id);
      apply(p, d);
      const gate = gateFor(p);
      const fails = gate.flatMap((g) => g.checks.filter((c) => c.status === "fail").map((c) => `${registry.manifest(g.platform).name}: ${c.label}`));
      if (fails.length) throw new ApiError(`Fix ${fails.length === 1 ? "1 problem" : `${fails.length} problems`} first: ${fails.join("; ")}.`, "invalid");
      if (!Object.values(p.captions).some((c) => c?.trim())) throw new ApiError("Write a caption first.", "invalid");
      p.status = "review";
      p.changesRequested = false;
      p.issues = [];
      p.score = Math.min(...gate.map((g) => g.score));
      getDb().qualityChecks[p.id] = gate[0].checks.map(({ label, status, note }) => ({ label, status, ...(note ? { note } : {}) }));
      addAudit(me().name, "web", `Sent “${p.title}” for approval`);
      return p;
    }),
  /** A new post from the studio's start screen. The AI and product starts write a caption; blank starts empty. */
  create: (input: { start: "ai" | "product" | "blank"; brief?: string; productId?: string; date?: string }) =>
    authWrite(() => {
      const db = getDb();
      const ws = db.workspace;
      const product = input.productId ? db.products.find((x) => x.id === input.productId) : undefined;
      if (input.start === "product" && !product) throw new ApiError("Pick a product.", "invalid");
      if (input.start === "ai" && !input.brief?.trim()) throw new ApiError("Say in a few words what the post is about.", "invalid");
      const date = input.date && input.date > nowWall().slice(0, 10) ? input.date : addDays(nowWall(), 1);
      const taken = db.posts.filter((x) => x.scheduledAt.startsWith(date)).map((x) => Number(x.scheduledAt.slice(11, 13)));
      const at = `${date}T${pad(bestFreeHour(bestGrid(), date, taken))}:00`;
      const title = input.start === "product" ? product!.name : input.start === "ai" ? input.brief!.trim().replace(/^./, (c) => c.toUpperCase()).slice(0, 60) : "New post";
      const p = ideaPost({ title, at, productId: product?.id ?? null, format: "image", pillar: product ? "Product" : "Engagement" });
      p.status = "draft";
      const money = product ? formatMoney(product.price, ws.region) : null;
      const cta = ws.brand.ctas[0] ?? "";
      const text =
        input.start === "product" ? `${product!.name} ✨ Sizes ${product!.sizes}. ${money}. ${cta}`
          : input.start === "ai" ? `${title} ✨ ${cta}`.trim()
            : "";
      p.captions = Object.fromEntries(ws.languages.captions.map((l) => [l, l === ws.languages.default ? text : ""])) as Captions;
      db.posts.push(p);
      addAudit(me().name, "web", `Started “${p.title}” in the studio`);
      return p;
    }),
  /** AI rewrite chips. Translate copies the meaning of the default-language caption into the chosen language. */
  rewrite: (input: { text: string; kind: RewriteKind; productId: string | null; source?: string }) =>
    authWrite(() => {
      const db = getDb();
      const product = input.productId ? db.products.find((x) => x.id === input.productId) : undefined;
      const out = rewrite(input.text, input.kind, { price: product ? formatMoney(product.price, db.workspace.region) : null, region: db.workspace.region, source: input.source });
      return out;
    }, "The AI couldn't rewrite that right now. Your text is unchanged."),
  /** A new AI background for the image. The product itself is never changed. */
  newImage: (id: string) =>
    authWrite(() => {
      const p = findPost(id);
      p.imageSeed = ((p.imageSeed ?? 0) + 1) % 5;
      return p.imageSeed;
    }, "The image didn't generate. Try again in a moment."),
};

/* ---------- video ---------- */
const STEPS = ["Prepare scenes", "Add text", "Add music", "Render 1080×1920", "Check quality"];

function projectFor(postId: string): VideoProject {
  const db = getDb();
  if (db.video.postId === postId) return db.video;
  const saved = db.videos?.[postId];
  if (saved) return saved;
  const p = findPost(postId);
  return { postId, title: p.title, lengthSec: 15, ratio: "9:16", template: db.video.templates[0].key, templates: db.video.templates, scenes: [], music: db.video.music.map((m, i) => ({ ...m, selected: i === 0 })), render: { state: "idle", steps: STEPS } };
}
function store(v: VideoProject) {
  const db = getDb();
  if (db.video.postId === v.postId) db.video = v;
  else db.videos = { ...(db.videos ?? {}), [v.postId]: v };
  return v;
}

export type VideoPatch = Partial<Pick<VideoProject, "template" | "textStyle" | "subtitles" | "scenes">> & { music?: string };

export const studioVideoApi = {
  /** The video for a post (no id = the demo project). */
  get: (postId?: string) => read("page", () => projectFor(postId ?? getDb().video.postId), () => ({ ...projectFor(postId ?? getDb().video.postId), scenes: [] })),
  /** Makes the scenes from the post's product photos (or the campaign's products), then renders. */
  make: (postId: string, template: string) =>
    authWrite(() => {
      const db = getDb();
      const p = findPost(postId);
      const camp = p.campaignId ? db.campaigns.find((c) => c.id === p.campaignId) : undefined;
      const ids = [...new Set([p.productId, ...(camp?.productIds ?? [])].filter(Boolean) as string[])];
      const products = (ids.length ? ids : db.products.filter((x) => x.stock > 0).slice(0, 3).map((x) => x.id))
        .map((id) => db.products.find((x) => x.id === id)!).filter(Boolean);
      const items = products.map((x) => ({ productId: x.id, name: x.name, price: formatMoney(x.price, db.workspace.region) }));
      const v = projectFor(postId);
      return store({ ...v, template, scenes: planScenes(template, items, p.title, v.lengthSec), render: { state: "done", steps: STEPS } });
    }, "The video couldn't be made right now. Try again in a moment."),
  update: (postId: string, patch: VideoPatch) =>
    write(() => {
      const v = projectFor(postId);
      const { music, ...rest } = patch;
      return store({ ...v, ...rest, music: music ? v.music.map((m) => ({ ...m, selected: m.title === music })) : v.music, render: { ...v.render, state: v.render.state === "done" ? "idle" : v.render.state } });
    }),
  render: (postId: string) =>
    authWrite(() => {
      if (studioControls.failNextRender) {
        studioControls.failNextRender = false;
        throw new ApiError("The track didn't load, so the render stopped. Your scenes are saved.");
      }
      return store({ ...projectFor(postId), render: { state: "done", steps: STEPS } });
    }, "The track didn't load, so the render stopped. Your scenes are saved."),
  /** Puts the finished video on the post (as a reel). */
  use: (postId: string) =>
    write(() => {
      const v = projectFor(postId);
      if (!v.scenes.length) throw new ApiError("Make the video first.", "invalid");
      const p = findPost(postId);
      if (LOCKED.includes(p.status)) throw new ApiError("This post is already out, so it can't be changed.", "conflict");
      p.hasVideo = true;
      p.format = "reel";
      p.platforms = p.platforms.filter((id) => registry.manifest(id).formats.includes("reel"));
      if (!p.platforms.length) p.platforms = registry.enabled().filter((m) => m.formats.includes("reel")).map((m) => m.id);
      addAudit(me().name, "web", `Added a video to “${p.title}”`);
      return p;
    }),
  setTextStyle: (postId: string, s: VideoTextStyle) => studioVideoApi.update(postId, { textStyle: s }),
};
