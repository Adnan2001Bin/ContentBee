/* (I1, own images; DECISIONS 2026-12-24) ContentBee doesn't make or change images: posts use the owner's own photos,
   published exactly as uploaded. This file holds the pure rules shared by the editor, the approvals inbox, the
   calendar sheet, the mock API, the server's gate, the publish check and the Telegram card:
   - each platform's photo rules from its manifest (`media.image`: shapes, file size, file types, minimum width, longest
     side), as plain warnings that say which platform and what it needs ("Instagram feed photos must be between 4:5 and
     1.91:1; this one is 9:16."), never an automatic crop or resize;
   - what media a post still needs (a photo, enough photos for a carousel, the owner's video) so the owner is asked;
   - approving without media: which platforms take a text-only post (`text.textOnlyPosts`) and which are skipped;
   - a caption made for a text post (no "see the photo" wording).
   Nothing here names a platform, a language or a country: names and rules come from the manifests and the language
   registry. */
import type { Format, PlatformId, PlatformManifest } from "../platforms/types";
import { allLanguageFacts } from "../markets/language-facts";
import { wordHit } from "./facts";
import { MB } from "./media";
import { isVideoFormat, shapeName } from "./own-video";
import { BRAND } from "../brand";

/** What we know about an uploaded photo (read on the server at upload; by the browser in the demo). */
export type OwnPhotoFacts = { width: number; height: number; bytes: number; mime: string };

export type OwnPhotoCheck = { label: string; status: "pass" | "warn" | "fail"; note?: string };

/** Formats a photo goes in (a story may be a photo too). */
const PHOTO_FORMATS: readonly Format[] = ["image", "carousel", "story"];

const ratioOf = (r: string) => {
  const [a, b] = r.split(":").map(Number);
  return a > 0 && b > 0 ? a / b : NaN;
};
/** "jpeg" → "JPEG"; the file type of a photo from its mime type. */
const typeName = (t: string) => (t === "jpg" ? "JPEG" : t.toUpperCase());
export const photoType = (mime: string) => {
  const t = (mime.split("/")[1] ?? "").toLowerCase();
  return t === "jpg" ? "jpeg" : t;
};
const orList = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} or ${xs.at(-1)}`);
const mbText = (bytes: number) => {
  const mb = bytes / MB;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
};

/** Where the photo goes, in messages: "Instagram feed photos", "Instagram carousel photos", "Facebook stories". */
export function photoPlacement(m: Pick<PlatformManifest, "name">, format: Format): string {
  return format === "story" ? `${m.name} stories` : format === "carousel" ? `${m.name} carousel photos` : `${m.name} feed photos`;
}

/** The shapes a platform takes, in words: "between 4:5 and 1.91:1", or "4:5" when it lists one. */
export function shapeRange(ratios: string[]): string {
  const sorted = [...ratios].filter((r) => !Number.isNaN(ratioOf(r))).sort((a, b) => ratioOf(a) - ratioOf(b));
  if (!sorted.length) return "any shape";
  return sorted.length === 1 || sorted[0] === sorted.at(-1) ? sorted[0] : `between ${sorted[0]} and ${sorted.at(-1)}`;
}

/** Whether a width × height shape is inside the platform's listed range (a hair of tolerance for rounding). */
export function shapeInRange(width: number, height: number, ratios: string[]): boolean {
  const vals = ratios.map(ratioOf).filter((v) => !Number.isNaN(v));
  if (!vals.length || !width || !height) return true;
  const v = width / height;
  return v >= Math.min(...vals) - 0.01 && v <= Math.max(...vals) + 0.01;
}

/** One platform's checks for one of the owner's photos in this format: shape, file size, file type, minimum width and
 *  longest side, each with a plain sentence. `fail`: the platform refuses the photo (its part of the post fails the
 *  check before publishing); `warn`: the platform takes it but it may look worse. `n` / `of`: the photo's place in a
 *  carousel ("Photo 2"). Nothing is ever changed: the owner replaces the photo or takes the platform off the post. */
export function ownPhotoChecks(m: PlatformManifest, format: Format, p: OwnPhotoFacts, at: { n?: number; of?: number } = {}): OwnPhotoCheck[] {
  const rule = m.media.image;
  const which = at.of && at.of > 1 ? `Photo ${at.n ?? 1}` : "Your photo";
  const place = photoPlacement(m, format);
  const thisOne = at.of && at.of > 1 ? `photo ${at.n ?? 1} is` : "this one is";
  if (!rule) return [{ label: `${m.name} takes photos`, status: "fail", note: `${m.name} doesn't take photos. Take ${m.name} off this post.` }];
  const out: OwnPhotoCheck[] = [];
  if (p.width && p.height) {
    const shape = shapeName(p.width, p.height);
    out.push(shapeInRange(p.width, p.height, rule.ratios)
      ? { label: `${which} fits ${m.name} (${shape})`, status: "pass" }
      // (LI1) a platform that crops other shapes itself takes the photo: a tip, not a refusal
      : rule.crops ? { label: `${which} fits ${m.name}`, status: "warn", note: `${place} should be ${shapeRange(rule.ratios)}; ${thisOne} ${shape}, so ${m.name} crops it.` }
        : { label: `${which} fits ${m.name}`, status: "fail", note: `${place} must be ${shapeRange(rule.ratios)}; ${thisOne} ${shape}.` });
  }
  if (p.bytes > rule.maxMB * MB) out.push({ label: `${which} file size fits ${m.name}`, status: "fail", note: `${place} can be up to ${rule.maxMB} MB; ${thisOne} ${mbText(p.bytes)}.` });
  const type = photoType(p.mime);
  if (type && rule.types.length && !rule.types.includes(type)) out.push({ label: `${which} file type fits ${m.name}`, status: "fail", note: `${place} must be ${orList(rule.types.map(typeName))}; ${thisOne} ${typeName(type)}.` });
  const long = Math.max(p.width || 0, p.height || 0);
  if (rule.maxEdge && long > rule.maxEdge) out.push({ label: `${which} size fits ${m.name}`, status: "fail", note: `${place} can be at most ${rule.maxEdge} pixels on the long side; ${thisOne} ${long}.` });
  else if (rule.minWidth && p.width && p.width < rule.minWidth) out.push({ label: `${which} is sharp enough for ${m.name}`, status: "warn", note: `${place} should be at least ${rule.minWidth} pixels wide; ${thisOne} ${p.width}, so it may look blurry.` });
  return out;
}

/** The photos among a post's media (videos left out), as facts for the checks. A photo without its size is skipped
 *  (nothing is guessed). */
export function ownPhotosOf(media?: { kind?: "image" | "video"; width?: number; height?: number; bytes?: number; mime?: string }[] | null): OwnPhotoFacts[] {
  return (media ?? []).filter((m) => m.kind !== "video" && m.width && m.height).map((m) => ({ width: m.width!, height: m.height!, bytes: m.bytes ?? 0, mime: m.mime ?? "image/jpeg" }));
}

/** A plain warning about the post's photos on one platform. `blocks`: that platform refuses it as it is. */
export type PhotoWarning = { platform: PlatformId; text: string; blocks: boolean };

/** Every warning for the post's photos on its platforms (the editor, approvals, the calendar sheet and the Telegram
 *  card show these): one line per problem, which platform and what it needs. Empty: every photo fits. */
export function photoWarnings(platforms: PlatformId[], format: Format, photos: OwnPhotoFacts[], manifest: (id: PlatformId) => PlatformManifest): PhotoWarning[] {
  if (!PHOTO_FORMATS.includes(format) || !photos.length) return [];
  const out: PhotoWarning[] = [];
  for (const id of platforms) {
    const m = manifest(id);
    photos.forEach((p, i) => {
      for (const c of ownPhotoChecks(m, format, p, { n: i + 1, of: photos.length })) if (c.status !== "pass" && c.note) out.push({ platform: id, text: c.note, blocks: c.status === "fail" });
    });
  }
  return out;
}

/** What to do about a warning that blocks a platform (said once under the list). */
export const PHOTO_FIX = `${BRAND.name} never changes your photo: replace it, or take that platform off this post.`;

/* ---------- asking for media ---------- */

/** What a post still needs from the owner. `photo`: photos (`count` in all, `have` already on the post); `video`: the
 *  owner's video (a Reel or a video post); `photo_or_video`: a story's picture. */
export type MediaNeed = { kind: "photo" | "video" | "photo_or_video"; count: number; have: number };

/** The fewest photos a carousel takes on every platform of the post (from the manifests; 2 when none says). */
export const carouselMin = (manifests: Pick<PlatformManifest, "media">[]) => Math.max(2, ...manifests.map((m) => m.media.carousel?.min ?? 2));

/** What media the post still needs, or null. With the image engine on (A7, `imageEngine`), photo posts get the
 *  engine's image, so only a video is asked for; off (the default since I1), a photo post needs the owner's own photo.
 *  A video post always needs the owner's video (V1): the video maker is off. A text post needs nothing. */
export function mediaNeedOf(
  p: { format: Format; media?: { kind?: "image" | "video" }[] | null; video?: unknown | null },
  o: { imageEngine: boolean; manifests: Pick<PlatformManifest, "media">[] },
): MediaNeed | null {
  const media = p.media ?? [];
  const videos = media.filter((m) => m.kind === "video").length;
  const photos = media.length - videos;
  if (p.format === "text") return null;
  if (isVideoFormat(p.format)) return videos || p.video ? null : { kind: "video", count: 1, have: 0 };
  if (o.imageEngine) return null;
  if (p.format === "story") return media.length ? null : { kind: "photo_or_video", count: 1, have: 0 };
  if (p.format === "carousel") {
    const min = carouselMin(o.manifests);
    return photos >= min ? null : { kind: "photo", count: min, have: photos };
  }
  return photos ? null : { kind: "photo", count: 1, have: 0 };
}

/** The need in words: "This post needs a photo.", "This carousel needs at least 2 photos (it has 1).", … */
export function needText(n: MediaNeed): string {
  if (n.kind === "video") return "This post needs your video.";
  if (n.kind === "photo_or_video") return "This story needs a photo or video.";
  if (n.count > 1) return `This carousel needs at least ${n.count} photos${n.have ? ` (it has ${n.have})` : ""}.`;
  return "This post needs a photo.";
}

/** The button that adds what is missing: "Add a photo", "Add photos", "Add a video", "Add a photo or video". */
export function needAction(n: MediaNeed): string {
  if (n.kind === "video") return "Add a video";
  if (n.kind === "photo_or_video") return "Add a photo or video";
  return n.count > 1 ? "Add photos" : "Add a photo";
}

/** The short label on cards and lists: "Needs a photo", "Needs photos", "Needs a video". */
export function needBadge(n: MediaNeed): string {
  if (n.kind === "video") return "Needs a video";
  if (n.kind === "photo_or_video") return "Needs a photo or video";
  return n.count > 1 ? "Needs photos" : "Needs a photo";
}

/* ---------- approving without media: a text post ---------- */

/** Which of the post's platforms take it as a text-only post (`keep`) and which can't (`skip`), from the manifests. */
export function textPostPlan(platforms: PlatformId[], manifest: (id: PlatformId) => Pick<PlatformManifest, "formats" | "text">): { keep: PlatformId[]; skip: PlatformId[] } {
  const takes = (id: PlatformId) => {
    const m = manifest(id);
    return m.text.textOnlyPosts && m.formats.includes("text");
  };
  return { keep: platforms.filter(takes), skip: platforms.filter((id) => !takes(id)) };
}

const andList = (names: string[]) => new Intl.ListFormat("en", { type: "conjunction" }).format(names);
const needs = (names: string[]) => `${andList(names)} ${names.length === 1 ? "needs" : "need"} a photo or video`;

/** What approving without media does, said before approving (and in the audit): "Instagram needs a photo or video, so
 *  this post goes to Facebook only." When no platform takes a text post, why it can't be approved without media. */
export function textPostNote(plan: { keep: PlatformId[]; skip: PlatformId[] }, name: (id: PlatformId) => string): string {
  const keep = plan.keep.map(name);
  const skip = plan.skip.map(name);
  if (!keep.length) return `None of this post's platforms takes a text-only post (${needs(skip)}), so it can't be approved without one.`;
  if (!skip.length) return `It goes out as a text post on ${andList(keep)}.`;
  return `${needs(skip)}, so this post goes to ${andList(keep)} only, as a text post.`;
}

/** The ask on Telegram and in the app's bell: "“Linen dress” needs a photo before it can go out (Fri 18:00). Add it in
 *  the app, or approve it without one. Instagram needs …". `when` is already written in the workspace's style. */
export function askText(o: { title: string; need: MediaNeed; when: string | null; note: string | null }): string {
  const what = o.need.kind === "video" ? "your video" : o.need.kind === "photo_or_video" ? "a photo or video" : o.need.count > 1 ? `${o.need.count - o.need.have} more ${o.need.count - o.need.have === 1 ? "photo" : "photos"}` : "a photo";
  const lead = `“${o.title}” needs ${what} before it can go out${o.when ? ` (${o.when})` : ""}.`;
  const add = o.need.kind === "video" ? "Upload it in the app" : o.need.count - o.need.have > 1 ? "Add them in the app" : "Add it in the app";
  return o.note && o.need.kind !== "video" ? `${lead} ${add}, or approve it without one. ${o.note}` : `${lead} ${add}.`;
}

/** Words that point at a post's picture or video ("swipe", "see the photo", "in the video"): a text post never uses
 *  them. The registry's photo words (the backdrop, "in the photo") count too. */
export function mediaWordIn(line: string): string | null {
  for (const f of allLanguageFacts()) {
    const hit = wordHit(line, [...(f.mediaWords ?? []), ...(f.photoWords ?? []).filter((w) => !MATERIAL_SAFE.has(w))]);
    if (hit) return hit;
  }
  return null;
}
/** Photo words that are also ordinary product words (a label on a bottle, a sticker product): fine in a text post. */
const MATERIAL_SAFE = new Set(["label", "sticker", "price tag"]);

/** A caption made fit for a text post by code (the simple version, and a check on the AI's): sentences that point at
 *  a picture or video go. When nothing would be left, the caption is kept as it was (a person looks at it). */
export function textPostCaption(text: string): string {
  const paras = text.split(/\n{2,}/);
  const kept = paras.map((para) => para.split(/(?<=[.!?。！？])\s+/u).filter((sen) => !mediaWordIn(sen)).join(" ").trim()).filter(Boolean);
  const out = kept.join("\n\n").trim();
  return out && /[\p{L}\p{N}]/u.test(out.replace(/(^|\s)#[\p{L}\p{N}_]+/gu, "")) ? out : text;
}

/** (I1 fix round 1) The words of a text that name a picture or a video ("photo", "images", "pic", "video"), from every
 *  registry language (`formats.image`, `formats.video` and `pictureWords`), as the registry writes them. */
export function pictureWordsIn(text: string): string[] {
  const out = new Set<string>();
  for (const f of allLanguageFacts()) {
    for (const w of [...(f.formats.image ?? []), ...(f.formats.video ?? []), ...(f.pictureWords ?? [])]) if (wordHit(text, [w])) out.add(w.toLowerCase());
  }
  return [...out];
}

/** (I1 fix round 1) Whether a caption re-made for a text post reads as if it was always one: no words that point at a
 *  picture or video (`mediaWordIn`) and no picture word the original caption didn't have (the AI once opened with
 *  "Ready for a wardrobe upgrade that needs no photo to win you over?"). A picture word the original has is the
 *  business's own subject ("Book your family photo session") and may stay. */
export function textPostFits(original: string, candidate: string): boolean {
  if (mediaWordIn(candidate)) return false;
  // only the original's sentences a text post keeps count ("See the photo!" doesn't make "photo" the subject)
  const had = pictureWordsIn(textPostCaption(original));
  const same = (a: string, b: string) => a.startsWith(b) || b.startsWith(a);
  return pictureWordsIn(candidate).every((w) => had.some((h) => same(w, h)));
}

/** (LI1 live test) Whether a caption must be re-made before it goes out as a text post: only when it points at a
 *  picture or a video. Any other caption is already a text post's, and goes out exactly as it was approved. */
export function textPostNeedsEdit(original: string): boolean {
  return mediaWordIn(original) != null;
}

/** (I1 fix round 1) The caption of a post approved without media: unchanged when nothing in it points at a picture
 *  (LI1 live test: the person approved those words); else the AI's version when it fits a text post, else code's
 *  (`textPostCaption`, which only removes sentences, so it never brings a picture word in). */
export function textPostText(original: string, ai: string | null): { text: string; by: "ai" | "code" | "kept" } {
  if (!textPostNeedsEdit(original)) return { text: original, by: "kept" };
  if (ai != null && ai.trim() && textPostFits(original, ai)) return { text: ai, by: "ai" };
  return { text: textPostCaption(original), by: "code" };
}

/* ---------- planning with the owner's photos ---------- */

/** The photos a planned post gets from its product's library (I1): the first photo that fits every platform of the
 *  post (no failing check), else the main photo; a carousel gets up to the platforms' maximum of the product's photos
 *  (fitting ones first). Empty: the product has no photo (the post asks the owner). */
export function pickPhotos<P extends OwnPhotoFacts & { id: string }>(photos: P[], format: Format, manifests: PlatformManifest[]): P[] {
  if (!photos.length || !PHOTO_FORMATS.includes(format)) return [];
  const fits = (p: P) => manifests.every((m) => !ownPhotoChecks(m, format, p).some((c) => c.status === "fail"));
  const ordered = [...photos.filter(fits), ...photos.filter((p) => !fits(p))];
  if (format !== "carousel") return ordered.slice(0, 1);
  const max = Math.min(...manifests.map((m) => m.media.carousel?.max ?? 10), 10);
  return ordered.slice(0, max);
}

/** What a post shown in the app still needs (the editor, approvals, the calendar sheet, the bell and Telegram), or
 *  null: nothing for a post that is out or on its way, else `mediaNeedOf` on its platforms' manifests. */
export function postMediaNeed(
  p: { status: string; format: Format; platforms: PlatformId[]; media?: { kind?: "image" | "video" }[] | null; video?: unknown | null },
  imageEngine: boolean,
  manifest: (id: PlatformId) => Pick<PlatformManifest, "media">,
): MediaNeed | null {
  if (p.status === "published" || p.status === "publishing") return null;
  return mediaNeedOf(p, { imageEngine, manifests: p.platforms.map(manifest) });
}

/* ---------- when to ask ---------- */

/** (I1) The audit action of an ask for a post's media; its `detail.at` is the post time it was for (one ask per post and
 *  time: a new time asks again). The approval request on Telegram counts as the ask when it carries it. */
export const MEDIA_ASK_ACTION = "post.media_asked";
/** How long before its time a planned post that needs a photo or video asks for it (matches writing ahead, R0). */
export const MEDIA_ASK_HOURS = 48;
/** An idea post (not written yet) asks a day before: with the AI on, the 48-hour write-ahead sends it for approval
 *  first, and that request carries the ask. */
export const MEDIA_ASK_IDEA_HOURS = 24;
