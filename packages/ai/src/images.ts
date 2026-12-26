/* The image engine (A7, specs/ai/architecture.md §21). One function makes a post's image in every ratio its platforms
   take, the same way for the app ("New image", "Another image"), Telegram (button and chat) and the job that follows a
   new post's captions:

     1. cut-out: the product photo's mask from the CutoutProvider (metered, capped), made once per photo and kept in
        storage next to the photo; the cut-out is the photo's own pixels with that mask
     2. scene: an empty background from the SceneProvider (the library, or an AI scene: metered, capped)
     3. our composer: the cut-out on the scene with a contact shadow and light match, then the brand's logo, the product
        name and the price (exact, from the brain), every overlay outside the product
     4. the product-pixel check by code; the honest label says what was made and why a simpler version stands in

   Fallbacks (never a failed post): no cut-out service, its limit, the workspace's cap or a failure → the original photo
   framed; the AI scene failing → a library scene; a failed pixel check → framed; no product photo → a template card. */
import { uuidv7, type ImagesConfig } from "@contentbee/config";
import { auditRepo, automationRepo, mediaRepo, postsRepo, productsRepo, withWorkspace, workspacesRepo, type ScopedTx } from "@contentbee/db";
import { checkProduct, composeCard, composeFramed, composeScene, CutoutEmpty, cutoutFromMask, edgeContact, photoForCutout, type Composed, type ObjectStore, type Overlays, type TextStyle } from "@contentbee/media";
import { BRAND } from "@contentbee/shared/brand";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { languages } from "@contentbee/shared/markets/languages";
import { markets } from "@contentbee/shared/markets/registry";
import type { LanguageCode, MarketId } from "@contentbee/shared/markets/types";
import { formatMoney } from "@contentbee/shared/rules/format";
import { LOCKED_STATUSES, refusal } from "@contentbee/shared/rules/posts";
import type { CapScope } from "@contentbee/shared/rules/ai";
import { EXT, storageKeys } from "@contentbee/shared/rules/media";
import {
  cutoutUse, hashSeed, imageRatios, layoutFor, moodFor, RECENT_SCENES, renderSize, seasonFor,
  type CutoutChoice, type EdgeContact, type ImageCheck, type ImageFallback, type ImageKind, type ImageRender, type LogoPlace, type PostImage, type SceneBrief,
} from "@contentbee/shared/rules/images";
import type { PostReview } from "@contentbee/shared/rules/review";
import type { PostStatus } from "@contentbee/shared/types";
import { hardFailures, ruleGate, storeGate } from "./gate";
import type { CallRef, Meter } from "./meter";
import { FakeCutout, PhotoroomCutout, type CutoutProvider } from "./providers/cutout";
import { FakeScenes, LibraryScenes, OpenAiScenes, type SceneProvider, type SceneResult } from "./providers/scenes";
import { AiError, NO_USAGE } from "./types";
import { designStill, type StillResult } from "./stills";
import type { ProductAnalysisProvider } from "./providers/analysis";

export { photoCutoutView } from "@contentbee/shared/rules/images";

export type ImageEngine = {
  /** null: no background-removal service (product photos are shown framed unless a cut-out is already cached). */
  cutout: CutoutProvider | null;
  /** The scene service (the library, or an AI scene service). */
  scenes: SceneProvider;
  /** The library: the fallback when a paid scene fails or the cap is reached. */
  library: LibraryScenes;
  store: ObjectStore;
  /** (A7.5) The product analysis (code, or the configured LLM's vision for material and finish). Absent: code only. */
  analysis?: ProductAnalysisProvider | null;
  /** (A7.5) From env PRODUCT_ANALYSIS: "vision" makes the runtime attach the LLM's vision analysis (createAiWith). */
  analysisMode?: "code" | "vision";
  /** (CI e2e) The render's long side (default 1440): the browser-test server renders smaller, so the designer's pixel
   *  work doesn't hold up the API it shares a process with on a small CI runner. */
  renderLong?: number;
};

/** The engine from config. Paid services are refused under NODE_ENV=test unless AI_LIVE=1 (no test calls a paid API). */
export function createImageEngine(cfg: ImagesConfig, store: ObjectStore, env: Record<string, string | undefined> = process.env, opts: { fetch?: typeof fetch } = {}): ImageEngine {
  const testing = env.NODE_ENV === "test" && env.AI_LIVE !== "1";
  const library = new LibraryScenes({ ...(cfg.libraryDir ? { dir: cfg.libraryDir } : {}) });
  let cutout: CutoutProvider | null = null;
  if (cfg.cutout.provider === "fake") cutout = new FakeCutout(Math.round(cfg.cutout.priceUsd * 1e6));
  else if (cfg.cutout.provider === "photoroom" && cfg.cutout.apiKey) {
    if (testing) throw new Error('Cut-out provider "photoroom" is refused in tests (set AI_LIVE=1 for the @live suite).');
    cutout = new PhotoroomCutout({ apiKey: cfg.cutout.apiKey, priceMicros: Math.round(cfg.cutout.priceUsd * 1e6), ...(opts.fetch ? { fetch: opts.fetch } : {}) });
  }
  let scenes: SceneProvider = library;
  if (cfg.scene.provider === "openai" && cfg.scene.apiKey) {
    if (testing) throw new Error('Scene provider "openai" is refused in tests (set AI_LIVE=1 for the @live suite).');
    scenes = new OpenAiScenes({ apiKey: cfg.scene.apiKey, model: cfg.scene.model, quality: cfg.scene.quality, priceMicros: Math.round(cfg.scene.priceUsd * 1e6), ...(opts.fetch ? { fetch: opts.fetch } : {}) });
  }
  return { cutout, scenes, library, store, analysisMode: cfg.analysis ?? "code" };
}

/** Tests and the e2e server: the fake cut-out (priced like Photoroom, so the meter is exercised) and the library. */
export function fakeImageEngine(store: ObjectStore, o: { cutout?: CutoutProvider | null; scenes?: SceneProvider } = {}): ImageEngine & { fakeCutout: FakeCutout | null; fakeScenes: FakeScenes | null } {
  const cutout = o.cutout === undefined ? new FakeCutout() : o.cutout;
  const library = new LibraryScenes();
  const scenes = o.scenes ?? library;
  return { cutout, scenes, library, store, fakeCutout: cutout instanceof FakeCutout ? cutout : null, fakeScenes: scenes instanceof FakeScenes ? scenes : null };
}

/** A problem a person can fix (shown as it is). */
export class ImageError extends Error {
  constructor(message: string, readonly code: "gone" | "locked" | "format" = "format") {
    super(message);
    this.name = "ImageError";
  }
}

export type ImageRuntime = { meter: Meter; images: ImageEngine; db: Parameters<typeof withWorkspace>[0]; clock: { now(): Date } };

/** The workspace's text style: the market pack's text font first, then fonts that cover many scripts; right-to-left
 *  from the language registry. */
export function styleFor(market: string | null, lang: string): TextStyle {
  let pack: string | undefined;
  try {
    pack = market ? markets.get(market as MarketId).fonts?.text : undefined;
  } catch {
    pack = undefined;
  }
  let rtl: boolean;
  try {
    rtl = !!languages.get(lang as LanguageCode).rtl;
  } catch {
    rtl = false;
  }
  return { font: [pack, "Noto Sans", "Segoe UI", "Nirmala UI", "Arial", "sans-serif"].filter(Boolean).join(","), rtl };
}

/** The first line of a caption, short enough for a card. */
export function cardLine(caption: string, title: string): string {
  const first = caption.split(/\n/).map((l) => l.trim()).find((l) => l && !l.startsWith("#")) ?? "";
  const pick = first || title;
  const words = pick.replace(/\s+/g, " ").trim();
  if (words.length <= 90) return words;
  const cut = words.slice(0, 88);
  return `${cut.slice(0, Math.max(40, cut.lastIndexOf(" ")))}…`;
}

type Loaded = {
  title: string;
  format: string;
  status: PostStatus;
  platforms: PlatformId[];
  date: string;
  caption: string;
  previous: PostImage | null;
  ws: { name: string; initials: string; color: string; category: string; country: string; market: string | null; currency: string; locale: string; lang: string; logo: LogoPlace };
  colors: string[];
  logoKey: string | null;
  product: { id: string; name: string; price: number | null } | null;
  photo: { id: string; key: string; choice: CutoutChoice | null } | null;
  cached: CachedCutout | null;
  /** Scenes not to use again now: the product's recent ones and the workspace's newest (RECENT_SCENES). */
  recent: string[];
  /** (A7.5) Looks not to repeat: the workspace's recent images' and videos' ("family:variant"), newest first. */
  recentLooks: string[];
  /** (A7.5) The workspace's recent images' presentations, newest first (the rotation). */
  recentPresentations: string[];
  tone: string;
  words: string;
  shopPrices: (number | null)[];
};

/** A cut-out kept next to its photo: the file, the service that made it, and what code measured (edges, test key). */
type CachedCutout = { id: string; key: string; provider: string; edges: EdgeContact | null; sandbox: boolean };
type CutoutInfo = { edges?: EdgeContact; sandbox?: boolean };

const cachedOf = (cut: { id: string; storageKey: string; name: string; info: unknown } | null): CachedCutout | null => {
  if (!cut) return null;
  const info = (cut.info ?? {}) as CutoutInfo;
  return { id: cut.id, key: cut.storageKey, provider: cut.name.replace(/^cutout:/, "") || "unknown", edges: info.edges ?? null, sandbox: !!info.sandbox };
};

/** The post's scenes after this image, newest first (the one just shown, then its own history). */
const historyAfter = (img: PostImage): string[] => [img.scene.id, ...(img.history ?? [])].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).slice(0, RECENT_SCENES.product);

/** Scenes to skip: the newest ones of this product (any post), then the workspace's newest, the post's own last first. */
function recentScenes(rows: { postId: string; productId: string | null; sceneId: string }[], postId: string, productId: string | null, previous: PostImage | null): string[] {
  const out: string[] = previous ? historyAfter(previous) : [];
  const add = (id: string) => { if (!out.includes(id)) out.push(id); };
  if (productId) for (const r of rows.filter((x) => x.productId === productId).slice(0, RECENT_SCENES.product)) add(r.sceneId);
  for (const r of rows.filter((x) => x.postId !== postId).slice(0, RECENT_SCENES.workspace)) add(r.sceneId);
  return out;
}

async function load(s: ScopedTx, postId: string): Promise<Loaded> {
  const r = await postsRepo.get(s, postId);
  if (!r) throw new ImageError("That post no longer exists.", "gone");
  if (LOCKED_STATUSES.includes(r.status as PostStatus)) throw new ImageError(refusal(r.status as PostStatus, "save"), "locked");
  if (r.format === "text") throw new ImageError("A text post has no image. Change the format to make one.", "format");
  const w = await workspacesRepo.getCurrent(s);
  const kit = await workspacesRepo.brandKit(s);
  const known = (p: string) => {
    try {
      return !!registry.manifest(p as PlatformId).media.image;
    } catch {
      return false;
    }
  };
  const platforms = r.versions.map((v) => v.platform as PlatformId).filter(known);
  const lang = w?.defaultLanguage || w?.captionLanguages?.[0] || "en";
  const colors = ((kit?.colors ?? []) as { hex: string }[]).map((c) => c.hex).filter(Boolean);
  const p = r.productId ? await productsRepo.get(s, r.productId) : null;
  const photos = p ? ((await mediaRepo.productPhotos(s, [p.id])).get(p.id) ?? []).filter((m) => m.status === "ready" && m.kind === "image") : [];
  const photo = photos[0] ?? null;
  const cut = photo ? await mediaRepo.derived(s, photo.id, "cutout") : null;
  const logo = kit?.logoMediaId ? await mediaRepo.get(s, kit.logoMediaId) : null;
  const names = (p?.names ?? {}) as Record<string, string>;
  return {
    title: r.title,
    format: r.format,
    status: r.status as PostStatus,
    platforms: platforms.length ? platforms : registry.enabled().slice(0, 1).map((m) => m.id),
    date: (r.scheduledAt ?? new Date()).toISOString().slice(0, 10),
    caption: ((r.versions[0]?.captions ?? {}) as Record<string, string>)[lang] ?? "",
    previous: (r.image as PostImage | null) ?? null,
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
    },
    colors: colors.length ? colors : [w?.color || "#3d5a80"],
    logoKey: logo && logo.status === "ready" ? logo.storageKey : null,
    product: p ? { id: p.id, name: names[lang] || p.name, price: p.priceKnown === false || !(Number(p.price) > 0) ? null : Number(p.price) } : null,
    photo: photo ? { id: photo.id, key: photo.storageKey, choice: photo.cutoutChoice === "cutout" || photo.cutoutChoice === "framed" ? photo.cutoutChoice : null } : null,
    cached: cachedOf(cut),
    recent: recentScenes(await postsRepo.recentImageScenes(s), postId, p?.id ?? null, (r.image as PostImage | null) ?? null),
    recentLooks: [
      ...(await postsRepo.recentImageScenes(s, 12)).filter((x) => x.postId !== postId).map((x) => lookOfScene(x.sceneId)),
      ...(await automationRepo.recentVideos(s, 4, postId).catch(() => [])).map((v) => v.look),
    ].filter((x): x is string => !!x),
    recentPresentations: (await postsRepo.recentImageScenes(s, 6)).filter((x) => x.postId !== postId).map((x) => presentationOfScene(x.sceneId)).filter((x): x is string => !!x),
    tone: kit?.tone ?? "",
    words: p ? [p.name, p.description, p.colorName, ...(p.tags ?? [])].filter(Boolean).join(" ") : "",
    shopPrices: p ? (await productsRepo.list(s)).map((x) => (x.priceKnown === false || !(Number(x.price) > 0) ? null : Number(x.price))) : [],
  };
}

/** (A7.5) A designed image's scene id carries its look, background and presentation:
 *  "look:<family>:<variant>:<background ref>[:<presentation>]". */
export const sceneIdOf = (lookId: string, ref: string, presentation?: string | null) => `look:${lookId}:${ref}${presentation ? `:${presentation}` : ""}`;
export function presentationOfScene(sceneId: string): string | null {
  const m = /^look:[a-z_]+:\d+:[^:]*:([a-z_]+)$/.exec(sceneId);
  return m ? m[1] : null;
}
/** The background ref of a designed image's scene id (a set or library scene id); other scene ids as they are. */
export const refOfScene = (sceneId: string) => (sceneId.startsWith("look:") ? sceneId.split(":")[3] ?? sceneId : sceneId);
export function lookOfScene(sceneId: string): string | null {
  const m = /^look:([a-z_]+:\d+):/.exec(sceneId);
  return m ? m[1] : null;
}

type Spent = { costMicros: number };
const capScope = (e: AiError): CapScope | undefined => (e.opts.detail === "day" || e.opts.detail === "month" || e.opts.detail === "global" ? e.opts.detail : undefined);

/** One metered service call: reserve the price first (the workspace's caps), then record what it cost. */
async function metered<T extends { costMicros: number; model: string }>(meter: Meter, ref: CallRef, task: "image.cutout" | "image.scene", provider: string, estimate: number, call: () => Promise<T>, spent: Spent): Promise<T> {
  const reservation = await meter.reserve(ref, task, provider, provider, Math.max(1, estimate));
  try {
    const out = await call();
    await meter.record(ref, reservation, out.model, { ...NO_USAGE, images: 1, costMicros: out.costMicros });
    spent.costMicros += out.costMicros;
    return out;
  } catch (e) {
    await meter.release(ref, reservation).catch(() => {});
    throw e;
  }
}

type GotCutout = { png: Buffer; provider: string; cached: boolean; edges: EdgeContact; sandbox: boolean; mediaId: string | null };

/** The cut-out for a product photo: from the cache, or made once now (metered). Its edge contact is measured once and
 *  kept with it (older cut-outs are measured when next used). null + why when there is none. `photo`: the photo as the
 *  engine uses it (photoForCutout). */
async function getCutout(rt: ImageRuntime, ref: CallRef, photoId: string, cached: CachedCutout | null, photo: { jpeg: Buffer; width: number; height: number }, spent: Spent): Promise<GotCutout | { fallback: ImageFallback; capScope?: CapScope }> {
  const store = rt.images.store;
  if (cached) {
    const png = await store.get(cached.key);
    if (png) {
      let edges = cached.edges;
      if (!edges) {
        edges = await edgeContact(png, photo);
        const info: CutoutInfo = { edges, sandbox: cached.sandbox };
        await withWorkspace(rt.db, ref.workspaceId, (s) => mediaRepo.update(s, cached.id, { info })).catch(() => null);
      }
      return { png, provider: cached.provider, cached: true, edges, sandbox: cached.sandbox, mediaId: cached.id };
    }
  }
  const service = rt.images.cutout;
  if (!service) return { fallback: "no_cutout" };
  let made: Awaited<ReturnType<CutoutProvider["cutout"]>>;
  try {
    made = await metered(rt.meter, ref, "image.cutout", service.name, service.estimateMicros(), () => service.cutout(photo.jpeg), spent);
  } catch (e) {
    if (e instanceof AiError && e.kind === "cap") return e.opts.detail === "provider" ? { fallback: "cutout_limit" } : { fallback: "cap", ...(capScope(e) ? { capScope: capScope(e) } : {}) };
    if (e instanceof AiError) return { fallback: "cutout_failed" };
    throw e;
  }
  let cut;
  try {
    cut = await cutoutFromMask(photo.jpeg, made.png, { serviceRgb: made.edgeRgb });
  } catch (e) {
    if (e instanceof CutoutEmpty) return { fallback: "cutout_failed" };
    throw e;
  }
  const sandbox = !!service.sandbox;
  // kept next to the photo (once per photo; the maintenance job never deletes it while the photo exists)
  const id = uuidv7();
  const key = storageKeys.media(ref.workspaceId, id, "png");
  await store.put(key, cut.png, "image/png");
  const info: CutoutInfo = { edges: cut.edges, sandbox };
  const saved = await withWorkspace(rt.db, ref.workspaceId, (s) =>
    mediaRepo.create(s, { id, kind: "image", source: "derived", parentId: photoId, purpose: "cutout", storageKey: key, name: `cutout:${service.name}`, mime: "image/png", bytes: cut.png.length, width: cut.width, height: cut.height, status: "ready", info, createdBy: ref.memberId }),
  ).then(() => true).catch(async (e: unknown) => {
    // two jobs at once: the other one's cut-out is as good
    if (!String((e as Error).message).includes("duplicate")) throw e;
    return false;
  });
  return { png: cut.png, provider: service.name, cached: false, edges: cut.edges, sandbox, mediaId: saved ? id : null };
}

/** The product sheet's cut-out for one product photo (A7 browser test: "Is this only your product?"). `make`: make it now
 *  when there is none (one metered call; then cached like every cut-out). Returns what images use for this photo. */
export async function ensurePhotoCutout(rt: ImageRuntime, ref: CallRef, photoId: string, o: { make: boolean }): Promise<{ cutout: { mediaId: string; edges: EdgeContact; sandbox: boolean } | null; fallback: ImageFallback | null; capScope?: CapScope; choice: CutoutChoice | null }> {
  const row = await withWorkspace(rt.db, ref.workspaceId, async (s) => {
    const m = await mediaRepo.get(s, photoId);
    if (!m || m.parentId || m.kind !== "image" || m.status !== "ready") throw new ImageError("That photo no longer exists.", "gone");
    return { m, cut: cachedOf(await mediaRepo.derived(s, photoId, "cutout")) };
  });
  const choice = row.m.cutoutChoice === "cutout" || row.m.cutoutChoice === "framed" ? row.m.cutoutChoice : null;
  if (!row.cut && !o.make) return { cutout: null, fallback: null, choice };
  const raw = await rt.images.store.get(row.m.storageKey);
  if (!raw) throw new ImageError("That photo no longer exists.", "gone");
  const photo = await photoForCutout(raw);
  const got = await getCutout(rt, ref, photoId, row.cut, photo, { costMicros: 0 });
  if (!("png" in got)) return { cutout: null, fallback: got.fallback, ...(got.capScope ? { capScope: got.capScope } : {}), choice };
  const mediaId = got.mediaId ?? (await withWorkspace(rt.db, ref.workspaceId, (s) => mediaRepo.derived(s, photoId, "cutout")))?.id;
  return { cutout: mediaId ? { mediaId, edges: got.edges, sandbox: got.sandbox } : null, fallback: null, choice };
}

/** A cut-out row's measured info (for the API's product reads). */
export function cutoutInfo(row: { info: unknown } | null | undefined): { edges: EdgeContact | null; sandbox: boolean } {
  const i = (row?.info ?? {}) as CutoutInfo;
  return { edges: i.edges ?? null, sandbox: !!i.sandbox };
}

export type MakeImageOptions = {
  via?: "ai" | "autopilot" | "telegram" | "web";
  progress?: (pct: number) => Promise<void>;
  /** Re-checks before saving that the post may still change (default true). */
  save?: boolean;
  /** (A7.5) A re-render: the post's current design again (same look, set, parameters, background). Default: a new
   *  image ("New image"), which picks another direction and keeps the current image one level back. */
  keep?: boolean;
};

/** Makes and saves the post's image (every ratio), and returns it. */
export async function makePostImage(rt: ImageRuntime, ref: CallRef, postId: string, o: MakeImageOptions = {}): Promise<PostImage> {
  const progress = o.progress ?? (async () => {});
  const store = rt.images.store;
  const l = await withWorkspace(rt.db, ref.workspaceId, (s) => load(s, postId));
  const keep = !!o.keep && !!l.previous?.design;
  const attempt = l.previous ? l.previous.attempt + (keep ? 0 : 1) : 0;
  const ratios = imageRatios(l.platforms, l.format as Parameters<typeof imageRatios>[1]);
  const spent: Spent = { costMicros: 0 };
  const style = styleFor(l.ws.market, l.ws.lang);
  const brand = l.colors[0] ?? l.ws.color;

  let kind: ImageKind = l.product ? "framed" : "card";
  let fallback: ImageFallback | null = l.product && !l.photo ? "no_photo" : null;
  let cap: CapScope | undefined;
  let cutout: GotCutout | null = null;
  let edges: EdgeContact | null = null;
  let photo: Buffer | null = null;
  if (l.product && l.photo) {
    const raw = await store.get(l.photo.key);
    if (raw) {
      const prepared = await photoForCutout(raw);
      photo = prepared.jpeg;
      if (l.photo.choice === "framed") {
        // the owner chose the framed photo for this photo: no cut-out is made or used (every image path, Telegram and Autopilot too)
        fallback = "owner_framed";
      } else {
        const got = await getCutout(rt, ref, l.photo.id, l.cached, prepared, spent);
        if ("png" in got) {
          edges = got.edges;
          if (cutoutUse(l.photo.choice, got.edges).use === "cutout") {
            cutout = got;
            kind = "scene";
          } else fallback = "edge_cut";
        } else {
          fallback = got.fallback;
          cap = got.capScope;
        }
      }
    } else fallback = "no_photo";
  }
  // a product without a usable photo: a template card (never an invented product)
  if (!photo) kind = "card";
  await progress(40);

  // the scene: the paid service once (cropped per ratio), or the library per ratio; a card has none
  const brief = (ratio: string, standing = false): SceneBrief => ({ category: l.ws.category, season: seasonFor(l.date, l.ws.country), mood: moodFor(l.colors), colors: l.colors, ratio, attempt, seed: hashSeed(postId), ...(standing ? { standing } : {}) });
  // (A7 browser test) no repeats: the post's last scene, the product's recent ones and the workspace's newest
  const exclude = l.recent;
  // the crop and position of a scene photo vary per post and attempt
  const placeSeed = hashSeed(`${postId}:${attempt}`);
  // (A7.5) a paid background is asked for by the designer (per look), not here
  const paidScene: SceneResult | null = null;
  await progress(55);

  const headline = l.product ? l.product.name : cardLine(l.caption, l.title);
  const price = l.product?.price != null ? formatMoney(l.product.price, { currency: l.ws.currency, locale: l.ws.locale }) : null;
  const logoPng = l.ws.logo !== "never" && l.logoKey ? await store.get(l.logoKey) : null;
  const overlays: Overlays = {
    headline: headline ? { text: headline, style } : null,
    price: price ? { text: price, style, color: brand } : null,
    logo: l.ws.logo === "never" ? null : logoPng ? { png: logoPng } : { initials: l.ws.initials, color: brand, style },
  };

  const renderAll = async (as: ImageKind): Promise<{ out: { ratio: string; c: Composed; check: ImageCheck }[]; scene: { provider: PostImage["scene"]["provider"]; id: string; label: string } }> => {
    const out: { ratio: string; c: Composed; check: ImageCheck }[] = [];
    let scene: { provider: PostImage["scene"]["provider"]; id: string; label: string } = { provider: "none", id: "", label: "" };
    for (const ratio of ratios) {
      const { width, height } = renderSize(ratio);
      const layout = layoutFor(width, height, { headline: !!overlays.headline, price: !!overlays.price, logo: overlays.logo ? l.ws.logo : "never" });
      let c: Composed;
      if (as === "card") {
        c = await composeCard({ width, height, colors: l.colors, layout, overlays, brand });
      } else {
        const sc = paidScene ?? (await rt.images.library.scene(brief(ratio, as === "scene"), { width, height }, { exclude, horizon: layout.horizon }));
        scene = { provider: sc.provider, id: sc.id, label: sc.label };
        // a drawn scene is made at this exact size; a photo (library file or AI) is cropped so the product stands on its surface
        const place = sc.provider === "library" && !sc.id.startsWith("file:") ? undefined : { surface: sc.surface ?? null, seed: placeSeed };
        const lightX = sc.light === "left" ? 0.2 : sc.light === "right" ? 0.8 : sc.light === "top" ? 0.5 : undefined;
        c = as === "scene" ? await composeScene({ scene: sc.png, width, height, cutout: cutout!.png, layout, overlays, brand, ...(lightX != null ? { lightX } : {}), ...(place ? { place } : {}) }) : await composeFramed({ scene: sc.png, width, height, photo: photo!, layout, overlays, brand, ...(place ? { place } : {}) });
      }
      out.push({ ratio, c, check: await checkProduct(c) });
    }
    return { out, scene };
  };

  // (A7.5) a product photo: the designed still (look, built set or a fitting scene, layout per format, QA); a card as before
  let still: StillResult | null = null;
  let made: { out: { ratio: string; c: { jpeg: Buffer; width: number; height: number }; check: ImageCheck }[]; scene: { provider: PostImage["scene"]["provider"]; id: string; label: string } };
  if (kind !== "card" && photo) {
    const svc = rt.images.scenes;
    const paidBackground = svc.paid && fallback !== "cap" && fallback !== "scene_cap"
      ? async (prompt: string, ratio: string) => {
          // one failure (or the cap) ends paid scenes for this image: the rest comes from the library, said once
          if (fallback === "scene_failed" || fallback === "scene_cap") return null;
          try {
            return await metered(rt.meter, ref, "image.scene", svc.name, svc.estimateMicros(), () => svc.scene({ ...brief(ratio), style: prompt }, renderSize(ratio, 1024)), spent);
          } catch (e) {
            if (!(e instanceof AiError)) throw e;
            if (e.kind === "cap" && !fallback) { cap = capScope(e); fallback = "scene_cap"; } else if (!fallback) fallback = "scene_failed";
            return null;
          }
        }
      : null;
    const logo = overlays.logo ? ("png" in overlays.logo ? { png: overlays.logo.png } : { initials: l.ws.initials }) : null;
    still = await designStill({
      photo, cutout: kind === "scene" && cutout ? cutout.png : null, edges, edgesDecided: true, ratios, platforms: l.platforms,
      business: { name: l.product?.name ?? null, price, priceValue: l.product?.price ?? null, shopPrices: l.shopPrices, category: l.ws.category, tone: l.tone || null, words: l.words, brand, initials: l.ws.initials, logo, lang: l.ws.lang, font: style.font, rtl: !!style.rtl, season: seasonFor(l.date, l.ws.country) },
      seedKey: `${l.product?.id ?? "none"}:${postId}:${attempt}`,
      recentLooks: [keep ? null : l.previous?.design?.look.id ?? null, ...(l.previous?.design ? [] : []), ...l.recentLooks],
      recentSets: keep ? [] : [l.previous?.design?.set ?? null, ...l.recent.map(refOfScene)],
      recentPresentations: keep ? [] : [l.previous?.design?.presentation?.type ?? null, ...l.recentPresentations],
      keep: keep ? l.previous!.design! : null,
      library: rt.images.library,
      paidBackground,
      analysis: rt.images.analysis && rt.images.analysis.name !== "code" ? { provider: rt.images.analysis, ref } : null,
      photoId: l.photo?.id ?? null,
      maskId: cutout?.mediaId ?? null,
      ...(rt.images.renderLong ? { long: rt.images.renderLong } : {}),
    });
    // (A7.5 browser test) the designer says why it showed the whole photo (a poor cut-out, a failed check); a chosen
    // full photo or close-up is a design, not a fallback (never "the product check didn't pass" when none failed)
    if (kind === "scene" && still.kind === "framed") { kind = "framed"; fallback = still.fallback; }
    const bg = still.design.background;
    made = {
      out: still.renders.map((r) => ({ ratio: r.ratio, c: { jpeg: r.jpeg, width: r.width, height: r.height }, check: r.check })),
      scene: { provider: bg.source === "drawn" ? "library" : bg.source === "openai" ? "openai" : bg.source === "fake" ? "fake" : "library", id: sceneIdOf(still.design.look.id, bg.ref, still.design.presentation?.type ?? null), label: `${still.design.look.name}: ${bg.label}` },
    };
  } else {
    made = await renderAll("card");
  }
  await progress(80);

  const renders: ImageRender[] = [];
  for (const { ratio, c } of made.out) {
    const id = uuidv7();
    const key = storageKeys.media(ref.workspaceId, id, EXT["image/jpeg"]);
    await store.put(key, c.jpeg, "image/jpeg");
    renders.push({ ratio, mediaId: id, width: c.width, height: c.height });
    await withWorkspace(rt.db, ref.workspaceId, (s) =>
      mediaRepo.create(s, { id, kind: "image", source: "ai", purpose: "ai_image", storageKey: key, name: `${l.title || "Post"} (${ratio})`.slice(0, 200), mime: "image/jpeg", bytes: c.jpeg.length, width: c.width, height: c.height, status: "ready", createdBy: ref.memberId }),
    );
  }
  const worst = made.out.map((x) => x.check).sort((a, b) => rank(b) - rank(a) || b.mean - a.mean)[0] ?? { status: "skip", mean: 0, p99: 0, pixels: 0, note: "" };
  const image: PostImage = {
    runId: ref.runId ?? null,
    at: rt.clock.now().toISOString(),
    kind,
    scene: kind === "card" ? { provider: "none", id: "", label: "" } : made.scene,
    cutout: kind === "scene" && cutout ? { provider: cutout.provider, cached: cutout.cached, ...(cutout.sandbox ? { sandbox: true } : {}) } : null,
    ...(edges ? { edges } : {}),
    fallback,
    ...(cap ? { capScope: cap } : {}),
    check: worst,
    renders,
    costMicros: spent.costMicros,
    attempt,
    ...(l.previous ? { history: historyAfter(l.previous) } : {}),
    ...(still ? { design: still.design, look: { id: still.design.look.id, name: still.design.look.name, why: still.design.look.why.slice(0, 4) }, tips: still.design.tips, qa: still.design.qa } : {}),
    // "New image" and "Re-render" keep the image they replace one level back (the owner can go back to it)
    ...(l.previous && l.previous.renders.length ? { previous: { at: l.previous.at, look: l.previous.look?.id ?? null, renders: l.previous.renders } } : {}),
  };
  if (o.save !== false) await saveImage(rt, ref, postId, image, o.via ?? "ai");
  await progress(95);
  return image;
}

const rank = (c: ImageCheck) => (c.status === "fail" ? 2 : c.status === "pass" ? 1 : 0);

/** Saves the image on the post (no version bump), removes the old renders, writes the audit row and runs the gate
 *  again when the post was checked before (the image's check is one of its lines). */
async function saveImage(rt: ImageRuntime, ref: CallRef, postId: string, image: PostImage, via: "ai" | "autopilot" | "telegram" | "web") {
  const now = rt.clock.now();
  const gone = await withWorkspace(rt.db, ref.workspaceId, async (s) => {
    await postsRepo.lock(s, postId);
    const r = await postsRepo.get(s, postId);
    if (!r || LOCKED_STATUSES.includes(r.status as PostStatus)) return true;
    const was = r.image as PostImage | null;
    const keepIds = new Set((image.previous?.renders ?? []).map((x) => x.mediaId));
    const old = [...(was?.renders ?? []), ...(was?.previous?.renders ?? [])].filter((x) => !keepIds.has(x.mediaId));
    for (const x of old) await mediaRepo.softDelete(s, x.mediaId, now);
    await postsRepo.setImage(s, postId, image);
    const what = image.kind === "card" ? `Made a template card for “${r.title}”` : `Made a new image for “${r.title}” (${image.kind === "scene" ? "product on a new background" : "product photo framed"})`;
    await auditRepo.append(s, { actorMemberId: ref.memberId, actorLabel: BRAND.name, via, action: "post.image", targetType: "post", targetId: postId, detail: { what } });
    const q = (await postsRepo.latestQuality(s, [postId])).get(postId);
    if (q) {
      const rule = await ruleGate(s, postId);
      await storeGate(s, postId, now, rule, (q.review as PostReview | null) ?? null, { blocking: !!q.blocking && hardFailures(rule).length > 0 });
    }
    return false;
  });
  if (gone) {
    // the post went out (or was deleted) while the image was made: the new renders are not used
    await withWorkspace(rt.db, ref.workspaceId, async (s) => {
      for (const x of image.renders) await mediaRepo.softDelete(s, x.mediaId, now);
    });
    throw new ImageError("This post is already out, so its image can't change.", "locked");
  }
}
