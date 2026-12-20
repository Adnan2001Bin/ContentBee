/* (A8.5 fix 1) A video's product plates on the shared still system (specs/ai/architecture.md §22.4, §23): the same
   analysis, presentation types, looks, built sets, relight, mask clean-up, same-product check and QA as the post's
   images, so a post's image and video read as one campaign. A plate is drawn at the video's plate size with no words
   (the renderer draws them in their zones, over the plate):

     - studio, lifestyle: the relit cut-out standing on a built set (composeStill), its set and its product layer apart
       so Remotion can draw the look's ambient motion between them;
     - flat lay: the cut-out lying on the family's top-down surface (composeFlatLay);
     - close-up, full photo (and every cut-out that can't be trusted): the owner's photo edge to edge (a cover crop,
       composeStillFullBleed), a soft gradient where the words go, never a frame or a card.

   Every relit plate passes the same-product check against the owner's cut-out and the still QA (no halo, no
   fragments or spurs, separation); a failing one is drawn again on the next set, then shown as the full photo. */
import { checkStill, composeFlatLay, composeStill, composeStillFullBleed, fadeForWords, saliencyBox, type Composed } from "@contentbee/media";
import type { Box } from "@contentbee/shared/rules/images";
import type { DrawnFamily, LookFamily, Palette } from "@contentbee/shared/rules/looks";
import { CLOSEUP_FILL, type Presentation } from "@contentbee/shared/rules/presentation";
import { formatClass, pickSet, stillQa, type QaResult, type StillLayout, type StillParams, type StillSet } from "@contentbee/shared/rules/still-design";
import { glossyProduct, type StillAnalysis } from "./stills";

/** A plate of one product for the video. `c.product` / `c.reference` are what the frame check compares the video's
 *  frames with (the plate's own product pixels: relit, or the owner's graded photo). */
export type VideoPlate = {
  c: Composed;
  /** The set alone and the product with its shadows (Remotion draws ambient motion between them); null: flat only. */
  split: { back: Buffer; front: Buffer } | null;
  /** What the plate shows (a full photo stands in for a refused cut-out: "full_photo"). */
  presentation: Presentation;
  set: string | null;
  qa: QaResult;
  tries: number;
  why: string[];
  /** The product melted into the set (edge separation): the caller switches the whole video to a contrasting look. */
  melted: boolean;
};

/** Plates have no words of their own: no words, no logo, nothing the QA should find. */
const NO_WORDS = { name: null, price: null, initials: null, logo: false } as const;
const NO_SAFE = { top: 0, bottom: 0, side: 0 };

const layoutFor = (W: number, H: number, zone: Box): StillLayout => ({
  format: formatClass(W, H), product: zone, groundY: zone.y + zone.h, standCx: Math.round(zone.x + zone.w / 2), horizon: Math.round(zone.y + zone.h - H * 0.1), text: null, textAlign: "centre", logo: null, safe: NO_SAFE,
});

/** A zone shrunk around its bottom centre (the product keeps standing where it stood). */
const shrink = (z: Box, k: number): Box => ({ x: Math.round(z.x + (z.w * (1 - k)) / 2), y: Math.round(z.y + z.h * (1 - k)), w: Math.round(z.w * k), h: Math.round(z.h * k) });

export type VideoPlateInput = {
  width: number;
  height: number;
  /** A cut-out's zone on the plate (it stands on the zone's bottom edge). */
  zone: Box;
  /** A photo's room on the plate (the words are drawn above and below it). */
  room: Box;
  photo: Buffer;
  cutout: Buffer | null;
  an: StillAnalysis;
  family: DrawnFamily;
  palette: Palette;
  params: StillParams;
  set: StillSet | null;
  presentation: Presentation;
  seed: number;
  /** Return the set and the product apart (Remotion). */
  layers: boolean;
  /** A library photo scene that scored for this product (the photo-scene look), else a drawn set. */
  background?: { png: Buffer; surface: [number, number] | null; lightX: number | null } | null;
  /** The look may still switch (a separation failure reports `melted` instead of falling back). */
  canMelt: boolean;
};

export async function videoPlate(o: VideoPlateInput): Promise<VideoPlate> {
  const why: string[] = [];
  const photoBased = o.presentation === "closeup" || o.presentation === "full_photo";
  if (photoBased || !o.cutout || !o.an.maskOk) {
    if (!photoBased) why.push(!o.cutout ? "no cut-out: the full photo" : "the cut-out can't be placed on a set: the full photo");
    return photoPlate(o, photoBased ? o.presentation : "full_photo", why, 0);
  }
  const clear = o.an.profile.transparency.value === "clear";
  const glass = clear && o.an.measure ? { backdrop: o.an.measure.backdropRgb } : null;
  const glossy = glossyProduct(o.an.facts, o.an.profile);
  let set = o.set;
  let zone = o.zone;
  let tries = 0;
  for (let t = 0; t < 3; t++) {
    const layout = layoutFor(o.width, o.height, zone);
    const common = { width: o.width, height: o.height, family: o.background ? ("photo_scene" as LookFamily) : o.family, palette: o.palette, params: o.params, layout, seed: o.seed, facts: o.an.facts, words: null, ratio: "9:16", glass, glossy, cutout: o.cutout };
    let c;
    let check;
    try {
      if (o.presentation === "flat_lay" && set?.topView) {
        c = await composeFlatLay({ ...common, family: o.family, set });
        check = await checkStill(c.jpeg, { cutout: o.cutout, placed: c.product!, layer: c.layer!, glass });
      } else {
        const s = set ?? (o.background ? null : pickSet(o.family, o.seed, o.an.facts?.view ?? null));
        set = s;
        c = await composeStill({ ...common, set: s, view: o.an.facts?.view ?? null, background: o.background ?? null, layers: o.layers });
        // composeStill already ran the independent same-product check (checkStill) on what it drew
        check = c.report.check;
      }
    } catch (e) {
      tries++;
      why.push(`try ${t + 1}: ${(e as Error).message}`);
      zone = shrink(zone, 0.92);
      continue;
    }
    const qa = stillQa({ ...c.report, check, clear }, NO_WORDS);
    if (qa.ok) return { c, split: c.split ?? null, presentation: o.presentation, set: set?.id ?? null, qa, tries, why, melted: false };
    tries++;
    const failed = qa.checks.filter((x) => !x.ok && x.hard);
    why.push(`try ${t + 1} on ${set?.id ?? "a photo scene"} failed: ${failed.map((x) => `${x.id} (${x.note})`).join("; ")}`);
    if (o.canMelt && failed.some((x) => x.id === "edge_separation")) return { c, split: null, presentation: o.presentation, set: set?.id ?? null, qa, tries, why, melted: true };
    // the next try: the next set and a slightly smaller product
    if (set && !set.topView && !o.background) set = pickSet(o.family, o.seed + t + 1, o.an.facts?.view ?? null, [set.id]);
    zone = shrink(zone, 0.92);
  }
  why.push("the relit cut-out didn't pass on a set: the full photo");
  return photoPlate(o, "full_photo", why, tries);
}

/** The owner's photo edge to edge on the plate (a cover crop that keeps the product whole inside its room, else the
 *  photo over its own blurred, darkened extension), one capped gain toward the look, and a soft gradient at the top
 *  and the bottom where the renderer draws the words (it stops short of the product). */
async function photoPlate(o: VideoPlateInput, presentation: Presentation, why: string[], tries: number): Promise<VideoPlate> {
  const W = o.width, H = o.height;
  const m = o.an.measure;
  // the subject: the clean cut-out's box; else a poor cut-out's own box (unless it is nearly the whole photo); else
  // where the photo's detail is; else none (a plain cover crop)
  const known = o.cutout && o.an.maskOk && m ? m.box : null;
  const focus = known ?? (m && m.box.w * m.box.h <= 0.85 ? m.box : await saliencyBox(o.photo).catch(() => null));
  const fb = await composeStillFullBleed({
    width: W, height: H, family: o.family, palette: o.palette, params: o.params, layout: layoutFor(W, H, o.room), seed: o.seed, photo: o.photo, words: null, ratio: "9:16",
    focus, estimate: !known, closeup: presentation === "closeup" && known ? CLOSEUP_FILL : null, room: o.room,
  });
  const check = await checkStill(fb.jpeg, { cutout: fb.source, placed: fb.product!, layer: fb.layer! });
  const jpeg = await fadeForWords(fb.jpeg, W, H, fb.product!, o.room);
  const qa = stillQa({ ...fb.report, check }, NO_WORDS);
  return { c: { ...fb, jpeg }, split: null, presentation: presentation === "closeup" && !known ? "full_photo" : presentation, set: null, qa, tries, why, melted: false };
}
