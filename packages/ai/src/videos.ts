/* The video engine (A8, specs/ai/architecture.md §22). One function renders a post's video from its storyboard, the
   same way for the studio ("Render"), the storyboard job ("Make video") and Telegram ("New video"):

     1. plates: per scene, the product's cut-out on one library scene (cropped differently per scene), or the whole
        photo framed, or a brand card when there is no product photo; the A7 composer places it, nothing redraws it
     2. music: a library track for the mood, cut to length with fades and ducking under the scene words
     3. the renderer: Remotion (our templates, headless Chrome) or the FFmpeg-only renderer when Remotion is off or
        fails; the camera only moves over the plates; words go in their own zones, never over the product
     4. the frame check: sampled frames against the plates' product pixels moved by the same camera; a Remotion video
        that fails it is made again with FFmpeg; still failing → the gate fails it
     5. probe, platform checks (length, shape, size per platform from the registry), the cover, subtitles (WebVTT)

   Renders run one at a time per process (the worker's render lock); each is metered (task video.render: the licence's
   price per render + render time at the CPU price) and cap-checked like every AI call. */
import { uuidv7, type VideoConfig } from "@contentbee/config";
import { automationRepo, campaignsRepo, mediaRepo, postsRepo, productsRepo, withWorkspace, workspacesRepo, type ScopedTx } from "@contentbee/db";
import { orderChannels, unbackedStoryClaim, type StoryBacking } from "@contentbee/shared/rules/facts";
import { planWordScenes } from "@contentbee/shared/rules/studio";
import { backStats, cleanCutout, photoQuality, composeLookCard, photoForCutout, type Composed, type ObjectStore, type PlateLayers } from "@contentbee/media";
import { languageFacts } from "@contentbee/shared/markets/language-facts";
import type { LanguageCode } from "@contentbee/shared/markets/types";
import { blockCamera, blockMotion, blocksFor, businessInfo, lookParams, photoAdvice, STYLE_RULES, visualProfile, type BusinessInfo, type LookParams, type PhotoQuality } from "@contentbee/shared/rules/look-params";
import { CARD_DESIGN, stylesFor, hexToRgb, labelColours, LOOKS, lookLabel, lookPalette, luminance, parseLookId, pickLook, readableInk, variantsFor, type DrawnFamily, type Gain, type LookFamily, type Palette, type ProductLookFacts } from "@contentbee/shared/rules/looks";
import { familiesFor, flatItem, LIFESTYLE_SETS, pickPresentation, presentationValid, type Presentation, type PresentationContext, type PresentationPick } from "@contentbee/shared/rules/presentation";
import { avoidFamilies, contrastFamily, DARK_SET_FAMILIES, FLAT_SETS, pickSet, SCENE_FIT_MIN, stillParams, stillSet, type StillDesign, type StillParams, type StillSet } from "@contentbee/shared/rules/still-design";
import type { PostImage } from "@contentbee/shared/rules/images";
import { takesFormat } from "@contentbee/shared/platforms/formats";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { workspacePlatforms } from "@contentbee/shared/rules/workspace-platforms";
import { formatMoney } from "@contentbee/shared/rules/format";
import { cutoutUse, hashSeed, seasonFor, type Box, type LogoPlace } from "@contentbee/shared/rules/images";
import { storageKeys } from "@contentbee/shared/rules/media";
import { LOCKED_STATUSES, refusal } from "@contentbee/shared/rules/posts";
import {
  HEADLINE_TARGET, matchedMove, productTransition, videoDesigns, backMove, cameraMove, isMotion, MAX_GROW, checkMoment, clockText, curveOf, headlineNear, headlineRule, TRANSITION_LABEL, lengthLimits, moodsFor, pickTrack, shortHeadline, VIDEO_LENGTH, PLATE_SCALE, plateProduct, REST, safeArea, subtitleOf, templateOf, timeline, toPlate, toVtt, tracksToAvoid, VIDEO_FPS, videoChecks, videoLabel, videoRatios, videoZones, windowAt,
  type CamWindow, type StoryboardInfo, type VideoCheck, type VideoFallback, type VideoOutput, type VideoRenderer as RendererName,
} from "@contentbee/shared/rules/video";
import type { LinkKind, MusicTrack, PostStatus, VideoScene, VideoTextStyle } from "@contentbee/shared/types";
import {
  checkVideo, coverImage, FakeRenderer, FfmpegRenderer, fitHeadline, latinOnly, lookHeadlineFont, loadMusicLibrary, prepareMusic, probe, RemotionRenderer, RenderError, trackSeconds,
  type FrameProbe, type Ink, type RenderInput, type RenderLook, type RenderScene, type Track, type VideoRenderer,
} from "@contentbee/video";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { analyseStill, scoreScenes, type StillAnalysis } from "./stills";
import { videoPlate, type VideoPlate } from "./video-design";
import { simpleMood, videoCtas, writeStoryboard, type Storyboard, type StoryInput, type StoryItem } from "./agents/storyboard";
import { loadBrain } from "./brain";
import { ensurePhotoCutout, styleFor, type ImageEngine } from "./images";
import type { Runner } from "./run";
import type { CallRef, Meter } from "./meter";
import { AiError, NO_USAGE } from "./types";

export type FrameChecker = (mp4: Buffer, probes: FrameProbe[], frame: { width: number; height: number }) => Promise<VideoCheck>;

export type VideoEngine = {
  /** The main renderer (Remotion in production). */
  renderer: VideoRenderer;
  /** The FFmpeg-only renderer when the main one fails or changes the product (null: none). */
  fallback: VideoRenderer | null;
  /** Why the main renderer isn't Remotion (VIDEO_RENDERER=ffmpeg): the label says so. */
  off: boolean;
  music: Track[];
  store: ObjectStore;
  check: FrameChecker;
  /** What a render costs: the renderer's licence per render, and the CPU time per hour (US dollars). */
  prices: { renderUsd: number; cpuUsdPerHour: number };
  /** The long side of the video (1920 for 1080×1920). */
  long: number;
};

/** The engine from config (null when videos are off). The fake renderer is for tests and the e2e server. */
export function createVideoEngine(cfg: VideoConfig, store: ObjectStore, env: Record<string, string | undefined> = process.env): VideoEngine | null {
  if (cfg.renderer === "off") return null;
  if (cfg.ffmpegPath) env.FFMPEG_PATH = cfg.ffmpegPath;
  const ffmpeg = new FfmpegRenderer();
  const music = cfg.musicDir ? loadMusicLibrary(cfg.musicDir) : [];
  const prices = { renderUsd: cfg.renderPriceUsd, cpuUsdPerHour: cfg.cpuPriceUsdPerHour };
  if (cfg.renderer === "fake") return fakeVideoEngine(store, { music });
  if (cfg.renderer === "ffmpeg") return { renderer: ffmpeg, fallback: null, off: true, music, store, check: checkVideo, prices, long: 1920 };
  return { renderer: new RemotionRenderer({ concurrency: cfg.concurrency, ...(cfg.bundleDir ? { bundleDir: cfg.bundleDir } : {}) }), fallback: ffmpeg, off: false, music, store, check: checkVideo, prices, long: 1920 };
}

/** A scene's words without a trailing " · <price>" (the renderer shows the price on its own label). */
export function withoutPrice(text: string, price: string | null): string {
  if (!price) return text;
  const t = text.trim();
  return t.endsWith(price) ? t.slice(0, -price.length).replace(/[\s·\-–—:|,]+$/u, "").trim() || t : t;
}

/** Tests and the e2e server: the fake renderer (a tiny real MP4), a check that says it wasn't run, no music unless given,
 *  and a small frame (360×640; plates are composed at 1.25× that) so tests stay quick. */
export function fakeVideoEngine(store: ObjectStore, o: { renderer?: VideoRenderer; fallback?: VideoRenderer | null; music?: Track[]; check?: FrameChecker; off?: boolean; long?: number } = {}): VideoEngine & { fake: FakeRenderer | null } {
  const renderer = o.renderer ?? new FakeRenderer("fake");
  return {
    renderer,
    fallback: o.fallback === undefined ? null : o.fallback,
    off: o.off ?? false,
    music: o.music ?? [],
    store,
    check: o.check ?? (async (_mp4, probes) => ({ status: "skip", mean: 0, p99: 0, pixels: 0, frames: 0, note: probes.length ? "Not checked (test renderer)." : "No product area to check." })),
    prices: { renderUsd: 0, cpuUsdPerHour: 0.05 },
    long: o.long ?? 640,
    fake: renderer instanceof FakeRenderer ? renderer : null,
  };
}

/** A problem a person can fix (shown as it is). */
export class VideoError extends Error {
  constructor(message: string, readonly code: "gone" | "locked" | "empty" = "empty") {
    super(message);
    this.name = "VideoError";
  }
}

export type VideoRuntime = { meter: Meter; images: ImageEngine; videos: VideoEngine; db: Parameters<typeof withWorkspace>[0]; clock: { now(): Date } };

/* ---------- the render lock: one render at a time per process (renders are CPU- and memory-heavy) ---------- */

const tails = new WeakMap<object, Promise<unknown>>();
const holders = new WeakMap<object, number>();
const PROCESS = {};
/** Runs `fn` after every render started before it on the same engine (one engine per process). (A8 re-test) `onWait`
 *  hears `true` when this render has to wait for another one, and `false` when it holds the render step. */
export function underRenderLock<T>(fn: () => Promise<T>, key: object = PROCESS, onWait?: (waiting: boolean) => unknown): Promise<T> {
  const tail = tails.get(key) ?? Promise.resolve();
  const ahead = holders.get(key) ?? 0;
  holders.set(key, ahead + 1);
  const tell = (w: boolean) => Promise.resolve().then(() => onWait?.(w)).catch(() => {});
  if (ahead > 0) void tell(true);
  const go = async () => {
    try {
      if (ahead > 0) await tell(false);
      return await fn();
    } finally {
      holders.set(key, Math.max(0, (holders.get(key) ?? 1) - 1));
    }
  };
  const run = tail.then(go, go);
  tails.set(key, run.catch(() => {}));
  return run;
}

/* ---------- loading ---------- */

type Product = { id: string; name: string; price: number | null; words?: string; photo: { id: string; key: string; choice: "cutout" | "framed" | null } | null };

type Loaded = {
  title: string;
  status: PostStatus;
  platforms: PlatformId[];
  date: string;
  scenes: VideoScene[];
  template: string;
  textStyle: VideoTextStyle;
  subtitles: boolean;
  selectedTrack: string | null;
  info: VideoInfo;
  outputMediaId: string | null;
  ws: { name: string; initials: string; color: string; category: string; country: string; market: string | null; currency: string; locale: string; lang: string; logo: LogoPlace; tone: string };
  /** (A8.5) The shop's product prices (a product's price tier for the look). */
  shopPrices: (number | null)[];
  colors: string[];
  logoKey: string | null;
  products: Map<string, Product>;
  usedMediaIds: Set<string>;
  /** (A8.5 fix 1) The post's image design and its product (a first video takes its look: one campaign). */
  image: { design: StillDesign; productId: string | null } | null;
};

/** What `video_projects.info` holds. (A8 re-test) `output` is the latest render; `used` the render "Use video" put on
 *  the post (a newer `output` is a candidate until it is used or thrown away); `attempt` counts the looks ("New video"
 *  and "Make video" take new scenes and music, a re-render keeps them); `musicBy` says whether the track was the
 *  person's choice (kept on every render) or picked by code (a new video may take another); `waiting`: the job waits
 *  for the one-at-a-time render step. */
export type VideoInfo = { jobId?: string | null; progress?: number; output?: VideoOutput | null; used?: VideoOutput | null; error?: string | null; storyboard?: StoryboardInfo | null; attempt?: number; lastTrack?: string | null; musicBy?: "owner" | "auto"; waiting?: boolean };
export const infoOf = (row: { info: unknown } | null | undefined): VideoInfo => ((row?.info ?? {}) as VideoInfo) || {};

/** The platforms a post's video is for: its versions that take reels ((LI1) or post one as an ordinary video), else
 *  the ones every workspace starts with that do. */
export function videoPlatforms(versions: { platform: string }[]): PlatformId[] {
  const reels = (id: string) => {
    try {
      return takesFormat(registry.manifest(id as PlatformId), "reel") && !!registry.manifest(id as PlatformId).media.video;
    } catch {
      return false;
    }
  };
  const own = versions.map((v) => v.platform).filter(reels) as PlatformId[];
  return own.length ? own : workspacePlatforms([]).filter(reels);
}

async function load(s: ScopedTx, postId: string): Promise<Loaded> {
  const r = await postsRepo.get(s, postId);
  if (!r) throw new VideoError("That post no longer exists.", "gone");
  if (LOCKED_STATUSES.includes(r.status as PostStatus)) throw new VideoError(refusal(r.status as PostStatus, "save"), "locked");
  const v = await automationRepo.video(s, postId);
  const scenes = ((v?.scenes ?? []) as VideoScene[]).filter((x) => x && x.to > x.from);
  if (!scenes.length) throw new VideoError("Make the video first.");
  const w = await workspacesRepo.getCurrent(s);
  const kit = await workspacesRepo.brandKit(s);
  const lang = w?.defaultLanguage || w?.captionLanguages?.[0] || "en";
  const colors = ((kit?.colors ?? []) as { hex: string }[]).map((c) => c.hex).filter(Boolean);
  const products = new Map<string, Product>();
  for (const id of [...new Set(scenes.map((x) => x.productId).filter(Boolean))]) {
    const p = await productsRepo.get(s, id);
    if (!p) continue;
    const photos = ((await mediaRepo.productPhotos(s, [p.id])).get(p.id) ?? []).filter((m) => m.status === "ready" && m.kind === "image");
    const photo = photos[0] ?? null;
    const names = (p.names ?? {}) as Record<string, string>;
    products.set(p.id, {
      id: p.id,
      name: names[lang] || p.name,
      // (A8.5) what the product's own words say about its material (a nudge for the look)
      words: [p.name, p.description, p.colorName, p.shape, ...(p.tags ?? [])].filter(Boolean).join(" "),
      price: p.priceKnown === false || !(Number(p.price) > 0) ? null : Number(p.price),
      photo: photo ? { id: photo.id, key: photo.storageKey, choice: photo.cutoutChoice === "cutout" || photo.cutoutChoice === "framed" ? photo.cutoutChoice : null } : null,
    });
  }
  const logo = kit?.logoMediaId ? await mediaRepo.get(s, kit.logoMediaId) : null;
  const music = (v?.music ?? []) as { title: string; selected?: boolean }[];
  return {
    title: r.title,
    status: r.status as PostStatus,
    platforms: videoPlatforms(r.versions),
    date: (r.scheduledAt ?? new Date()).toISOString().slice(0, 10),
    scenes,
    template: v?.template || templateOf("").key,
    textStyle: (v?.textStyle as VideoTextStyle) || "bold",
    subtitles: !!v?.subtitles,
    selectedTrack: music.find((m) => m.selected)?.title ?? null,
    info: infoOf(v),
    outputMediaId: v?.outputMediaId ?? null,
    ws: {
      name: w?.name ?? "",
      initials: w?.initials || (w?.name ?? "?").slice(0, 2).toUpperCase(),
      color: w?.color || colors[0] || "#3d5a80",
      category: w?.category || "other",
      country: w?.regionCountry ?? "",
      market: w?.regionMarket ?? null,
      currency: w?.currency ?? "USD",
      locale: w?.locale ?? "en-US",
      lang,
      logo: (w?.logoOnPosts as LogoPlace) ?? "corner",
      tone: kit?.tone ?? "",
    },
    shopPrices: (await productsRepo.list(s)).map((p) => (p.priceKnown === false || !(Number(p.price) > 0) ? null : Number(p.price))),
    colors: colors.length ? colors : [w?.color || "#3d5a80"],
    logoKey: logo && logo.status === "ready" ? logo.storageKey : null,
    products,
    usedMediaIds: new Set(((await postsRepo.media(s, [postId])).get(postId) ?? []).map((m) => m.id)),
    image: (r.image as PostImage | null)?.design ? { design: (r.image as PostImage).design as StillDesign, productId: r.productId ?? null } : null,
  };
}

/* ---------- plates ---------- */

const isMotionOf = (m: unknown) => (isMotion(m) ? m : "zoom_in");
/** (A8.5 review) A drawn look's product is at most this share of the plate's width (≈ 62 % of the frame). */
const LOOK_MAX_WIDTH = 0.5;
/** (A8.5 fix 1) A product wider than this (height/width) is "wide": it may use the product zone's whole width under a
 *  gentler camera. The owner's photo (a full photo or close-up) gets the same gentle camera. */
export const WIDE_ASPECT = 0.6;
/** (A8.5 fix 1) A photo backdrop at least this light stays visible inside clear glass (see the dark-set rule). */
export const GLASS_LIGHT_BACKDROP = 0.7;
/** How far a gentle camera lets the product grow (and so how much of the zone it may fill at rest). */
export const GENTLE_GROW = 1.06;
/** The camera strength (cameraMove) that grows the product by at most GENTLE_GROW. */
export const GENTLE_K = (GENTLE_GROW - 1) / (MAX_GROW * 0.985 - 1);

/** A light colourless product on a light wall melts into it (the still system's palette check, ai/stills.ts). */
function clashFree(pl: Palette, f: ProductLookFacts | null, an: StillAnalysis): boolean {
  const wall = (luminance(hexToRgb(pl.wall[0])) + luminance(hexToRgb(pl.wall[1]))) / 2;
  return !(an.profile.transparency.value !== "clear" && !!f && f.lightness >= 0.7 && f.saturation < 0.3 && wall > 0.7);
}

type Plate = { scene: VideoScene; c: Composed; kind: "scene" | "framed" | "card"; sceneId: string | null; layers: PlateLayers | null; haze?: Buffer | null; gain?: Gain | null; palette?: Palette | null; design?: VideoPlate; gentle?: boolean };

const px = (f: { x: number; y: number; w: number; h: number }, W: number, H: number): Box => ({ x: Math.round(f.x * W), y: Math.round(f.y * H), w: Math.round(f.w * W), h: Math.round(f.h * H) });

/** The video's size for a ratio ("9:16" → 1080×1920 with long = 1920). */
export function videoSize(ratio: string, long = 1920): { width: number; height: number } {
  const [a, b] = ratio.split(":").map(Number);
  const v = a > 0 && b > 0 ? a / b : 9 / 16;
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  return v >= 1 ? { width: even(long), height: even(long / v) } : { width: even(long * v), height: even(long) };
}

/* ---------- the render ---------- */

/** `fresh`: (A8 re-test) a new video ("New video", "Make video"): other scenes and (unless the person chose one) other
 *  music than the last video's. Otherwise a re-render (subtitles, text style, edited words) keeps the last video's
 *  scenes, crops and track. `onWait`: the render waits for another one (true) or holds the render step (false). */
export type MakeVideoOptions = { via?: "ai" | "autopilot" | "telegram" | "web"; progress?: (pct: number) => Promise<void>; fresh?: boolean; onWait?: (waiting: boolean) => Promise<void> };

/** Renders the post's video from its storyboard, saves it on the video project and returns it. */
export async function makePostVideo(rt: VideoRuntime, ref: CallRef, postId: string, o: MakeVideoOptions = {}): Promise<VideoOutput> {
  const progress = o.progress ?? (async () => {});
  const store = rt.videos.store;
  const l = await withWorkspace(rt.db, ref.workspaceId, (s) => load(s, postId));
  // (A8 re-test) only a new video rotates; a re-render keeps the last video's look (its seed, scenes and track)
  const last = l.info.output ?? null;
  const fresh = o.fresh === true || !last;
  const attempt = fresh ? (l.info.attempt ?? 0) + 1 : Math.max(1, l.info.attempt ?? 1);
  const ratio = videoRatios(l.platforms)[0];
  const { width: W, height: H } = videoSize(ratio, rt.videos.long);
  const PW = Math.round((W * PLATE_SCALE) / 2) * 2, PH = Math.round((H * PLATE_SCALE) / 2) * 2;
  const style = styleFor(l.ws.market, l.ws.lang);
  const brandColour = l.colors[0] ?? l.ws.color;

  // the cut-outs (made once per photo, cached; the owner's choice wins), then the plates
  const cutouts = new Map<string, { png: Buffer | null; photo: Buffer | null; raw?: Buffer | null }>();
  for (const p of l.products.values()) {
    if (!p.photo) {
      cutouts.set(p.id, { png: null, photo: null });
      continue;
    }
    const raw = await store.get(p.photo.key);
    if (!raw) {
      cutouts.set(p.id, { png: null, photo: null });
      continue;
    }
    const prepared = await photoForCutout(raw);
    let png: Buffer | null = null;
    let rawCut: Buffer | null = null;
    if (p.photo.choice !== "framed") {
      const got = await ensurePhotoCutout(rt, ref, p.photo.id, { make: true }).catch(() => null);
      if (got?.cutout && cutoutUse(got.choice, got.cutout.edges).use === "cutout") {
        const row = await withWorkspace(rt.db, ref.workspaceId, (s) => mediaRepo.get(s, got.cutout!.mediaId));
        png = row ? await store.get(row.storageKey) : null;
        rawCut = png;
        // (A8.5) cut-outs cached before the mask cleaning get it now (a solid inside, no watermark showing through)
        if (png) png = await cleanCutout(png).catch(() => png);
      }
    }
    cutouts.set(p.id, { png, photo: prepared.jpeg, raw: rawCut });
  }
  await progress(15);

  // (A8 fix) the zones from the platforms' safe areas; the product big and centred
  const zones = videoZones(safeArea(l.platforms));
  const tpl = templateOf(l.template);
  const productBox = px(plateProduct(zones), PW, PH);
  // (A8 fix) the scenes: not the workspace's last videos' (no same scene twice in a row, another template's last
  // video's either), nor its recent images', while others fit; Lookbook puts each look on its own scene
  const recent = await withWorkspace(rt.db, ref.workspaceId, async (s) => ({
    images: (await postsRepo.recentImageScenes(s, 20)).map((x) => x.sceneId),
    videos: await automationRepo.recentVideos(s, 6, postId),
  })).catch(() => ({ images: [] as string[], videos: [] as Awaited<ReturnType<typeof automationRepo.recentVideos>> }));

  // (A8.5 fix 1) one design system with the post's images (ai/stills.ts, rules/still-design.ts, rules/presentation.ts):
  // the same analysis per product (code measures; the vision call may add material, finish and presentation ideas on
  // a new video), the same presentation types, looks, built sets, relight, mask clean-up and same-product QA
  const keptLook = !fresh ? last?.look ?? null : null;
  const keptId = keptLook ? parseLookId(keptLook.id) : null;
  const analyses = new Map<string, StillAnalysis>();
  const qualityOf = new Map<string, PhotoQuality>();
  const vision = fresh && rt.images.analysis && rt.images.analysis.name !== "code" ? { provider: rt.images.analysis, ref } : null;
  for (const [id, c] of cutouts) {
    if (!c.photo) continue;
    const p = l.products.get(id);
    const an = await analyseStill({
      photo: c.photo, cutout: c.png, rawMask: c.raw ?? null, edgesDecided: true, analysis: vision,
      business: { name: p?.name ?? null, category: l.ws.category, words: p?.words ?? "", lang: l.ws.lang, priceValue: p?.price ?? null, shopPrices: l.shopPrices, tone: l.ws.tone },
    });
    analyses.set(id, an);
    if (c.png) {
      const q = await photoQuality(c.photo, c.raw ?? c.png, an.facts?.view ?? null).catch(() => null);
      if (q) qualityOf.set(id, q);
    }
  }
  const hookId = l.scenes.find((x) => analyses.has(x.productId))?.productId ?? l.scenes.find((x) => x.productId)?.productId ?? "";
  const hookAn = analyses.get(hookId) ?? null;
  const hookFacts = hookAn?.facts ?? null;
  const hookWords = l.products.get(hookId)?.words ?? "";
  const materialWords = languageFacts(l.ws.lang as LanguageCode)?.materialWords ?? {};
  // the two records: the product's visual profile (measured; words only where pixels can't tell) and the business
  const profile = hookAn?.profile ?? visualProfile(null, { quality: null, words: hookWords, materialWords });
  const business: BusinessInfo = hookAn?.business ?? businessInfo({ price: l.products.get(hookId)?.price ?? null, shopPrices: l.shopPrices, tone: l.ws.tone, category: l.ws.category });
  // one campaign: a new post's first video takes the look (and presentation) of the post's image of the same product
  const campaign = fresh && attempt === 1 && l.image && l.image.productId === hookId ? l.image.design : null;
  const season = seasonFor(l.date, l.ws.country);
  const scored = hookAn?.maskOk && cutouts.get(hookId)?.png ? await scoreScenes(rt.images.library, hookFacts, { category: business.category, season }) : [];
  const avoidScenes = [...new Set([...(last?.sceneIds ?? []), ...recent.videos.flatMap((v) => v.sceneIds), ...recent.images])];
  const bestScene = scored.find((s) => s.score >= SCENE_FIT_MIN && !avoidScenes.includes(s.entry.id)) ?? null;
  const ctxOf = (id: string): PresentationContext | null => {
    const an = analyses.get(id);
    if (!an) return null;
    const m = an.measure;
    const box = m?.box ?? { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };
    const size = m?.resolution ?? { width: 1000, height: 1000 };
    return { maskOk: !!cutouts.get(id)?.png && an.maskOk, productPx: Math.round(Math.min(box.w * size.width, box.h * size.height)), sharpness: m?.quality.sharpness ?? 0, view: an.facts?.view ?? null, bestScene: id === hookId ? bestScene?.score ?? null : null, sceneMin: SCENE_FIT_MIN, flat: flatItem(business.category, an.facts?.view ?? null, an.facts?.aspect ?? null), boxMax: m ? Math.max(box.w, box.h) : 1 };
  };
  const hookCtx = ctxOf(hookId);
  const presentation: PresentationPick | null = hookCtx
    ? pickPresentation({
        suggestions: hookAn?.interpretation.presentations ?? [],
        category: business.category,
        ctx: hookCtx,
        seed: hashSeed(`${hookId}:${postId}:${attempt}:presentation`),
        recent: [fresh ? (last?.look?.presentation?.type ?? null) : null, ...recent.videos.map((v) => v.presentation)],
        kept: (keptLook?.presentation?.type as Presentation | undefined) ?? null,
        chosen: (campaign?.presentation?.type as Presentation | undefined) ?? null,
      })
    : null;
  const pres: Presentation = presentation?.type ?? "studio";
  // (A8.5) the look: from the hook product's measured profile, the business, the storyboard's suggested style (AI
  // suggests, code decides), the presentation (lifestyle needs a room-like look); seeded by product + post + attempt;
  // a re-render keeps it; "New video" and the workspace's recent videos rotate it; the image's look for one campaign
  const clear = profile.transparency.value === "clear";
  const avoided = avoidFamilies(hookFacts, { clear, backdrop: hookAn?.measure?.backdrop ?? null });
  // (A8.5 fix 1) clear glass photographed on a light backdrop keeps that backdrop inside the glass: on a dark set it
  // reads as white specks and a milky cap (the v5 perfume on luxe dark), so a video puts it on a light set
  if (clear && (hookAn?.measure?.backdrop ?? 0) >= GLASS_LIGHT_BACKDROP) {
    avoided.avoid.push(...DARK_SET_FAMILIES);
    avoided.why.push(`clear glass shot on a light backdrop (${hookAn!.measure!.backdrop}) avoids dark sets`);
  }
  const fits = familiesFor(pres);
  const presAvoid = (Object.keys(LOOKS) as LookFamily[]).filter((f) => (fits !== "any" && !fits.includes(f)) || (pres === "flat_lay" && f === "photo_scene"));
  const campaignId = campaign ? parseLookId(campaign.look.id) : null;
  const pick = keptId
    ? { id: keptLook!.id, family: keptId.family, variant: keptId.variant, why: ["kept: a re-render keeps the video's look"] }
    : campaignId
      ? { id: campaign!.look.id, family: campaignId.family, variant: campaignId.variant, why: [`the post's image look (${campaign!.look.name}): image and video as one campaign`] }
      : pickLook({
          product: hookFacts,
          materials: profile.materials.value === "unknown" ? [] : profile.materials.value,
          category: business.category,
          tone: business.tone,
          tier: business.priceTier,
          suggested: l.info.storyboard?.style ?? (bestScene && bestScene.score >= 0.8 ? "photo_scene" : null),
          photoScenes: !!bestScene && pres !== "flat_lay",
          seed: hashSeed(`${hookId || "none"}:${postId}:${attempt}`),
          recent: [last?.look?.id, l.info.used?.look?.id, ...recent.videos.map((v) => v.look)],
          avoid: [...avoided.avoid, ...presAvoid],
        });
  let family: LookFamily = pick.family;
  const why = [...(presentation && !keptId ? presentation.why.map((x) => `presentation: ${x}`) : []), ...pick.why, ...(keptId || campaignId ? [] : avoided.why)];
  // a photo-scene look needs a library scene that scores for this product; else its drawn stand-in
  const drawnFamily = (f: LookFamily): DrawnFamily => (f === "photo_scene" ? (hookFacts && hookFacts.lightness < 0.45 ? "clean_minimal" : "fresh_daylight") : f);
  if (family === "photo_scene" && !bestScene) {
    family = drawnFamily(family);
    // a new video never repeats the last video's drawn stand-in (with no library scenes, e.g. the image engine off, the
    // stand-in was the same every time and "New video" looked unchanged)
    const lastFamily = parseLookId(last?.look?.id)?.family;
    if (fresh && lastFamily === family) family = family === "clean_minimal" ? "fresh_daylight" : "clean_minimal";
    why.push(`no library scene scores ≥ ${SCENE_FIT_MIN} (best ${scored[0]?.score ?? "none"}): a drawn ${family} set`);
  }
  const drawn = true;
  // (A8.5 layer 2) the parameters inside the style's ranges, seeded per product + post (a re-render keeps them): the
  // video's (camera, transitions, type) and the still system's (light, shadows, reflection) for the plates
  let params: LookParams = (keptId && keptLook?.params) || lookParams(family, hashSeed(`${hookId || "none"}:${postId}:${attempt}:params`), { quality: qualityOf.get(hookId) ?? null, facts: hookFacts });
  const rig = () => ({ x: params.lightX, intensity: params.light });
  let spec = LOOKS[family];
  let lookType = STYLE_RULES[family].types[params.type] ?? spec.type;
  const layered = rt.videos.renderer.name === "remotion";
  const plates: Plate[] = [];
  const productOrder = [...new Set(l.scenes.map((x) => x.productId).filter(Boolean))];
  const variantOf = (productId: string, fam: LookFamily = family) => {
    const options = variantsFor(fam, analyses.get(productId)?.facts?.view);
    const base = options.includes(pick.variant) ? options.indexOf(pick.variant) : 0;
    const k = tpl.words === "side" ? Math.max(0, productOrder.indexOf(productId)) : 0;
    return options[(base + k) % options.length] ?? pick.variant;
  };
  // the product as big as the style allows: the closest camera frame (its strength) must keep it in its zone
  const peak = MAX_GROW * 0.985;
  const zp = zones.product;
  const zoneAt = (grow: number): Box => px(toPlate(REST, { x: zp.x + (zp.w * (1 - 1 / grow)) / 2, y: zp.y + (zp.h * (1 - 1 / grow)) / 2, w: zp.w / grow, h: zp.h / grow }), PW, PH);
  // (A8.5 fix 1) a wide product (sunglasses, a bag on its side) and the owner's photo get a gentler camera (it grows
  // at most GENTLE_GROW), so they may fill the product zone's width: never tiny
  const room = zoneAt(GENTLE_GROW);
  const wideOf = (id: string) => (analyses.get(id)?.facts?.aspect ?? 1) < WIDE_ASPECT;
  const zoneFor = (id: string): Box => {
    if (wideOf(id)) return room;
    const scale = Math.max(1, Math.min(params.scale, peak / (1 + (peak - 1) * blockCamera("detail", params.camera))));
    const grown: Box = { x: Math.round(productBox.x + (productBox.w * (1 - scale)) / 2), y: Math.round(productBox.y + productBox.h * (1 - scale)), w: Math.round(productBox.w * scale), h: Math.round(productBox.h * scale) };
    // (A8.5 review) breathing room: an upright product is no wider than LOOK_MAX_WIDTH of the plate
    const maxW = Math.round(PW * LOOK_MAX_WIDTH);
    return grown.w > maxW ? { ...grown, x: Math.round(grown.x + (grown.w - maxW) / 2), w: maxW } : grown;
  };
  // the set per product: kept (re-render), the image's (one campaign), the presentation's (flat lay: the family's
  // top-down surface; lifestyle: a room-like set), else one by seed avoiding the workspace's recent sets; Lookbook
  // gives each product its own
  const usedSets: string[] = [];
  const recentSets = [...recent.images.map((x) => (x.startsWith("look:") ? x.split(":")[3] ?? "" : x)), ...recent.videos.flatMap((v) => v.sceneIds)];
  const setFor = (id: string, df: DrawnFamily, p: Presentation, switched: boolean): StillSet | null => {
    const view = analyses.get(id)?.facts?.view ?? null;
    if (id === hookId && !switched) {
      const keptSet = keptLook?.set ? stillSet(keptLook.set) : campaign?.set && campaign.look.family === family ? stillSet(campaign.set) : null;
      if (keptSet && keptSet.family === df) return keptSet;
    }
    if (p === "flat_lay") return FLAT_SETS[df];
    if (p === "lifestyle") {
      const life = (LIFESTYLE_SETS[df] ?? []).map((x) => stillSet(x)).filter((x): x is StillSet => !!x);
      const fresh2 = life.filter((x) => !usedSets.includes(x.id) && !recentSets.includes(x.id));
      if (life.length) return (fresh2.length ? fresh2 : life)[hashSeed(`${id}:${postId}:${attempt}:set`) % (fresh2.length || life.length)];
    }
    return pickSet(df, hashSeed(`${id}:${postId}:${attempt}:set`), view, [...usedSets, ...recentSets]);
  };
  // each product's presentation: the hook's when its own photo can carry it, else the best valid one
  const presFor = (id: string): Presentation => {
    if (id === hookId) return pres;
    const c = ctxOf(id);
    if (!c) return "full_photo";
    return presentationValid(pres, c).ok ? pres : c.maskOk ? "studio" : "full_photo";
  };
  const makePlates = async (fam: LookFamily, switched: boolean): Promise<{ melted: boolean; failed: string[] }> => {
    plates.length = 0;
    usedSets.length = 0;
    const df = drawnFamily(fam);
    const byProduct = new Map<string, VideoPlate>();
    const failed: string[] = [];
    for (const [i, scene] of l.scenes.entries()) {
      const got = cutouts.get(scene.productId);
      const variant = variantOf(scene.productId, fam);
      const f = analyses.get(scene.productId)?.facts ?? null;
      let palette = lookPalette(fam === "photo_scene" ? "clean_minimal" : fam, variant, f, brandColour);
      const an = analyses.get(scene.productId);
      if (got?.photo && an) {
        let vp = byProduct.get(scene.productId);
        if (!vp) {
          const p = presFor(scene.productId);
          const set = fam === "photo_scene" ? null : setFor(scene.productId, df, p, switched);
          if (set) usedSets.push(set.id);
          // a light colourless product never stands on a light wall (the still system's palette check)
          if (!keptId && !campaignId && !clashFree(palette, f, an)) {
            for (let v = 0; v < LOOKS[df].variants.length; v++) {
              const alt = lookPalette(df, v, f, brandColour);
              if (clashFree(alt, f, an)) { why.push(`variant ${variant} of ${df} clashes with this photo (wall tone): variant ${v}`); palette = alt; break; }
            }
          }
          const stillP: StillParams = (scene.productId === hookId && keptLook?.still ? (keptLook.still as unknown as StillParams) : null) ?? stillParams(fam, hashSeed(`${scene.productId}:${postId}:${attempt}:still`), { facts: f, quality: an.measure?.quality ?? null, surface: set?.surface ?? null });
          const background = fam === "photo_scene" && bestScene && scene.productId === hookId ? { png: readFileSync(bestScene.entry.file), surface: bestScene.entry.surface ?? null, lightX: bestScene.entry.light === "left" ? 0.2 : bestScene.entry.light === "right" ? 0.8 : null } : null;
          vp = await videoPlate({
            width: PW, height: PH, zone: zoneFor(scene.productId), room, photo: got.photo, cutout: got.png, an, family: df, palette, params: stillP, set, presentation: p,
            seed: hashSeed(`${scene.productId}:${variant}:${postId}:${attempt}`), layers: layered, background, canMelt: !switched && !keptId && !campaignId,
          });
          if (vp.melted) return { melted: true, failed };
          if (!vp.qa.ok) failed.push(...vp.qa.checks.filter((x) => !x.ok && x.hard).map((x) => `${scene.productId.slice(0, 8)} ${x.id}`));
          why.push(...vp.why.map((x) => `${l.products.get(scene.productId)?.name ?? "product"}: ${x}`));
          byProduct.set(scene.productId, vp);
          stillOf.set(scene.productId, stillP);
        }
        const relit = vp.presentation === "studio" || vp.presentation === "flat_lay" || vp.presentation === "lifestyle";
        plates.push({ scene, c: vp.c, kind: relit ? "scene" : "framed", sceneId: background0(vp), layers: vp.split ? { back: vp.split.back, front: vp.split.front, horizon: 0 } : null, palette, design: vp, gentle: !relit || wideOf(scene.productId) });
        continue;
      }
      // no product photo: a brand card in the look (its shape, the brand's line)
      const panel = px(toPlate(REST, { x: zones.product.x, y: zones.product.y + zones.product.h * 0.12, w: zones.product.w, h: zones.product.h * 0.76 }), PW, PH);
      plates.push({ scene, c: await composeLookCard({ family: df, variant, palette, width: PW, height: PH, seed: hashSeed(`${postId}:${attempt}:${i}`), panel, rig: rig(), card: CARD_DESIGN[fam] }), kind: "card", sceneId: null, layers: null, palette });
    }
    return { melted: false, failed };
  };
  const stillOf = new Map<string, StillParams>();
  const background0 = (vp: VideoPlate) => (vp.set ? `look:${family}:${pick.variant}:${vp.set}:${vp.presentation}` : null);
  let made = await makePlates(family, false);
  let qaTries = 0;
  if (made.melted) {
    // the product melts into the set (its outline barely differs from what's around it): a contrasting look for the
    // whole video, once (the still system's rule)
    qaTries++;
    const from = family;
    family = contrastFamily(hookFacts ?? { lightness: 0.5 }, drawnFamily(family), clear);
    why.push(`the product melts into the ${from} set: a contrasting look (${family})`);
    params = lookParams(family, hashSeed(`${hookId || "none"}:${postId}:${attempt}:params`), { quality: qualityOf.get(hookId) ?? null, facts: hookFacts });
    spec = LOOKS[family];
    lookType = STYLE_RULES[family].types[params.type] ?? spec.type;
    made = await makePlates(family, true);
  }
  const madeFloor = false;
  const hookPlate = plates.find((p) => p.scene.productId === hookId)?.design ?? null;
  const kind: VideoOutput["kind"] = plates.every((p) => p.kind === "card") ? "card" : plates.some((p) => p.kind === "scene") ? "scene" : "framed";
  const designs = videoDesigns(plates.map((p) => p.design?.presentation ?? null));
  const words = kind === "card" && l.scenes.every((x) => !x.productId);
  await progress(30);

  // the music: the person's pick, else (a re-render) the last video's track, else a track for the storyboard's mood
  // (not this post's last nor the workspace's last two videos'), at one loudness, ducked under the words
  const mood = l.info.storyboard?.mood ?? tpl.mood;
  const chosen = l.info.musicBy === "owner" ? rt.videos.music.find((t) => t.title === l.selectedTrack) : undefined;
  const kept = !fresh && last?.trackId ? rt.videos.music.find((t) => t.id === last.trackId) : undefined;
  // (A8 re-test 3) a new video moves away from the video on the post too, not only from the last candidate's track
  const track = chosen ?? kept ?? pickTrack(rt.videos.music, mood, hashSeed(`${postId}:${attempt}`), [...tracksToAvoid(l.info), ...recent.videos.slice(0, 2).map((v) => v.track)]);
  // (A8.5) a drawn look joins its scenes its own way (a calm fade, a quick zoom, a slide); the hook keeps its entry
  // (A8.5 layer 3) the scene blocks (hero, reveal, detail, ambient, cta): each block's moves inside the style's
  const blocks = blocksFor(tpl.key, l.scenes.length, plates.map((p) => p.kind !== "card"));
  const { clips, total } = drawn
    ? timeline(l.scenes.map((x, i) => ({ ...x, motion: blockMotion(blocks[i], family, isMotionOf(x.motion)), ...(i === 0 || x.transition === "Cut" ? {} : { transition: TRANSITION_LABEL[params.transition] }) })), params.transitionSec)
    : timeline(l.scenes);
  // (A8.5 fix 1) never two half products on screen: a slide between two product scenes becomes a dissolve, and a
  // dissolve or zoom between two scenes of the same plate becomes a dissolve on a matched camera (below)
  for (const [i, c] of clips.entries()) {
    if (i === 0) continue;
    const a = plates[i - 1], b = plates[i];
    c.transition = productTransition(c.transition, a.kind !== "card", b.kind !== "card");
    if (a.c === b.c && c.transition !== "cut") c.transition = "fade";
  }
  let music: Buffer | null = null;
  if (track) {
    const len = await trackSeconds(track).catch(() => 0);
    const offset = len > total + 4 ? Math.min(len - total - 1, (hashSeed(`${postId}:${attempt}:music`) % 20)) : 0;
    music = await prepareMusic(track.file, total, clips.filter((c) => l.scenes[c.index]?.text.trim()).map((c) => c.start), offset).catch(() => null);
  }
  await progress(35);

  // the renderer's input: plates (and their layers), camera moves, words, brand
  const logoPng = l.ws.logo !== "never" && l.logoKey ? await store.get(l.logoKey) : null;
  const priceText = (id: string) => {
    const p = l.products.get(id);
    return p?.price != null ? formatMoney(p.price, { currency: l.ws.currency, locale: l.ws.locale }) : null;
  };
  const productFrac = plateProduct(zones);
  const probes: FrameProbe[] = [];
  const moves: [CamWindow, CamWindow][] = [];
  const scenes: RenderScene[] = clips.map((c, i) => {
    const p = plates[i];
    // (A8.5 fix 1) a wide product or the owner's photo: a gentle camera (it fills more of the zone at rest)
    const strength = Math.min(drawn ? blockCamera(blocks[i], params.camera) : 1, p.gentle ? GENTLE_K : 1);
    let move = cameraMove(c.motion, productFrac, zones, strength);
    // the same plate dissolving into itself: the new scene's camera starts where the last one ends (no ghost)
    if (i > 0 && plates[i - 1].c === p.c && c.transition === "fade" && c.enter > 0) move = matchedMove(moves[i - 1], move);
    moves.push(move);
    if (p.c.product && p.c.reference) {
      const m = checkMoment(c, move, VIDEO_FPS);
      probes.push({ time: m.time, window: m.window, plateWidth: PW, plateHeight: PH, box: p.c.product, reference: { data: p.c.reference.data, width: p.c.reference.width, height: p.c.reference.height, channels: 4 }, ...(p.gain ? { gain: p.gain } : {}) });
    }
    // (A8 re-test) look numbers only when the looks are different products (one product's scenes are not "looks")
    const look = tpl.words === "side" && i > 0 && i < clips.length - 1 && new Set(l.scenes.map((x) => x.productId).filter(Boolean)).size > 1 ? i : undefined;
    return {
      plate: p.c.jpeg,
      plateWidth: PW,
      plateHeight: PH,
      start: c.start,
      end: c.end,
      enter: c.enter,
      out: c.out,
      transition: c.transition,
      motion: c.motion,
      move,
      curve: curveOf(c.motion),
      // the wall and the floor + product move apart (Remotion); a still scene has no depth to show
      // (A8.5 fix 1) a built set's stand is part of the set: the set moves with the product (no parallax) and the
      // look's ambient motion plays between them
      layers: p.layers && (p.design || c.motion !== "still") ? { back: p.layers.back, front: p.layers.front, backMove: p.design ? move : backMove(move, c.motion), haze: p.haze ?? null } : null,
      layout: p.kind === "card" ? "card" : "product",
      ...(look ? { look } : {}),
      // the price has its own label: a line that already ends with it (the simple storyboard's "Name · $24") drops it
      text: withoutPrice(p.scene.text, p.scene.price ? priceText(p.scene.productId) : null),
      sub: l.subtitles ? subtitleOf(p.scene) : "",
      price: p.scene.price ? priceText(p.scene.productId) : null,
    };
  });
  // (A8 re-test 2) a product scene's headline is ONE short line: measured with the market's font, as large as fits
  // (cap height HEADLINE_CAP.max down to .min of the frame), else shortened by whole words or the product's name
  const rule = headlineRule(l.ws.lang);
  const brand = { name: l.ws.name, initials: l.ws.initials, colors: l.colors, logo: logoPng, showLogo: l.ws.logo !== "never", displayFont: style.font, textFont: style.font, rtl: !!style.rtl };
  // (A8.5) the look's type: its fonts for Latin-script words (else the market font), its colours, its ambient motion
  const hookPalette = plates.find((p) => p.palette)?.palette ?? null;
  const label = hookPalette ? labelColours(hookPalette.accent) : null;
  const hookVariant = LOOKS[family].variants[variantOf(hookId)] ?? LOOKS[family].variants[0];
  const look: RenderLook | null = drawn && hookPalette && label
    ? { family, type: lookType, accent: hookPalette.accent, light: hookPalette.light, priceFill: label.fill, priceInk: label.ink, ambient: { kind: hookVariant.ambient, seed: hashSeed(`${postId}:${attempt}:ambient`), sweep: hookVariant.light.sweep, haze: hookVariant.light.haze > 0 }, calm: params.camera < 0.8 }
    : null;
  let minContrast: number | null = null;
  for (const [i, s] of scenes.entries()) {
    const p = plates[i];
    s.latin = latinOnly(`${s.text} ${s.sub} ${s.price ?? ""}`);
    if (look && p.palette) {
      // the headline close above the product; the inks measured on this scene's own background (the plate under the
      // camera at rest), with a scrim only when the background alone can't give MIN_CONTRAST
      if (s.layout === "product" && p.c.product) s.headline = headlineNear(zones, s.move, { x: p.c.product.x / PW, y: p.c.product.y / PH, w: p.c.product.w / PW, h: p.c.product.h / PH });
      const at = (z: { x: number; y: number; w: number; h: number }) => px(toPlate(REST, z), PW, PH);
      const headBack = await backStats(p.c.jpeg, at(s.headline ?? zones.headline));
      const rowBack = await backStats(p.c.jpeg, at(zones.price));
      const metal = lookType.fill === "metal";
      const head = readableInk(headBack, metal ? p.palette.accent : p.palette.ink, undefined, metal);
      const row = readableInk(rowBack, s.price && lookType.price === "plain" && metal ? p.palette.accent : p.palette.inkSoft, undefined, !!(s.price && lookType.price === "plain" && metal));
      const asInk = (r: ReturnType<typeof readableInk>): Ink => ({ colour: r.ink, scrim: r.scrim, contrast: r.contrast });
      s.ink = { head: asInk(head), row: asInk(row) };
      const used = [s.text.trim() ? head.contrast : Infinity, s.price || s.sub.trim() ? row.contrast : Infinity];
      for (const c of used) if (Number.isFinite(c)) minContrast = minContrast == null ? c : Math.min(minContrast, c);
    }
  }
  // (A8.5) a look's letter spacing gives way before a headline would be cut: the widest spacing at which every
  // product headline (and the cover's name) fits whole on one line, else none. (A8.5 fix 1) and big enough: the widest
  // at which each also reaches HEADLINE_TARGET (a phone reads it), else the widest at which all are whole
  if (look && look.type.tracking > 0) {
    const heads = scenes.flatMap((s) => (s.layout === "product" && s.text.trim() && s.latin ? [{ text: s.text, zone: s.headline ?? zones.headline, badge: !!(s.look || s.tip) }] : []));
    const coverName0 = l.products.get(l.scenes[0]?.productId ?? "")?.name;
    if (coverName0 && scenes[0]?.layout === "product" && latinOnly(coverName0)) heads.push({ text: coverName0, zone: scenes[0].headline ?? zones.headline, badge: false });
    const base = look.type.tracking;
    let wholeAt: number | null = null;
    let chosen: number | null = null;
    for (const t of [base, base * 0.6, base * 0.3, 0]) {
      look.type = { ...look.type, tracking: t };
      const font = await lookHeadlineFont(look, brand, true);
      let whole = true, big = true;
      for (const h of heads) {
        const f = await fitHeadline(h.text, { width: W, height: H, zone: h.zone, side: tpl.words === "side", badge: h.badge, weak: rule.weak, ...font });
        if (f.text.trim() !== h.text.trim()) { whole = false; break; }
        if ((f.size * f.cap) / H < HEADLINE_TARGET - 1e-4) big = false;
      }
      if (whole && wholeAt == null) wholeAt = t;
      if (whole && big) { chosen = t; break; }
    }
    look.type = { ...look.type, tracking: chosen ?? wholeAt ?? 0 };
  }
  // (A8 re-test 2) a product scene's headline is ONE short line: measured with the font it is drawn in, as large as
  // fits (cap height HEADLINE_CAP.max down to .min of the frame), else shortened by whole words or the product's name
  for (const [i, s] of scenes.entries()) {
    if (s.layout !== "product" || !s.text.trim()) continue;
    const font = await lookHeadlineFont(look, brand, !!s.latin);
    const f = await fitHeadline(s.text, { width: W, height: H, zone: s.headline ?? zones.headline, side: tpl.words === "side", badge: !!(s.look || s.tip), fallback: l.products.get(l.scenes[i]?.productId ?? "")?.name ?? "", weak: rule.weak, ...font });
    s.text = f.text;
    s.size = f.size;
  }
  const input: RenderInput = {
    width: W,
    height: H,
    fps: VIDEO_FPS,
    seconds: total,
    scenes,
    brand,
    textStyle: l.textStyle,
    subtitles: l.subtitles,
    template: tpl.key,
    words: tpl.words,
    music,
    zones: zones as unknown as RenderInput["zones"],
    look,
  };

  // render (metered, one at a time), check, and fall back
  const result = await underRenderLock(async () => {
    const engine = rt.videos;
    const estimate = Math.round((engine.prices.renderUsd + (10 / 60) * engine.prices.cpuUsdPerHour) * 1e6);
    const reservation = await rt.meter.reserve(ref, "video.render", engine.renderer.name, engine.renderer.name, Math.max(1, estimate));
    let renderMs = 0;
    try {
      const onProgress = (share: number) => void progress(Math.round(35 + share * 45)).catch(() => {});
      const run = async (r: VideoRenderer) => {
        const t0 = Date.now();
        try {
          return await r.render(input, onProgress);
        } finally {
          renderMs += Date.now() - t0;
        }
      };
      let fallback: VideoFallback | null = engine.off ? "remotion_off" : null;
      let used: VideoRenderer = engine.renderer;
      let out;
      try {
        out = await run(engine.renderer);
      } catch (e) {
        if (!(e instanceof RenderError) || !engine.fallback) throw e;
        fallback = "remotion_failed";
        used = engine.fallback;
        out = await run(engine.fallback);
      }
      await progress(85);
      let check = await engine.check(out.mp4, probes, { width: W, height: H });
      if (check.status === "fail" && engine.fallback && used !== engine.fallback) {
        // the main renderer changed the product's look: never use it; the simple renderer instead
        fallback = "check_failed";
        used = engine.fallback;
        out = await run(engine.fallback);
        check = await engine.check(out.mp4, probes, { width: W, height: H });
      }
      const costMicros = Math.ceil((engine.prices.renderUsd + (renderMs / 3_600_000) * engine.prices.cpuUsdPerHour) * 1e6);
      await rt.meter.record(ref, reservation, used.name, { ...NO_USAGE, renders: 1, costMicros });
      return { out, check, fallback, renderer: used.name as RendererName, renderMs, costMicros };
    } catch (e) {
      await rt.meter.release(ref, reservation).catch(() => {});
      if (e instanceof RenderError) throw new AiError("unavailable", "The video couldn't be made right now. Try again in a minute.", { retryable: true, detail: e.message.slice(0, 200) });
      throw e;
    }
  }, rt.videos, o.onWait);
  await progress(90);

  // what the file really is (a real renderer's output is probed), the cover and the platform checks
  let facts = { seconds: result.out.seconds, width: result.out.width, height: result.out.height };
  if (!result.out.fake) {
    const dir = await mkdtemp(join(tmpdir(), "cb-vid-"));
    try {
      const f = join(dir, "v.mp4");
      await writeFile(f, result.out.mp4);
      const info = await probe(f);
      facts = { seconds: info.seconds || facts.seconds, width: info.width || facts.width, height: info.height || facts.height };
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
  // (A8 fix) the cover: the hook scene, framed as its push-in ends, with the product's name and price written by code
  const hook = scenes[0];
  const hookProduct = l.products.get(l.scenes[0]?.productId ?? "");
  const coverText = shortHeadline(hookProduct?.name ?? (l.scenes[0]?.text || l.title), rule.max, "", rule.weak);
  const coverLatin = latinOnly(coverText);
  const coverName = hook.layout === "product" ? await fitHeadline(coverText, { width: W, height: H, zone: hook.headline ?? zones.headline, side: tpl.words === "side", weak: rule.weak, ...(await lookHeadlineFont(look, brand, coverLatin)) }) : null;
  const cover = await coverImage({
    plate: hook.plate, plateWidth: PW, plateHeight: PH, window: windowAt(hook.move, 0.85, hook.curve), width: W, height: H, zones,
    name: coverName?.text ?? hookProduct?.name ?? (l.scenes[0]?.text || l.title), price: hookProduct ? priceText(hookProduct.id) : null, textStyle: l.textStyle, brand, layout: hook.layout, words: tpl.words, ...(coverName ? { size: coverName.size } : {}),
    style: look, ink: hook.ink ?? null, headline: hook.headline ?? null, latin: coverLatin,
  });
  const bytes = result.out.mp4.length;
  const checks = videoChecks(l.platforms, { ...facts, bytes });
  const videoId = uuidv7(), coverId = uuidv7();
  const videoKey = storageKeys.media(ref.workspaceId, videoId, "mp4");
  const coverKey = storageKeys.media(ref.workspaceId, coverId, "jpg");
  await store.put(videoKey, result.out.mp4, "video/mp4");
  await store.put(coverKey, cover, "image/jpeg");
  const storyboard = l.info.storyboard ?? null;
  const output: VideoOutput = {
    mediaId: videoId,
    coverMediaId: coverId,
    seconds: Math.round(facts.seconds * 100) / 100,
    width: facts.width,
    height: facts.height,
    bytes,
    renderer: result.renderer,
    fallback: result.fallback,
    check: result.check,
    checks,
    label: videoLabel({ kind, fallback: result.fallback, track: track?.title ?? null, storyboard, check: result.check, madeFloor, words, designs, look: [drawn ? lookLabel(family) : "", photoAdvice(qualityOf.get(hookId) ?? null) ?? ""].filter(Boolean).join(" ") || null }),
    track: track?.title ?? null,
    kind,
    renderMs: result.renderMs,
    at: rt.clock.now().toISOString(),
    vtt: toVtt(l.scenes),
    sceneIds: [...new Set(plates.map((p) => p.sceneId).filter((x): x is string => !!x))],
    trackId: track?.id ?? null,
    ...(madeFloor ? { madeFloor } : {}),
    ...(words ? { words } : {}),
    ...(designs.length ? { designs } : {}),
    look: {
      id: family === pick.family ? pick.id : `${family}:${variantOf(hookId)}`,
      family,
      variant: family === pick.family ? pick.variant : variantOf(hookId),
      name: spec.name,
      why,
      gain: plates.find((p) => p.gain)?.gain ?? null,
      view: hookFacts?.view ?? null,
      minContrast,
      ...(hookPalette ? { palette: { wall: hookPalette.wall, accent: hookPalette.accent, light: hookPalette.light } } : {}),
      ...(drawn ? { params, blocks } : {}),
      profile: profile as unknown as NonNullable<VideoOutput["look"]>["profile"],
      business,
      advice: photoAdvice(qualityOf.get(hookId) ?? null),
      ...(presentation ? { presentation: { type: hookPlate?.presentation ?? pres, source: presentation.source, why: presentation.why } } : {}),
      ...(hookPlate?.set ? { set: hookPlate.set } : {}),
      ...(stillOf.get(hookId) ? { still: stillOf.get(hookId) as unknown as Record<string, unknown> } : {}),
      ...(campaign ? { campaign: true } : {}),
      qa: { ok: !made.failed.length, tries: qaTries + plates.reduce((n, p) => n + (p.design?.tries ?? 0), 0), failed: made.failed },
    },
  };
  const now = rt.clock.now();
  const gone = await withWorkspace(rt.db, ref.workspaceId, async (s) => {
    await postsRepo.lock(s, postId);
    const r = await postsRepo.get(s, postId);
    if (!r || LOCKED_STATUSES.includes(r.status as PostStatus)) return true;
    const name = `${l.title || "Video"} (${ratio})`.slice(0, 200);
    await mediaRepo.create(s, { id: videoId, kind: "video", source: "ai", purpose: "ai_video", storageKey: videoKey, name, mime: "video/mp4", bytes, width: facts.width, height: facts.height, status: "ready", createdBy: ref.memberId });
    await mediaRepo.create(s, { id: coverId, kind: "image", source: "derived", parentId: videoId, purpose: "thumb", storageKey: coverKey, name, mime: "image/jpeg", bytes: cover.length, width: W, height: H, status: "ready", createdBy: ref.memberId });
    // the last video goes unless the post uses it (it stays the post's media, and `info.used`, until "Use video" again)
    const v = await automationRepo.video(s, postId);
    const was = infoOf(v);
    const old = v?.outputMediaId ?? null;
    const used = new Set(((await postsRepo.media(s, [postId])).get(postId) ?? []).map((m) => m.id));
    if (was.used?.mediaId) used.add(was.used.mediaId);
    if (old && old !== videoId && !used.has(old)) await mediaRepo.softDelete(s, old, now);
    const info: VideoInfo = { ...was, jobId: null, progress: 100, output, error: null, attempt, lastTrack: track?.id ?? null, waiting: false };
    // the studio's list shows the track the video has (code's pick stays code's: a new video may take another)
    const music = rt.videos.music.length && was.musicBy !== "owner" && track ? { music: musicList(rt.videos.music, track.title) } : {};
    await automationRepo.upsertVideo(s, postId, { outputMediaId: videoId, renderState: "done", info, ...music });
    return false;
  });
  if (gone) {
    await store.delete([videoKey, coverKey]).catch(() => {});
    throw new VideoError("This post is already out, so its video can't change.", "locked");
  }
  await progress(95);
  return output;
}

/** Marks the project as rendering (with its job) or failed (with the sentence a person reads). */
export async function setRenderState(db: VideoRuntime["db"], workspaceId: string, postId: string, patch: { state: "rendering" | "failed" | "idle"; jobId?: string | null; error?: string | null; progress?: number }): Promise<void> {
  await withWorkspace(db, workspaceId, async (s) => {
    const v = await automationRepo.video(s, postId);
    if (!v) return;
    const was = infoOf(v);
    // (A8 re-test 3) the same job starting again (a takeover after a worker died) keeps the progress it reached
    const same = patch.state === "rendering" && v.renderState === "rendering" && !!patch.jobId && was.jobId === patch.jobId;
    const progress = patch.progress === undefined ? undefined : same ? Math.max(was.progress ?? 0, patch.progress) : patch.progress;
    const info: VideoInfo = { ...was, waiting: false, ...(patch.jobId !== undefined ? { jobId: patch.jobId } : {}), ...(patch.error !== undefined ? { error: patch.error } : {}), ...(progress !== undefined ? { progress } : {}) };
    await automationRepo.upsertVideo(s, postId, { renderState: patch.state, info });
  });
}

/** (A8 re-test) The render waits for the one-at-a-time render step (true) or holds it (false): the studio says
 *  "Waiting for another video to finish" meanwhile. */
export async function saveWaiting(db: VideoRuntime["db"], workspaceId: string, postId: string, waiting: boolean): Promise<void> {
  await withWorkspace(db, workspaceId, async (s) => {
    const v = await automationRepo.video(s, postId);
    if (!v || v.renderState !== "rendering") return;
    await automationRepo.upsertVideo(s, postId, { info: { ...infoOf(v), waiting } });
  });
}

/** Saves the render's progress on the project (the studio reads it while the job runs). */
export async function saveProgress(db: VideoRuntime["db"], workspaceId: string, postId: string, pct: number): Promise<void> {
  await withWorkspace(db, workspaceId, async (s) => {
    const v = await automationRepo.video(s, postId);
    if (!v || v.renderState !== "rendering") return;
    // (A8 re-test 3) never back within one job (a takeover starts its steps again)
    const was = infoOf(v);
    await automationRepo.upsertVideo(s, postId, { info: { ...was, progress: Math.max(was.progress ?? 0, Math.min(100, Math.round(pct))) } });
  });
}

/* ---------- the storyboard (make the video) ---------- */

/** The video's tracks for the studio (the library's, the chosen one selected). */
export function musicList(tracks: Track[], selected: string | null): MusicTrack[] {
  const pick = tracks.find((t) => t.title === selected) ? selected : (tracks[0]?.title ?? null);
  return tracks.map((t) => ({ title: t.title, mood: t.mood[0].toUpperCase() + t.mood.slice(1), length: t.seconds ? clockText(t.seconds) : "", selected: t.title === pick }));
}

/** Writes the storyboard (the AI, or the simple one) for a template and saves the scenes, the mood and a track for it.
 *  `llm` null: the simple storyboard ("AI is off"). (A8 fix) Only the post's own product (and its campaign's): a post
 *  with none gets a words-only video from its own title and caption, never other products. The words are checked
 *  against the business's real ways to order and the facts (no invented "link in bio", purpose or occasion). */
export async function planVideo(rt: VideoRuntime & { llm: Runner | null }, ref: CallRef, postId: string, template: string): Promise<Storyboard> {
  const facts = await withWorkspace(rt.db, ref.workspaceId, async (s) => {
    const r = await postsRepo.get(s, postId);
    if (!r) throw new VideoError("That post no longer exists.", "gone");
    if (LOCKED_STATUSES.includes(r.status as PostStatus)) throw new VideoError(refusal(r.status as PostStatus, "save"), "locked");
    const w = await workspacesRepo.getCurrent(s);
    const kit = await workspacesRepo.brandKit(s);
    const lang = w?.defaultLanguage || w?.captionLanguages?.[0] || "en";
    const region = { currency: w?.currency ?? "USD", locale: w?.locale ?? "en-US" };
    const camp = r.campaignId ? await campaignsRepo.get(s, r.campaignId) : null;
    const ids = [...new Set([r.productId, ...(camp?.productIds ?? [])].filter((x): x is string => !!x))];
    const all = ids.length ? await productsRepo.list(s) : [];
    const products = ids.map((id) => all.find((x) => x.id === id)).filter((x): x is NonNullable<typeof x> => !!x);
    const items: StoryItem[] = products.map((x) => {
      const names = (x.names ?? {}) as Record<string, string>;
      const price = x.priceKnown && x.price !== null && Number(x.price) > 0 ? Number(x.price) : null;
      return { productId: x.id, name: names[lang] || x.name, price: price != null ? formatMoney(price, region) : null, priceValue: price, description: x.description ?? "", tags: x.tags ?? [] };
    });
    const v = await automationRepo.video(s, postId);
    const limits = lengthLimits(videoPlatforms(r.versions));
    const lengthSec = Math.max(VIDEO_LENGTH.min, Math.min(VIDEO_LENGTH.max, limits.max, Math.max(limits.min, v?.lengthSec ?? VIDEO_LENGTH.target)));
    const brain = await loadBrain(s);
    const backing: StoryBacking = {
      channels: orderChannels({ website: brain.data.website, ordersByInbox: brain.data.ordersByInbox, hours: brain.data.hours, delivery: brain.data.delivery }),
      ownCtas: videoCtas(brain.data, (products[0]?.linkKind ?? null) as LinkKind | null, lang),
      facts: [...products.map((x) => [x.name, ...Object.values((x.names ?? {}) as Record<string, string>), x.description ?? "", ...(x.tags ?? []), x.category ?? ""].join(" ")), camp ? `${camp.name} ${(camp as { goal?: string }).goal ?? ""}` : ""].join("\n"),
    };
    const caps = (r.versions[0]?.captions ?? {}) as Record<string, string>;
    // (A8 re-test 2) where the headline goes and the market's font: the words are fitted as the render will draw them
    const fitOn = { zone: videoZones(safeArea(videoPlatforms(r.versions))).headline, font: styleFor(w?.regionMarket ?? null, lang).font, lang, ratio: videoRatios(videoPlatforms(r.versions))[0] ?? "9:16" };
    return {
      fitOn,
      // (A8 re-test 2) the music moods that fit the business and its voice (the mood registry)
      input: { template, title: v?.title || r.title, items, lengthSec, language: lang, region, banned: kit?.banned ?? [], sizes: products[0]?.sizes ?? "", backing, moods: moodsFor(w?.category, kit?.tone), styles: stylesFor(w?.category, kit?.tone) } satisfies Omit<StoryInput, "brain">,
      brain: rt.llm ? brain.text : undefined,
      title: v?.title || r.title,
      caption: caps[lang] || Object.values(caps).find((c) => c?.trim()) || "",
    };
  });
  let board: Storyboard;
  if (!facts.input.items.length) {
    // a post with no product: its own words on brand cards (code only: nothing to invent)
    const scenes = planWordScenes(template, facts.title, facts.caption, facts.input.lengthSec).filter((x) => !unbackedStoryClaim(x.text, facts.input.backing));
    if (!scenes.length) throw new VideoError("Write the post's text first: a video without a product is made from its words.");
    board = { scenes: scenes.map((x, i) => ({ ...x, n: i + 1 })), info: { by: "simple", mood: simpleMood({ template, moods: facts.input.moods, items: [{ productId: postId }] as StoryItem[] }) }, fixes: [] };
  } else {
    board = await writeStoryboard(rt.llm, ref, { ...facts.input, ...(facts.brain ? { brain: facts.brain } : {}) });
    // (A8 re-test 2) each product scene's words as the render draws them: one line, measured with the market's font
    // (a line too wide at the smallest size loses words, or becomes the product's name), so the studio shows them
    const { width: FW, height: FH } = videoSize(facts.fitOn.ratio, rt.videos.long);
    const rule = headlineRule(facts.fitOn.lang);
    const tpl = templateOf(template);
    const names = new Map(facts.input.items.map((x) => [x.productId, x.name]));
    for (const sc of board.scenes) {
      if (!sc.text.trim() || !sc.productId) continue;
      const f = await fitHeadline(sc.text, { width: FW, height: FH, zone: facts.fitOn.zone, font: facts.fitOn.font, side: tpl.words === "side", fallback: names.get(sc.productId) ?? "", weak: rule.weak });
      sc.text = f.text;
    }
  }
  for (const t of rt.videos.music) await trackSeconds(t).catch(() => 0);
  await withWorkspace(rt.db, ref.workspaceId, async (s) => {
    const v = await automationRepo.video(s, postId);
    const info = infoOf(v);
    const last = (await automationRepo.recentVideos(s, 2, postId).catch(() => [])).map((x) => x.track);
    const track = pickTrack(rt.videos.music, board.info.mood, hashSeed(`${postId}:${(info.attempt ?? 0) + 1}`), [...tracksToAvoid(info), ...last]);
    // (A8 re-test) the person's own pick stays; else code's pick is shown, marked as code's (a new video may take another)
    const own = info.musicBy === "owner" ? ((v?.music ?? []) as MusicTrack[]).find((m) => m.selected)?.title ?? null : null;
    const music = rt.videos.music.length ? musicList(rt.videos.music, own ?? track?.title ?? null) : ((v?.music ?? []) as MusicTrack[]);
    await automationRepo.upsertVideo(s, postId, { title: facts.title, template, scenes: board.scenes, lengthSec: facts.input.lengthSec, music, info: { ...info, storyboard: board.info, musicBy: own ? "owner" : "auto" } });
  });
  return board;
}
