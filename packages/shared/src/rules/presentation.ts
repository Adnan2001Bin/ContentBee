/* Presentation type per product (A7.5 fix round, owner-approved 2026-12-19): how the product is shown, decided before
   the look. "AI suggests, code decides": the product analysis (vision) may suggest 2–3 types with reasons; code keeps
   only the ones this photo can carry (cut-out quality, resolution, a scene that scores, the type being enabled), rotates
   among them across posts, and falls back to the category's rule table when there is no usable suggestion.
   Shared by images (A7.5) and, later, videos (A8.5), like the look system. Pure code: no I/O. */
import type { PhotoView } from "./looks";

export const PRESENTATION_TYPES = ["studio", "closeup", "lifestyle", "full_photo", "flat_lay", "on_model"] as const;
export type Presentation = (typeof PRESENTATION_TYPES)[number];

/** on_model needs AI models (always labelled as AI): a later chunk. Recorded so suggestions can name it; never picked. */
export const PRESENTATION_ENABLED: Record<Presentation, boolean> = { studio: true, closeup: true, lifestyle: true, full_photo: true, flat_lay: true, on_model: false };

export const PRESENTATION_LABEL: Record<Presentation, string> = {
  studio: "Studio product shot",
  closeup: "Close-up",
  lifestyle: "Lifestyle scene",
  full_photo: "Your full photo",
  flat_lay: "Flat lay",
  on_model: "On a model",
};

/** The code's own table by the workspace/product category (the language-independent category ids of the market
 *  packs; anything else falls to "default"). Best first. */
export const CATEGORY_PRESENTATIONS: Record<string, readonly Presentation[]> = {
  fashion: ["flat_lay", "studio", "closeup", "on_model"],
  clothing: ["flat_lay", "studio", "on_model"],
  accessories: ["closeup", "studio", "flat_lay"],
  jewellery: ["closeup", "studio"],
  beauty: ["studio", "closeup", "lifestyle"],
  home: ["lifestyle", "studio"],
  furniture: ["lifestyle", "studio"],
  food: ["full_photo", "closeup", "lifestyle"],
  electronics: ["studio", "lifestyle", "closeup"],
  default: ["studio", "lifestyle"],
};

/** What this photo can carry (measured by code). */
export type PresentationContext = {
  /** The cut-out is clean and holds only the product. */
  maskOk: boolean;
  /** The product's size in the photo: its box's shorter side in pixels (a close-up crops into it). */
  productPx: number;
  sharpness: number;
  view: PhotoView | null;
  /** The best library photo scene's score for this product (null: none). */
  bestScene: number | null;
  sceneMin: number;
  /** A flat item (clothing, a scarf, sunglasses, paper goods): may lie on a surface even when shot from the front. */
  flat: boolean;
  /** The product's box's larger side as a share of the photo's (0–1): a box that already fills the photo leaves a
   *  tight crop nothing to add. */
  boxMax?: number;
};

export const PRESENTATION_LIMITS = { closeupPx: 520, closeupSharpness: 0.22, closeupBoxMax: 0.65 } as const;

export function presentationValid(t: Presentation, c: PresentationContext): { ok: boolean; why: string } {
  if (!PRESENTATION_ENABLED[t]) return { ok: false, why: `${t} comes in a later chunk` };
  switch (t) {
    case "full_photo": return { ok: true, why: "always possible" };
    case "studio": return c.maskOk ? { ok: true, why: "clean cut-out" } : { ok: false, why: "the cut-out isn't clean" };
    case "lifestyle": return c.maskOk ? { ok: true, why: c.bestScene != null && c.bestScene >= c.sceneMin ? `a photo scene scores ${c.bestScene}` : "a drawn room-like set" } : { ok: false, why: "the cut-out isn't clean" };
    case "closeup":
      // a close-up crops tight to the product's box: it needs a clean cut-out (else the box isn't the product's) and
      // room to crop (a box that fills the photo already is the full photo)
      if (!c.maskOk) return { ok: false, why: "the cut-out isn't clean, so the product's box isn't known for a tight crop" };
      if (c.boxMax != null && c.boxMax > PRESENTATION_LIMITS.closeupBoxMax) return { ok: false, why: `the product already fills ${Math.round(c.boxMax * 100)} % of the photo (a tight crop adds nothing)` };
      if (c.productPx < PRESENTATION_LIMITS.closeupPx) return { ok: false, why: `the product is ${c.productPx} px in the photo (a close-up needs ${PRESENTATION_LIMITS.closeupPx})` };
      if (c.sharpness < PRESENTATION_LIMITS.closeupSharpness) return { ok: false, why: "the photo isn't sharp enough to zoom" };
      return { ok: true, why: "large and sharp enough to zoom" };
    case "flat_lay":
      if (!c.maskOk) return { ok: false, why: "the cut-out isn't clean" };
      return c.view === "top" || c.flat ? { ok: true, why: c.view === "top" ? "shot from above" : "a flat item" } : { ok: false, why: "not shot from above and not a flat item" };
    default: return { ok: false, why: "unknown" };
  }
}

export type PresentationSuggestion = { type: Presentation; reason: string };
export type PresentationPick = {
  type: Presentation;
  source: "vision" | "rules" | "kept" | "chosen";
  why: string[];
  /** The valid options considered, best first. */
  options: Presentation[];
};

/** Picks the presentation: a kept or chosen one wins (when valid); else the valid vision suggestions, else the
 *  category's table; rotated across posts (not the last one used while another is valid), weighted to the best. */
export function pickPresentation(i: {
  suggestions: readonly PresentationSuggestion[] | null | undefined;
  category: string | null;
  ctx: PresentationContext;
  seed: number;
  recent: readonly (string | null | undefined)[];
  kept?: Presentation | null;
  chosen?: Presentation | null;
}): PresentationPick {
  const why: string[] = [];
  for (const [t, source] of [[i.kept, "kept"], [i.chosen, "chosen"]] as const) {
    if (!t) continue;
    const v = presentationValid(t, i.ctx);
    if (v.ok) return { type: t, source, why: [`${source}: ${t}`], options: [t] };
    why.push(`${source} ${t} not possible: ${v.why}`);
  }
  const fromVision = (i.suggestions ?? []).filter((s) => PRESENTATION_TYPES.includes(s.type));
  const visionOk = fromVision.filter((s) => { const v = presentationValid(s.type, i.ctx); if (!v.ok) why.push(`suggested ${s.type} (${s.reason}) not possible: ${v.why}`); return v.ok; });
  const table = CATEGORY_PRESENTATIONS[(i.category ?? "").toLowerCase()] ?? CATEGORY_PRESENTATIONS.default;
  const tableOk = table.filter((t) => presentationValid(t, i.ctx).ok);
  let source: PresentationPick["source"] = "vision";
  let options = [...new Set(visionOk.map((s) => s.type))];
  if (!options.length) {
    source = "rules";
    options = tableOk.length ? [...tableOk] : [i.ctx.maskOk ? "studio" : "full_photo"];
    why.push(fromVision.length ? "no suggestion is possible: the category's table" : "no suggestion from the analysis: the category's table");
  } else {
    for (const s of visionOk) why.push(`suggested ${s.type}: ${s.reason}`);
    // one usable suggestion only: the table's next valid type joins it, so posts still rotate
    if (options.length < 2) { const extra = tableOk.find((t) => !options.includes(t)) ?? (i.ctx.maskOk ? null : "full_photo"); if (extra && extra !== options[0]) { options.push(extra); why.push(`${extra} from the category's table for variety`); } }
  }
  const pool = options.slice(0, 2);
  const last = i.recent.find((x): x is string => !!x) ?? null;
  const fresh = pool.filter((t) => t !== last);
  const list = fresh.length ? fresh : pool;
  const weights = list.map((_, k) => (k === 0 ? 2 : 1));
  let x = ((i.seed % 9973) / 9973) * weights.reduce((a, b) => a + b, 0);
  let k = 0;
  while (k < list.length - 1 && x >= weights[k]) { x -= weights[k]; k++; }
  const type = list[k];
  why.push(`picked ${type} from ${list.join(", ")}${last && fresh.length && fresh.length < pool.length ? ` (not ${last}: the last one)` : ""}`);
  return { type, source, why, options };
}

/** The look families a presentation can be shown in (the look is picked after the presentation). */
export function familiesFor(t: Presentation): "any" | readonly string[] {
  return t === "lifestyle" ? ["photo_scene", "warm_cosy", "fresh_daylight"] : "any";
}

/** Room-like drawn sets for a lifestyle presentation when no photo scene scores. */
export const LIFESTYLE_SETS: Record<string, readonly string[]> = { warm_cosy: ["wc-table", "wc-linen"], fresh_daylight: ["fd-window", "fd-leaves"] };

/** A flat item that can lie on a surface for a flat lay: shot from above, or a wearable/accessory category whose
 *  product isn't tall (a folded garment, sunglasses, a wallet). The category ids are the market packs' own. */
export const FLAT_CATEGORIES: readonly string[] = ["fashion", "clothing", "accessories", "jewellery"];
export function flatItem(category: string | null, view: PhotoView | null, aspect: number | null): boolean {
  if (view === "top") return true;
  return FLAT_CATEGORIES.includes((category ?? "").toLowerCase()) && aspect != null && aspect <= 1.25;
}

/** A close-up crops tight to the product's whole box: the box fills this share of the frame's room for the product
 *  (owner: about 60–80 %), never cut off. */
export const CLOSEUP_FILL = 0.7;
