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
import { auditRepo, mediaRepo, postsRepo, productsRepo, withWorkspace, workspacesRepo, type ScopedTx } from "@contentbee/db";
import { checkProduct, composeCard, composeFramed, composeScene, CutoutEmpty, cutoutFromMask, photoForCutout, type Composed, type ObjectStore, type Overlays, type TextStyle } from "@contentbee/media";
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
  hashSeed, imageRatios, layoutFor, moodFor, renderSize, seasonFor, type ImageCheck, type ImageFallback, type ImageKind, type ImageRender, type LogoPlace, type PostImage, type SceneBrief,
} from "@contentbee/shared/rules/images";
import type { PostReview } from "@contentbee/shared/rules/review";
import type { PostStatus } from "@contentbee/shared/types";
import { hardFailures, ruleGate, storeGate } from "./gate";
import type { CallRef, Meter } from "./meter";
import { FakeCutout, PhotoroomCutout, type CutoutProvider } from "./providers/cutout";
import { FakeScenes, LibraryScenes, OpenAiScenes, type SceneProvider, type SceneResult } from "./providers/scenes";
import { AiError, NO_USAGE } from "./types";

export type ImageEngine = {
  /** null: no background-removal service (product photos are shown framed unless a cut-out is already cached). */
  cutout: CutoutProvider | null;
  /** The scene service (the library, or an AI scene service). */
  scenes: SceneProvider;
  /** The library: the fallback when a paid scene fails or the cap is reached. */
  library: LibraryScenes;
  store: ObjectStore;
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
  return { cutout, scenes, library, store };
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
function styleFor(market: string | null, lang: string): TextStyle {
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
  product: { name: string; price: number | null } | null;
  photo: { id: string; key: string } | null;
  cached: { key: string; provider: string } | null;
};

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
    product: p ? { name: names[lang] || p.name, price: p.priceKnown === false || !(Number(p.price) > 0) ? null : Number(p.price) } : null,
    photo: photo ? { id: photo.id, key: photo.storageKey } : null,
    cached: cut ? { key: cut.storageKey, provider: cut.name.replace(/^cutout:/, "") || "unknown" } : null,
  };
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

/** The cut-out for the product photo: from the cache, or made once now (metered). null + why when there is none. */
async function getCutout(rt: ImageRuntime, ref: CallRef, l: Loaded, photo: Buffer, spent: Spent): Promise<{ png: Buffer; provider: string; cached: boolean } | { fallback: ImageFallback; capScope?: CapScope }> {
  const store = rt.images.store;
  if (l.cached) {
    const png = await store.get(l.cached.key);
    if (png) return { png, provider: l.cached.provider, cached: true };
  }
  const service = rt.images.cutout;
  if (!service) return { fallback: "no_cutout" };
  let made: Awaited<ReturnType<CutoutProvider["cutout"]>>;
  try {
    made = await metered(rt.meter, ref, "image.cutout", service.name, service.estimateMicros(), () => service.cutout(photo), spent);
  } catch (e) {
    if (e instanceof AiError && e.kind === "cap") return e.opts.detail === "provider" ? { fallback: "cutout_limit" } : { fallback: "cap", ...(capScope(e) ? { capScope: capScope(e) } : {}) };
    if (e instanceof AiError) return { fallback: "cutout_failed" };
    throw e;
  }
  let cut;
  try {
    cut = await cutoutFromMask(photo, made.png, { serviceRgb: made.edgeRgb });
  } catch (e) {
    if (e instanceof CutoutEmpty) return { fallback: "cutout_failed" };
    throw e;
  }
  // kept next to the photo (once per photo; the maintenance job never deletes it while the photo exists)
  const id = uuidv7();
  const key = storageKeys.media(ref.workspaceId, id, "png");
  await store.put(key, cut.png, "image/png");
  await withWorkspace(rt.db, ref.workspaceId, (s) =>
    mediaRepo.create(s, { id, kind: "image", source: "derived", parentId: l.photo!.id, purpose: "cutout", storageKey: key, name: `cutout:${service.name}`, mime: "image/png", bytes: cut.png.length, width: cut.width, height: cut.height, status: "ready", createdBy: ref.memberId }),
  ).catch(async (e: unknown) => {
    // two jobs at once: the other one's cut-out is as good
    if (!String((e as Error).message).includes("duplicate")) throw e;
  });
  return { png: cut.png, provider: service.name, cached: false };
}

export type MakeImageOptions = { via?: "ai" | "autopilot" | "telegram" | "web"; progress?: (pct: number) => Promise<void>; /** Re-checks before saving that the post may still change (default true). */ save?: boolean };

/** Makes and saves the post's image (every ratio), and returns it. */
export async function makePostImage(rt: ImageRuntime, ref: CallRef, postId: string, o: MakeImageOptions = {}): Promise<PostImage> {
  const progress = o.progress ?? (async () => {});
  const store = rt.images.store;
  const l = await withWorkspace(rt.db, ref.workspaceId, (s) => load(s, postId));
  const attempt = l.previous ? l.previous.attempt + 1 : 0;
  const ratios = imageRatios(l.platforms, l.format as Parameters<typeof imageRatios>[1]);
  const spent: Spent = { costMicros: 0 };
  const style = styleFor(l.ws.market, l.ws.lang);
  const brand = l.colors[0] ?? l.ws.color;

  let kind: ImageKind = l.product ? "framed" : "card";
  let fallback: ImageFallback | null = l.product && !l.photo ? "no_photo" : null;
  let cap: CapScope | undefined;
  let cutout: { png: Buffer; provider: string; cached: boolean } | null = null;
  let photo: Buffer | null = null;
  if (l.product && l.photo) {
    const raw = await store.get(l.photo.key);
    if (raw) {
      photo = (await photoForCutout(raw)).jpeg;
      const got = await getCutout(rt, ref, l, photo, spent);
      if ("png" in got) {
        cutout = got;
        kind = "scene";
      } else {
        fallback = got.fallback;
        cap = got.capScope;
      }
    } else fallback = "no_photo";
  }
  // a product without a usable photo: a template card (never an invented product)
  if (!photo) kind = "card";
  await progress(40);

  // the scene: the paid service once (cropped per ratio), or the library per ratio; a card has none
  const brief = (ratio: string): SceneBrief => ({ category: l.ws.category, season: seasonFor(l.date, l.ws.country), mood: moodFor(l.colors), colors: l.colors, ratio, attempt, seed: hashSeed(postId) });
  const exclude = l.previous?.scene.id ? [l.previous.scene.id] : [];
  let paidScene: SceneResult | null = null;
  if (kind !== "card" && rt.images.scenes.paid && fallback !== "cap") {
    const svc = rt.images.scenes;
    const first = renderSize(ratios[0], 1024);
    try {
      paidScene = await metered(rt.meter, ref, "image.scene", svc.name, svc.estimateMicros(), () => svc.scene(brief(ratios[0]), first), spent);
    } catch (e) {
      if (!(e instanceof AiError)) throw e;
      if (e.kind === "cap" && !fallback) {
        cap = capScope(e);
        fallback = "scene_cap";
      } else if (!fallback) fallback = "scene_failed";
    }
  }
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
        const sc = paidScene ?? (await rt.images.library.scene(brief(ratio), { width, height }, { exclude, horizon: layout.horizon }));
        scene = { provider: sc.provider, id: sc.id, label: sc.label };
        c = as === "scene" ? await composeScene({ scene: sc.png, width, height, cutout: cutout!.png, layout, overlays, brand }) : await composeFramed({ scene: sc.png, width, height, photo: photo!, layout, overlays, brand });
      }
      out.push({ ratio, c, check: await checkProduct(c) });
    }
    return { out, scene };
  };

  let made = await renderAll(kind);
  if (kind === "scene" && made.out.some((x) => x.check.status === "fail")) {
    // the product isn't exactly the photo on the scene: never use it; the framed photo instead
    kind = "framed";
    fallback = "check_failed";
    made = await renderAll("framed");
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
    cutout: kind === "scene" && cutout ? { provider: cutout.provider, cached: cutout.cached } : null,
    fallback,
    ...(cap ? { capScope: cap } : {}),
    check: worst,
    renders,
    costMicros: spent.costMicros,
    attempt,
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
    const old = (r.image as PostImage | null)?.renders ?? [];
    for (const x of old) await mediaRepo.softDelete(s, x.mediaId, now);
    await postsRepo.setImage(s, postId, image);
    const what = image.kind === "card" ? `Made a template card for “${r.title}”` : `Made a new image for “${r.title}” (${image.kind === "scene" ? "product on a new background" : "product photo framed"})`;
    await auditRepo.append(s, { actorMemberId: ref.memberId, actorLabel: "ContentBee", via, action: "post.image", targetType: "post", targetId: postId, detail: { what } });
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
