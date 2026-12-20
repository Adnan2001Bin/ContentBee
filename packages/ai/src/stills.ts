/* The still-image designer (A7.5, specs/ai/architecture.md §23): DB-free, so the engine, the tests and the sample
   harness run the same code. AI suggests, code decides:

     1. analysis: code measures the product and the photo (media/stills.ts measureProduct, maskQuality); a
        ProductAnalysisProvider may add the material and the finish with evidence (else "unknown")
     2. tips for the owner (never blocking), from the measurements, in the workspace's language
     2b. the presentation (rules/presentation.ts): studio, close-up, lifestyle, full photo or flat lay; the analysis
        suggests, code validates against this photo and rotates across posts; chosen before the look
     3. the direction: one look system with the videos (rules/looks.ts pickLook: product + business, seeded per
        product + post + attempt, rotated against the workspace's recent images and videos); a re-render keeps it
     4. the background: a library photo scene only when it scores well for this product (sceneFit ≥ SCENE_FIT_MIN), the
        production background service (per-look prompt, empty spot), or a drawn environment (plinths, steps, blocks,
        splits, window light, textures, props)
     5. a layout per format (not a crop), the product with its shadows, the words in the look's type
     6. QA (rules/still-design.ts stillQa, deterministic; the product check re-derived independently); a failing render
        is made again with the next set and smaller words (bounded); a product that melts into the set (edge separation)
        gets a contrasting look; the last resort is the full-photo design (the owner's photo full-bleed under a band) */
import { readFileSync } from "node:fs";
import { checkStill, edgeRoughness, ROUGH_GLASS, composeFlatLay, composeStill, composeStillFullBleed, cutoutPreview, framedPrint, imageSize, maskQuality, measureProduct, productFacts, saliencyBox, sceneSpotStats, type ProductMeasure, type StillComposed, type StillWords } from "@contentbee/media";
import { fontFace, registerFonts } from "@contentbee/video";
import { languageFacts } from "@contentbee/shared/markets/language-facts";
import type { LanguageCode } from "@contentbee/shared/markets/types";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { hashSeed, renderSize, type EdgeContact, type ImageCheck } from "@contentbee/shared/rules/images";
import { businessInfo, visualProfile, type BusinessInfo, type VisualProfile } from "@contentbee/shared/rules/look-params";
import { hexToRgb, LOOKS, lookPalette, luminance, parseLookId, pickLook, type DrawnFamily, type LookFamily, type Palette, type ProductLookFacts } from "@contentbee/shared/rules/looks";
import {
  avoidFamilies, contrastFamily, imageSafe, imageTipsFor, lookType, maskVerdict, pickSet, SCENE_FIT_MIN, sceneFit, stillLayout, stillParams, stillQa, stillScenePrompt, stillSet, STILL_DESIGN_VERSION,
  type MaskQuality, type PhotoTipsResult, type SceneStats, type QaResult, type RenderReport, type StillBackground, type StillDesign, type StillParams, type StillSet,
} from "@contentbee/shared/rules/still-design";
import { CLOSEUP_FILL, familiesFor, flatItem, LIFESTYLE_SETS, pickPresentation, type Presentation, type PresentationPick } from "@contentbee/shared/rules/presentation";
import { FLAT_SETS } from "@contentbee/shared/rules/still-design";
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
  /** A chosen look ("family:variant"): used instead of the pick (the owner's choice, previews). */
  look?: string | null;
  /** "exact": the rule before 2026-12-19, only for side-by-side previews. Default: recognisably the same product. */
  rule?: "same" | "exact";
  /** A chosen presentation (the owner's, previews); used when this photo can carry it. */
  presentation?: Presentation | null;
  /** The presentations of the workspace's recent images, most recent first (the rotation). */
  recentPresentations?: readonly (string | null | undefined)[];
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

/** A second disconnected part at least this share of the main one: the cut-out holds more than one object. */
export const EXTRA_PART = 0.15;

/** (A8.5 fix 1) Step 1 of the design, shared by images and videos: code measures the product and the photo, the
 *  analysis provider may add the material and the finish (with evidence) and say the cut-out holds more than the
 *  product; the visual profile and the business info are separate records. */
export type StillAnalysis = {
  measure: ProductMeasure | null;
  mask: MaskQuality | null;
  /** The cut-out can be placed on a set (a clean outline that holds only the product). */
  maskOk: boolean;
  extra: boolean;
  /** (A8.5 fix 1) The outline's roughness when a see-through product's cut-out was refused for it (else null). */
  roughGlass: number | null;
  facts: ProductLookFacts | null;
  profile: VisualProfile;
  business: BusinessInfo;
  interpretation: Interpretation;
  visionAnswered: boolean;
};
export async function analyseStill(i: Pick<StillInput, "photo" | "cutout" | "rawMask" | "edges" | "edgesDecided" | "analysis"> & { business: Pick<StillBusiness, "name" | "category" | "words" | "lang" | "priceValue" | "shopPrices" | "tone"> }): Promise<StillAnalysis> {
  const b = i.business;
  let measure: ProductMeasure | null = null;
  let mask: MaskQuality | null = null;
  let maskOk = true;
  const edgeHit = !!i.edges && Math.max(i.edges.top ?? 0, i.edges.bottom ?? 0, i.edges.left ?? 0, i.edges.right ?? 0) > 0.02;
  if (i.cutout) {
    mask = await maskQuality(i.cutout, { raw: i.rawMask ?? null, edgeHit });
    const mv = maskVerdict(i.edgesDecided ? { ...mask, edgeHit: false } : mask);
    maskOk = mv.verdict === "good";
    measure = await measureProduct(i.photo, i.cutout, { edgeHit, mask: maskOk ? "good" : "poor" });
    // (A7.5 browser test) the outline says more than the product was cut out (a stand, furniture): the "extra" tip
    if (mv.extra) measure.measures = { ...measure.measures, extra: true };
  }
  const facts: ProductLookFacts | null = measure?.facts ?? (await productFacts(await framedPrint(i.photo)).catch(() => null));
  let interpretation = UNKNOWN;
  // (A7.5 browser test) whether vision actually answered (over budget or failed: the code analysis decides alone)
  let visionAnswered = false;
  if (i.analysis) {
    try {
      const cut = i.cutout ? { cutout: { mime: "image/jpeg" as const, data: await cutoutPreview(i.cutout) }, name: b.name, category: b.category } : null;
      interpretation = await i.analysis.provider.interpret(i.analysis.ref, { mime: "image/jpeg", data: i.photo }, cut);
      visionAnswered = i.analysis.provider.name === "vision";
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
  const business = businessInfo({ price: b.priceValue, shopPrices: b.shopPrices, tone: b.tone, category: b.category });

  // the cut-out holds more than the product (a stand, a bust, a stool): a second large part, or the vision says so
  // with confidence. It can't be composed honestly as "the product": the full-photo design, with a tip.
  const extra = !!measure && maskOk && (measure.secondPart >= EXTRA_PART || interpretation.onlyProduct.value === false);
  if (extra && measure) {
    maskOk = false;
    measure.measures = { ...measure.measures, extra: true };
  }
  // (A8.5 fix 1) clear glass with a ragged outline (its edges sit near half alpha, so a cut-out service tears them):
  // its edge would show against any set, so the owner's whole photo is used (the photo tip says why)
  let roughGlass: number | null = null;
  if (i.cutout && maskOk && profile.transparency.value === "clear") {
    const r = await edgeRoughness(i.cutout).catch(() => 0);
    if (r > ROUGH_GLASS) {
      roughGlass = r;
      maskOk = false;
      if (measure) measure.measures = { ...measure.measures, mask: "poor" };
    }
  }
  return { measure, mask, maskOk, extra, roughGlass, facts, profile, business, interpretation, visionAnswered };
}

/** Whether the product reads as glossy (specular lift and sheen): the measured shine, or a glossy/metallic finish, or a
 *  glass, metal or ceramic body (shared by images and videos). */
export function glossyProduct(facts: ProductLookFacts | null, profile: VisualProfile): boolean {
  const clear = profile.transparency.value === "clear";
  return (facts?.shine ?? 0) >= 0.03 || ["glossy", "metallic", "transparent"].includes(profile.finish.value as string) || (profile.materials.value !== "unknown" && profile.materials.value.some((m) => m === "transparent" || m === "metal" || m === "ceramic" || m === "glossy")) || clear;
}

export async function designStill(i: StillInput): Promise<StillResult> {
  await registerFonts();
  const b = i.business;
  const long = i.long ?? 1440;

  // 1. analysis: code measures; the provider may only add material + finish
  const an = await analyseStill(i);
  const { measure, mask, extra, facts, profile, business, interpretation, visionAnswered } = an;
  const maskOk = an.maskOk;

  // 2. tips (never blocking)
  const tips: PhotoTipsResult | null = measure ? imageTipsFor(measure.measures, b.lang) : null;

  // 3. the direction
  const seed = hashSeed(i.seedKey);
  const scored = i.cutout && maskOk ? await scoreScenes(i.library, facts, { category: b.category, season: b.season }) : [];
  const bestScene = scored.find((s) => s.score >= SCENE_FIT_MIN && !i.recentSets?.includes(s.entry.id)) ?? null;
  // the presentation, before the look: the analysis's suggestions, validated against this photo, rotated
  const photoSize = measure ? measure.resolution : await imageSize(i.photo);
  const box = measure?.box ?? { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };
  const presentation: PresentationPick = pickPresentation({
    suggestions: interpretation.presentations,
    category: b.category,
    ctx: { maskOk: !!i.cutout && maskOk, productPx: Math.round(Math.min(box.w * photoSize.width, box.h * photoSize.height)), sharpness: measure?.quality.sharpness ?? 0, view: facts?.view ?? null, bestScene: bestScene?.score ?? null, sceneMin: SCENE_FIT_MIN, flat: flatItem(b.category, facts?.view ?? null, facts?.aspect ?? null), boxMax: measure ? Math.max(box.w, box.h) : 1 },
    seed: hashSeed(`${i.seedKey}:presentation`),
    recent: i.recentPresentations ?? [],
    kept: i.keep?.presentation?.type ?? null,
    chosen: i.presentation ?? null,
  });
  const pres = presentation.type;
  // a close-up or the full photo shows the owner's photo itself (cropped, graded), not the cut-out
  const photoBased = pres === "closeup" || pres === "full_photo";
  const framed = !i.cutout || !maskOk || photoBased;
  const paid = !!i.paidBackground;
  const kept = i.keep ? parseLookId(i.keep.look.id) : null;
  const materials = profile.materials.value === "unknown" ? [] : profile.materials.value;
  const clear = profile.transparency.value === "clear";
  const avoided = avoidFamilies(facts, { clear, backdrop: measure?.backdrop ?? null });
  // the presentation narrows the looks: a lifestyle scene needs a room-like look, a flat lay a drawn surface
  const fits = familiesFor(pres);
  const presAvoid = (Object.keys(LOOKS) as LookFamily[]).filter((f) => (fits !== "any" && !fits.includes(f)) || (pres === "flat_lay" && f === "photo_scene"));
  const chosen = !kept && i.look ? parseLookId(i.look) : null;
  const pick = kept
    ? { id: i.keep!.look.id, family: kept.family, variant: kept.variant, why: i.keep!.look.why }
    : chosen ? { id: i.look!, family: chosen.family, variant: chosen.variant, why: ["the chosen look"] }
    : pickLook({ product: facts, materials, category: business.category, tone: business.tone, tier: business.priceTier, suggested: bestScene && bestScene.score >= 0.8 ? "photo_scene" : null, photoScenes: (!!bestScene || paid) && pres !== "flat_lay", seed, recent: i.recentLooks, avoid: [...avoided.avoid, ...presAvoid] });
  let family: LookFamily = pick.family;
  const why = kept ? [...pick.why] : [...presentation.why.map((x) => `presentation: ${x}`), ...pick.why, ...avoided.why];
  if (an.roughGlass != null) why.push(`clear glass with a ragged cut-out outline (roughness ${an.roughGlass} > ${ROUGH_GLASS}): the full-photo design`);
  if (extra) why.push(`the cut-out holds more than the product (${interpretation.onlyProduct.extras ?? `a second part ${measure?.secondPart}`}): the full-photo design`);
  if (scored.length) why.push(`library photo scenes scored for this product: best ${scored.slice(0, 3).map((x) => `${x.entry.id} ${x.score}`).join(", ")} (use needs ≥ ${SCENE_FIT_MIN}; ${scored.filter((x) => x.score >= SCENE_FIT_MIN).length} of ${scored.length} pass)`);

  // 4. the background (and everything that follows from the look: set, parameters, palette, type)
  const view = facts?.view ?? null;
  const drawnFamily = (f: LookFamily): DrawnFamily => (f === "photo_scene" ? (facts && facts.lightness < 0.45 ? "clean_minimal" : "fresh_daylight") : f);
  let set: StillSet | null = null;
  let background: StillBackground = { source: "drawn", ref: "", label: "" };
  let photoScene: { png: Buffer; surface: [number, number] | null; lightX: number | null } | null = null;
  let variant = 0;
  let params!: StillParams;
  let palette!: Palette;
  let fonts!: ReturnType<typeof fontsFor>;
  let type!: ReturnType<typeof lookType>;
  let words: StillWords | null = null;
  let paidScenes: Map<string, SceneResult> | null = null;
  const keptBg = i.keep?.background ?? null;
  const direct = async (switched: boolean) => {
    set = null;
    photoScene = null;
    background = { source: "drawn", ref: "", label: "" };
    if (family === "photo_scene" && !paid && pres !== "flat_lay") {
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
      const life = pres === "lifestyle" ? (LIFESTYLE_SETS[df] ?? []).map((id) => stillSet(id)).filter((x): x is StillSet => !!x) : [];
      const lifeFresh = life.filter((x) => !i.recentSets?.includes(x.id));
      set = (!switched && i.keep?.set ? stillSet(i.keep.set) : null)
        ?? (pres === "flat_lay" ? FLAT_SETS[df] : null)
        ?? (life.length ? (lifeFresh.length ? lifeFresh : life)[Math.floor((seed >>> 0) / 7919) % (lifeFresh.length || life.length)] : null)
        ?? pickSet(df, seed, view, i.recentSets ?? []);
    }
    variant = kept && !switched ? kept.variant : pick.family === family ? pick.variant : 0;
    params = (!switched ? (i.keep?.params as StillParams | undefined) : undefined) ?? stillParams(family, hashSeed(`${i.seedKey}:params`), { facts, quality: measure?.quality ?? null, surface: set?.surface ?? null });
    palette = lookPalette(family === "photo_scene" ? "clean_minimal" : family, variant, facts, b.brand);
    // a variant's own tone can differ from its family's (a dark-walled minimal set): the same rules on the palette
    // itself, so clear glass shot on a light backdrop never stands on a dark wall, nor a light product on a light one
    const pf = family === "photo_scene" ? "clean_minimal" : family;
    const clash = (pl: Palette) => {
      const wall = (luminance(hexToRgb(pl.wall[0])) + luminance(hexToRgb(pl.wall[1]))) / 2;
      // (clear glass shows the scene through it under the same-product rule: any wall; the exact rule keeps it light)
      return (i.rule === "exact" && clear && (measure?.backdrop ?? 0) >= 0.7 && wall < 0.45) || (!clear && !!facts && facts.lightness >= 0.7 && facts.saturation < 0.3 && wall > 0.7);
    };
    if (!photoScene && clash(palette) && !(kept && !switched) && !chosen) {
      for (let v = 0; v < LOOKS[pf].variants.length; v++) {
        const alt = lookPalette(pf, v, facts, b.brand);
        if (!clash(alt)) { why.push(`variant ${variant} of ${pf} clashes with this photo (wall tone): variant ${v}`); variant = v; palette = alt; break; }
      }
    }
    fonts = fontsFor(family, params.type);
    type = lookType(family, params.type);
    words = b.name || b.price || b.logo ? { headline: b.name, price: b.price, logo: b.logo, type, fonts, fallback: { font: b.font, rtl: b.rtl } } : null;
    // the production background: one per ratio's shape from the look's prompt; drawn when it fails
    paidScenes = null;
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
    const st = set as StillSet | null;
    if (background.source === "drawn" && st) background = { source: "drawn", ref: st.id, label: `${st.stand} on ${st.wall} wall, ${st.surface}` };
  };
  await direct(false);

  // 5–6. every ratio, with QA and bounded retries
  const renders: StillRender[] = [];
  const formats: StillDesign["formats"] = [];
  let tries = 0;
  let kind: "scene" | "framed" = framed ? "framed" : "scene";
  // (A7.5 browser test) a poor cut-out is named even when the full photo was the presentation picked for it
  let fallback: StillResult["fallback"] = i.cutout && !maskOk ? "mask_poor" : null;
  let melted = false;
  // clear glass: its see-through area shows the scene (same-product rule), found by the photo's backdrop colour
  const glass = clear && measure && i.rule !== "exact" ? { backdrop: measure.backdropRgb } : null;
  // glossy (specular lift and sheen): the measured shine, or a glossy/metallic finish, or a glass, metal or ceramic body
  const glossy = glossyProduct(facts, profile);
  const allowed = { name: b.name, price: b.price, initials: b.initials, logo: !!b.logo };
  // (A7.5 browser test) the full photo keeps its words clear of the subject: the clean cut-out's box; else the poor
  // cut-out's own box (it holds the product and what came with it) unless it is almost the whole photo; else where the
  // photo's detail is (saliency); else none (a plain cover crop)
  let subject: { x: number; y: number; w: number; h: number } | null | undefined;
  const subjectBox = async () => {
    if (subject !== undefined) return subject;
    const own = i.cutout && measure ? measure.box : null;
    subject = i.cutout && maskOk ? own : own && own.w * own.h <= 0.85 ? own : await saliencyBox(i.photo).catch(() => null);
    return subject;
  };
  const runAll = async (canSwitch: boolean) => {
  for (const ratio of i.ratios) {
    // (CI e2e) let the process answer other work between formats (the pixel loops are synchronous)
    await new Promise<void>((r) => setImmediate(r));
    const { width, height } = renderSize(ratio, long);
    let p = params;
    let s = set as StillSet | null;
    let done: { c: StillComposed; qa: QaResult; report: RenderReport; layout: ReturnType<typeof stillLayout> } | null = null;
    for (let t = 0; t < 3 && !done; t++) {
      const asFramed = kind === "framed" || t === 2;
      const aspect = asFramed ? (await sizeOf(i.photo)).aspect : facts?.aspect ?? 1;
      const layout = stillLayout(width, height, p, { safe: imageSafe(i.platforms, width, height), productAspect: aspect, words: !!(b.name || b.price), logo: !!b.logo });
      const ps = photoScene as { png: Buffer; surface: [number, number] | null; lightX: number | null } | null;
      const paidBg = (paidScenes as Map<string, SceneResult> | null)?.get("*") ?? null;
      const common = { width, height, family: ps || paidBg ? family : drawnFamily(family), set: s, palette, params: p, layout, seed, view, facts, words, ratio };
      const bg = ps ? { png: ps.png, surface: ps.surface, lightX: ps.lightX } : paidBg ? { png: paidBg.png, surface: paidBg.surface ?? null, lightX: null } : null;
      if (!s && !bg) s = pickSet(drawnFamily(family), seed, view);
      const opts = { ...common, set: s, background: bg };
      let c: StillComposed;
      let check: ImageCheck;
      try {
        if (asFramed) {
          // the full-photo design: the owner's whole photo, graded with one allowed gain, under the look's band
          const fb = await composeStillFullBleed({ ...common, family: drawnFamily(family), photo: i.photo, focus: await subjectBox(), estimate: !(i.cutout && maskOk), closeup: pres === "closeup" && kind === "framed" ? CLOSEUP_FILL : null });
          c = fb;
          check = await checkStill(fb.jpeg, { cutout: fb.source, placed: fb.product!, layer: fb.layer! });
        } else if (pres === "flat_lay" && s?.topView) {
          c = await composeFlatLay({ ...common, set: s, cutout: i.cutout!, glass, glossy });
          check = await checkStill(c.jpeg, { cutout: i.cutout!, placed: c.product!, layer: c.layer!, glass });
        } else {
          c = await composeStill({ ...opts, cutout: i.cutout!, glass, glossy, rule: i.rule ?? "same" });
          // the independent check: recognisably the same product as the owner's cut-out (the exact rule: the
          // composer's own pixel check)
          check = i.rule === "exact" ? c.report.check : await checkStill(c.jpeg, { cutout: i.cutout!, placed: c.product!, layer: c.layer!, glass });
        }
      } catch (e) {
        // a layout that would put words over the product: the next try with smaller words
        tries++;
        p = { ...p, headline: p.headline * 0.85, scale: Math.max(0.8, p.scale * 0.92) };
        if (t === 1 && !asFramed) why.push(`render ${ratio} try ${t + 1}: ${(e as Error).message}`);
        continue;
      }
      const report: RenderReport = { ...c.report, check, clear };
      // (the exact rule's side-by-side previews keep the old rim glow: not judged by the halo rule made after it)
      const qa = stillQa(i.rule === "exact" ? { ...report, outlineGlow: null } : report, allowed);
      if (qa.ok) { done = { c, qa, report, layout: c.layout }; if (asFramed && kind === "scene") { kind = "framed"; fallback = "check_failed"; } break; }
      tries++;
      why.push(`render ${ratio} try ${t + 1}${asFramed ? " (full photo)" : ""} failed: ${qa.checks.filter((x) => !x.ok && x.hard).map((x) => `${x.id} (${x.note})`).join("; ")}`);
      // the product melts into the set (its outline barely differs from what's around it): a contrasting look for
      // every format (not a note, not a smaller product)
      if (canSwitch && !asFramed && qa.checks.some((x) => x.id === "edge_separation" && !x.ok)) {
        melted = true;
        why.push(`render ${ratio}: the product melts into the ${family} set (${report.edgeSeparation} across its outline): a contrasting look`);
        return;
      }
      // next try: the next set, smaller words and product
      p = { ...p, headline: p.headline * 0.85, scale: Math.max(0.8, p.scale * 0.92) };
      if (s && !bg && !s.topView) s = pickSet(drawnFamily(family), seed + t + 1, view, [s.id]);
      if (t === 2) done = { c, qa, report, layout: c.layout };
    }
    if (!done) throw new Error(`The image for ${ratio} couldn't be made.`);
    renders.push({ ratio, jpeg: done.c.jpeg, width: done.c.width, height: done.c.height, check: done.report.check, qa: done.qa, report: done.report });
    formats.push({ ratio, format: done.layout.format, product: done.c.product!, groundY: done.layout.groundY, text: done.layout.text, textAlign: done.layout.textAlign, logo: done.layout.logo });
  }
  };
  // a kept or chosen look is never switched (the owner chose it); its retries change the set, then the full photo
  await runAll(!i.keep && !chosen);
  if (melted) {
    renders.length = 0;
    formats.length = 0;
    tries++;
    family = contrastFamily(facts ?? { lightness: 0.5 }, drawnFamily(family), clear);
    await direct(true);
    await runAll(false);
  }
  // one ratio fell back to the full-photo design: every ratio the same, so the post's images agree
  if (kind === "framed" && !framed && renders.length) {
    renders.length = 0;
    formats.length = 0;
    await runAll(false);
  }
  const failed = [...new Set(renders.flatMap((r) => r.qa.checks.filter((c) => !c.ok).map((c) => `${r.ratio} ${c.id}`)))];
  const design: StillDesign = {
    v: STILL_DESIGN_VERSION,
    look: { id: `${family}:${variant}`, family, variant, name: LOOKS[family].name, why },
    set: (set as StillSet | null)?.id ?? null,
    params,
    background,
    palette,
    type: { display: fonts.names.display, text: fonts.names.text, upper: type.upper, tracking: type.tracking },
    seed,
    formats,
    photoId: i.photoId ?? null,
    maskId: i.maskId ?? null,
    analysis: { by: visionAnswered ? "code+vision" : "code", profile: { ...profile, interpretation } as unknown as Record<string, unknown> },
    business: { ...business, name: b.name, price: b.price, brandColour: b.brand },
    tips,
    qa: { ok: renders.every((r) => r.qa.ok), failed, tries },
    // the full photo forced by a failed render is a fallback, not the presentation
    presentation: { type: kind === "framed" && !photoBased ? "full_photo" : pres, source: kind === "framed" && !photoBased ? "rules" : presentation.source, why: presentation.why },
  };
  // a chosen close-up or full photo is a designed image, not a fallback
  return { renders, design, kind: photoBased && i.cutout && maskOk ? "scene" : kind, fallback, measure, mask, profile, interpretation };
}

async function sizeOf(photo: Buffer): Promise<{ aspect: number }> {
  const m = await imageSize(photo);
  return { aspect: m.height / m.width };
}
