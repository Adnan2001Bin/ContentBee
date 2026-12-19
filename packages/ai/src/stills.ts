/* The still-image designer (A7.5, specs/ai/architecture.md §23): DB-free, so the engine, the tests and the sample
   harness run the same code. AI suggests, code decides:

     1. analysis: code measures the product and the photo (media/stills.ts measureProduct, maskQuality); a
        ProductAnalysisProvider may add the material and the finish with evidence (else "unknown")
     2. tips for the owner (never blocking), from the measurements, in the workspace's language
     3. the direction: one look system with the videos (rules/looks.ts pickLook: product + business, seeded per
        product + post + attempt, rotated against the workspace's recent images and videos); a re-render keeps it
     4. the background: a library photo scene only when it scores well for this product (sceneFit ≥ SCENE_FIT_MIN), the
        production background service (per-look prompt, empty spot), or a drawn environment (plinths, steps, blocks,
        splits, window light, textures, props)
     5. a layout per format (not a crop), the product with its shadows, the words in the look's type
     6. QA (rules/still-design.ts stillQa, deterministic; the product check re-derived independently); a failing render
        is made again with the next set and smaller words (bounded), then the framed photo on the set */
import { readFileSync } from "node:fs";
import { checkStill, composeStill, composeStillFramed, framedPrint, imageSize, maskQuality, measureProduct, productFacts, sceneSpotStats, type ProductMeasure, type StillComposed, type StillWords } from "@contentbee/media";
import { fontFace, registerFonts } from "@contentbee/video";
import { languageFacts } from "@contentbee/shared/markets/language-facts";
import type { LanguageCode } from "@contentbee/shared/markets/types";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { hashSeed, renderSize, type EdgeContact, type ImageCheck } from "@contentbee/shared/rules/images";
import { visualProfile, type BusinessInfo, type VisualProfile } from "@contentbee/shared/rules/look-params";
import { LOOKS, lookPalette, parseLookId, pickLook, priceTier, type DrawnFamily, type LookFamily, type Palette, type ProductLookFacts } from "@contentbee/shared/rules/looks";
import {
  imageSafe, imageTipsFor, lookType, maskVerdict, pickSet, SCENE_FIT_MIN, sceneFit, stillLayout, stillParams, stillQa, stillScenePrompt, stillSet, STILL_DESIGN_VERSION,
  type MaskQuality, type PhotoTipsResult, type SceneStats, type QaResult, type RenderReport, type StillBackground, type StillDesign, type StillParams, type StillSet,
} from "@contentbee/shared/rules/still-design";
import type { CallRef } from "./meter";
import { UNKNOWN, type Interpretation, type ProductAnalysisProvider } from "./providers/analysis";
import type { LibraryScene, LibraryScenes, SceneResult } from "./providers/scenes";

export type StillBusiness = {
  /** The words allowed on the image: the product's name and its price as code formatted it (null: none). */
  name: string | null;
  price: string | null;
  priceValue: number | null;
  shopPrices: readonly (number | null)[];
  category: string | null;
  tone: string | null;
  /** The product's own words (description), only for materials pixels can't tell. */
  words: string;
  brand: string;
  initials: string;
  logo: { png: Buffer } | { initials: string } | null;
  lang: string;
  font: string;
  rtl: boolean;
  season: string | null;
};

export type StillInput = {
  /** The owner's photo (prepared JPEG) and its cut-out (RGBA PNG, same size) or null (the framed photo). */
  photo: Buffer;
  cutout: Buffer | null;
  /** The service's own mask when known (watermark marks are measured on it). */
  rawMask?: Buffer | null;
  edges?: EdgeContact | null;
  /** The engine already decided the edge question (rules/images.ts cutoutUse, the owner's choice wins): an edge hit
   *  only shows as a tip then, never as a poor mask. */
  edgesDecided?: boolean;
  ratios: string[];
  platforms: PlatformId[];
  business: StillBusiness;
  /** product + post + attempt: the direction's seed. */
  seedKey: string;
  /** Look ids not to repeat ("family:variant"), most recent first: this post's last image, the workspace's recent
   *  images and videos. Set ids likewise. */
  recentLooks: readonly (string | null | undefined)[];
  recentSets?: readonly (string | null | undefined)[];
  /** A re-render: this design again (same look, set, parameters, background). */
  keep?: StillDesign | null;
  library: LibraryScenes | null;
  /** The production background service (per-look prompt), metered by the caller; null → drawn. */
  paidBackground?: ((prompt: string, ratio: string) => Promise<SceneResult | null>) | null;
  analysis?: { provider: ProductAnalysisProvider; ref: CallRef } | null;
  photoId?: string | null;
  maskId?: string | null;
  /** Render size (the long side); tests use smaller. */
  long?: number;
};

export type StillRender = { ratio: string; jpeg: Buffer; width: number; height: number; check: ImageCheck; qa: QaResult; report: RenderReport };
export type StillResult = {
  renders: StillRender[];
  design: StillDesign;
  kind: "scene" | "framed";
  fallback: "mask_poor" | "check_failed" | null;
  measure: ProductMeasure | null;
  mask: MaskQuality | null;
  profile: VisualProfile;
  interpretation: Interpretation;
};

/* ---------- library photo scenes, scored per product ---------- */

const statsCache = new Map<string, SceneStats>();
async function statsOf(e: LibraryScene & { file: string }): Promise<SceneStats | null> {
  const hit = statsCache.get(e.id);
  if (hit) return hit;
  try {
    const png = readFileSync(e.file);
    const s = await sceneSpotStats(png, e.surface);
    statsCache.set(e.id, s);
    return s;
  } catch {
    return null;
  }
}

export type ScoredScene = { entry: LibraryScene & { file: string }; score: number; why: string[] };
/** Every library photo scene scored for this product (best first). Only ≥ SCENE_FIT_MIN may carry it. */
export async function scoreScenes(library: LibraryScenes | null, facts: ProductLookFacts | null, o: { category: string | null; season: string | null; exclude?: readonly (string | null | undefined)[] }): Promise<ScoredScene[]> {
  if (!library) return [];
  const out: ScoredScene[] = [];
  for (const e of library.entries) {
    if (!("file" in e)) continue;
    if (o.exclude?.includes(e.id)) continue;
    const stats = await statsOf(e);
    if (!stats) continue;
    const fit = sceneFit({ entry: { id: e.id, surface: e.surface ?? null, light: e.light ?? null, seasons: e.seasons, categories: e.categories }, stats, product: facts, category: o.category, season: o.season });
    out.push({ entry: e, score: fit.score, why: fit.why });
  }
  return out.sort((a, b) => b.score - a.score);
}

/* ---------- fonts ---------- */

function fontsFor(family: LookFamily, typeIndex: number): StillWords["fonts"] & { names: { display: string; text: string } } {
  const t = lookType(family, typeIndex);
  const d = fontFace(t.display.font, t.display.weight), x = fontFace(t.text.font, t.text.weight);
  return { display: { family: d.family, style: d.style, path: d.path }, text: { family: x.family, style: x.style, path: x.path }, names: { display: `${d.family} ${d.style}`, text: `${x.family} ${x.style}` } };
}

/* ---------- the design ---------- */

export async function designStill(i: StillInput): Promise<StillResult> {
  await registerFonts();
  const b = i.business;
  const long = i.long ?? 1440;

  // 1. analysis: code measures; the provider may only add material + finish
  let measure: ProductMeasure | null = null;
  let mask: MaskQuality | null = null;
  let maskOk = true;
  const edgeHit = !!i.edges && Math.max(i.edges.top ?? 0, i.edges.bottom ?? 0, i.edges.left ?? 0, i.edges.right ?? 0) > 0.02;
  if (i.cutout) {
    mask = await maskQuality(i.cutout, { raw: i.rawMask ?? null, edgeHit });
    maskOk = maskVerdict(i.edgesDecided ? { ...mask, edgeHit: false } : mask).verdict === "good";
    measure = await measureProduct(i.photo, i.cutout, { edgeHit, mask: maskOk ? "good" : "poor" });
  }
  const facts: ProductLookFacts | null = measure?.facts ?? (await productFacts(await framedPrint(i.photo)).catch(() => null));
  let interpretation = UNKNOWN;
  if (i.analysis) {
    try {
      interpretation = await i.analysis.provider.interpret(i.analysis.ref, { mime: "image/jpeg", data: i.photo });
    } catch {
      interpretation = UNKNOWN;
    }
  }
  const materialWords = languageFacts(b.lang as LanguageCode)?.materialWords ?? {};
  const profile = visualProfile(measure?.facts ?? null, { quality: measure?.quality ?? null, words: b.words, materialWords });
  if (measure) {
    profile.contrast = { value: measure.contrast, source: "pixels", confidence: 0.9 };
    profile.temperature = { value: measure.temperature, source: "pixels", confidence: 0.8 };
    profile.resolution = { value: measure.resolution, source: "pixels", confidence: 1 };
    profile.box = { value: measure.box, source: "pixels", confidence: 0.9 };
    profile.orientation = { value: measure.orientation, source: "pixels", confidence: 0.9 };
  }
  // the vision's finish fills an unknown finish only (measured values win)
  if (profile.finish.value === "unknown" && (interpretation.finish.value === "glossy" || interpretation.finish.value === "matte")) {
    profile.finish = { value: interpretation.finish.value, source: "vision", confidence: interpretation.finish.confidence };
  }
  const business: BusinessInfo = { priceTier: priceTier(b.priceValue, b.shopPrices), tone: b.tone, audience: null, category: b.category };

  // 2. tips (never blocking)
  const tips: PhotoTipsResult | null = measure ? imageTipsFor(measure.measures, b.lang) : null;

  // 3. the direction
  const seed = hashSeed(i.seedKey);
  const framed = !i.cutout || !maskOk;
  const scored = i.cutout && maskOk ? await scoreScenes(i.library, facts, { category: b.category, season: b.season }) : [];
  const bestScene = scored.find((s) => s.score >= SCENE_FIT_MIN && !i.recentSets?.includes(s.entry.id)) ?? null;
  const paid = !!i.paidBackground;
  const kept = i.keep ? parseLookId(i.keep.look.id) : null;
  const materials = profile.materials.value === "unknown" ? [] : profile.materials.value;
  const pick = kept
    ? { id: i.keep!.look.id, family: kept.family, variant: kept.variant, why: i.keep!.look.why }
    : pickLook({ product: facts, materials, category: business.category, tone: business.tone, tier: business.priceTier, suggested: bestScene && bestScene.score >= 0.8 ? "photo_scene" : null, photoScenes: !!bestScene || paid, seed, recent: i.recentLooks });
  let family: LookFamily = pick.family;
  const why = [...pick.why];
  if (scored.length) why.push(`library photo scenes scored for this product: best ${scored.slice(0, 3).map((x) => `${x.entry.id} ${x.score}`).join(", ")} (use needs ≥ ${SCENE_FIT_MIN}; ${scored.filter((x) => x.score >= SCENE_FIT_MIN).length} of ${scored.length} pass)`);

  // 4. the background
  const view = facts?.view ?? null;
  const drawnFamily = (f: LookFamily): DrawnFamily => (f === "photo_scene" ? (facts && facts.lightness < 0.45 ? "clean_minimal" : "fresh_daylight") : f);
  let set: StillSet | null = null;
  let background: StillBackground = { source: "drawn", ref: "", label: "" };
  let photoScene: { png: Buffer; surface: [number, number] | null; lightX: number | null } | null = null;
  const keptBg = i.keep?.background ?? null;
  if (family === "photo_scene" && !paid) {
    const use = keptBg?.source === "library" ? scored.find((s) => s.entry.id === keptBg.ref) ?? bestScene : bestScene;
    if (use && use.score >= SCENE_FIT_MIN) {
      photoScene = { png: readFileSync(use.entry.file), surface: use.entry.surface ?? null, lightX: use.entry.light === "left" ? 0.2 : use.entry.light === "right" ? 0.8 : null };
      background = { source: "library", ref: use.entry.id, label: use.entry.label, score: use.score };
      why.push(`scene ${use.entry.id} scored ${use.score} (≥ ${SCENE_FIT_MIN}): ${use.why.slice(0, 3).join("; ")}`);
    } else {
      family = drawnFamily(family);
      why.push(`no library scene scores ≥ ${SCENE_FIT_MIN} (best ${scored[0]?.score ?? "none"}), so a drawn ${family} set`);
    }
  }
  if (family !== "photo_scene" || paid) {
    const df = drawnFamily(family);
    set = (i.keep?.set ? stillSet(i.keep.set) : null) ?? pickSet(df, seed, view, i.recentSets ?? []);
  }
  const variant = kept ? kept.variant : pick.family === family ? pick.variant : 0;
  const params: StillParams = (i.keep?.params as StillParams | undefined) ?? stillParams(family, hashSeed(`${i.seedKey}:params`), { facts, quality: measure?.quality ?? null, surface: set?.surface ?? null });
  const palette: Palette = lookPalette(family === "photo_scene" ? "clean_minimal" : family, variant, facts, b.brand);
  const fonts = fontsFor(family, params.type);
  const type = lookType(family, params.type);
  const words: StillWords | null = b.name || b.price || b.logo ? { headline: b.name, price: b.price, logo: b.logo, type, fonts, fallback: { font: b.font, rtl: b.rtl } } : null;

  // the production background: one per ratio's shape from the look's prompt; drawn when it fails
  let paidScenes: Map<string, SceneResult> | null = null;
  if (paid && !photoScene) {
    paidScenes = new Map();
    const prompt = stillScenePrompt(family, set, { lightX: params.lightX, category: b.category });
    try {
      const r = await i.paidBackground!(prompt, i.ratios[0]);
      if (r) { paidScenes.set("*", r); background = { source: r.provider === "fake" ? "fake" : "openai", ref: r.id, label: r.label }; }
    } catch {
      paidScenes = null;
    }
    if (!paidScenes?.size) { paidScenes = null; why.push("the background service didn't answer: a drawn set"); }
  }
  if (background.source === "drawn" && set) background = { source: "drawn", ref: set.id, label: `${set.stand} on ${set.wall} wall, ${set.surface}` };

  // 5–6. every ratio, with QA and bounded retries
  const renders: StillRender[] = [];
  const formats: StillDesign["formats"] = [];
  let tries = 0;
  let kind: "scene" | "framed" = framed ? "framed" : "scene";
  let fallback: StillResult["fallback"] = i.cutout && !maskOk ? "mask_poor" : null;
  const allowed = { name: b.name, price: b.price, initials: b.initials, logo: !!b.logo };
  const runAll = async () => {
  for (const ratio of i.ratios) {
    const { width, height } = renderSize(ratio, long);
    let p = params;
    let s = set;
    let done: { c: StillComposed; qa: QaResult; report: RenderReport; layout: ReturnType<typeof stillLayout> } | null = null;
    for (let t = 0; t < 3 && !done; t++) {
      const asFramed = kind === "framed" || t === 2;
      const aspect = asFramed ? (await sizeOf(i.photo)).aspect : facts?.aspect ?? 1;
      const layout = stillLayout(width, height, p, { safe: imageSafe(i.platforms, width, height), productAspect: aspect, words: !!(b.name || b.price), logo: !!b.logo });
      const common = { width, height, family: photoScene || paidScenes ? family : drawnFamily(family), set: s, palette, params: p, layout, seed, view, facts, words, ratio };
      const bg = photoScene ? { png: photoScene.png, surface: photoScene.surface, lightX: photoScene.lightX } : paidScenes?.get("*") ? { png: paidScenes.get("*")!.png, surface: paidScenes.get("*")!.surface ?? null, lightX: null } : null;
      if (!s && !bg) s = pickSet(drawnFamily(family), seed, view);
      const opts = { ...common, set: s, background: bg };
      let c: StillComposed;
      let check: ImageCheck;
      try {
        if (asFramed) {
          c = await composeStillFramed({ ...opts, photo: i.photo });
          check = await checkStill(c.jpeg, { cutout: await framedPrint(i.photo), placed: c.product!, gain: [1, 1, 1] });
        } else {
          c = await composeStill({ ...opts, cutout: i.cutout! });
          // the independent check: re-derived from the owner's cut-out and the allowed gain
          check = await checkStill(c.jpeg, { cutout: i.cutout!, placed: c.product!, gain: c.gain });
        }
      } catch (e) {
        // a layout that would put words over the product: the next try with smaller words
        tries++;
        p = { ...p, headline: p.headline * 0.85, scale: Math.max(0.8, p.scale * 0.92) };
        if (t === 1 && !asFramed) why.push(`render ${ratio} try ${t + 1}: ${(e as Error).message}`);
        continue;
      }
      const report: RenderReport = { ...c.report, check };
      const qa = stillQa(report, allowed);
      if (qa.ok) { done = { c, qa, report, layout }; if (asFramed && kind === "scene") { kind = "framed"; fallback = "check_failed"; } break; }
      tries++;
      // next try: the next set, smaller words and product
      p = { ...p, headline: p.headline * 0.85, scale: Math.max(0.8, p.scale * 0.92) };
      if (s && !bg) s = pickSet(drawnFamily(family), seed + t + 1, view, [s.id]);
      if (t === 2) done = { c, qa, report, layout };
    }
    if (!done) throw new Error(`The image for ${ratio} couldn't be made.`);
    renders.push({ ratio, jpeg: done.c.jpeg, width: done.c.width, height: done.c.height, check: done.report.check, qa: done.qa, report: done.report });
    formats.push({ ratio, format: done.layout.format, product: done.c.product!, groundY: done.layout.groundY, text: done.layout.text, textAlign: done.layout.textAlign, logo: done.layout.logo });
  }

  };
  await runAll();
  // one ratio fell back to the framed photo: every ratio framed, so the post's images agree
  if (kind === "framed" && !framed && renders.length) {
    renders.length = 0;
    formats.length = 0;
    await runAll();
  }
  const failed = [...new Set(renders.flatMap((r) => r.qa.checks.filter((c) => !c.ok).map((c) => `${r.ratio} ${c.id}`)))];
  const design: StillDesign = {
    v: STILL_DESIGN_VERSION,
    look: { id: `${family}:${variant}`, family, variant, name: LOOKS[family].name, why },
    set: set?.id ?? null,
    params,
    background,
    palette,
    type: { display: fonts.names.display, text: fonts.names.text, upper: type.upper, tracking: type.tracking },
    seed,
    formats,
    photoId: i.photoId ?? null,
    maskId: i.maskId ?? null,
    analysis: { by: i.analysis?.provider.name === "vision" ? "code+vision" : "code", profile: { ...profile, interpretation } as unknown as Record<string, unknown> },
    business: { ...business, name: b.name, price: b.price, brandColour: b.brand },
    tips,
    qa: { ok: renders.every((r) => r.qa.ok), failed, tries },
  };
  return { renders, design, kind, fallback, measure, mask, profile, interpretation };
}

async function sizeOf(photo: Buffer): Promise<{ aspect: number }> {
  const m = await imageSize(photo);
  return { aspect: m.height / m.width };
}
