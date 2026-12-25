import type { Format, PlatformManifest, PlatformPost, ValidationIssue, ValidationResult } from "./types";
import { formatOn } from "./formats";
import { durationText, placementName, shapeName, videoRuleFor } from "../rules/own-video";
import { photoPlacement, shapeRange } from "../rules/own-photo";

const ratioValue = (r: string): number => {
  const [a, b] = r.split(":").map(Number);
  return b ? a / b : NaN;
};

export function countHashtags(text: string): number {
  return (text.match(/(^|\s)#[\p{L}\p{N}_]+/gu) ?? []).length;
}

/** A caption with words: something besides hashtags, @mentions, emoji and punctuation (live 2026-12-22: an Instagram
 *  version left with only hashtags went out as a post without a caption). */
export function captionHasWords(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(text.replace(/(^|\s)[#@][\p{L}\p{N}_.]+/gu, " "));
}

/** Formats that may go out without words (a story shows no caption). */
export const WORDLESS_FORMATS: Format[] = ["story"];

const NEEDS_MEDIA: Format[] = ["image", "carousel", "video", "reel", "story"];

/** Checks one platform version of a post against that platform's manifest. Used by every adapter and the quality gate. */
export function validateAgainstManifest(m: PlatformManifest, asked: PlatformPost): ValidationResult {
  const issues: ValidationIssue[] = [];
  // (LI1) the format this platform posts (a Reel is an ordinary video where there are no Reels)
  const post: PlatformPost = { ...asked, format: formatOn(m, asked.format) ?? asked.format };
  const add = (code: string, message: string, severity: ValidationIssue["severity"] = "error") => issues.push({ code, message, severity });

  if (!m.formats.includes(post.format)) add("format", `${m.name} can't publish ${post.format} posts.`);

  if (!WORDLESS_FORMATS.includes(post.format) && !captionHasWords(post.caption))
    add("caption_empty", post.caption.trim() ? `The ${m.name} caption has only hashtags, so nothing was posted. Write its words in the editor.` : `The ${m.name} caption is empty, so nothing was posted. Write its words in the editor.`);

  const len = [...post.caption].length;
  if (len > m.text.maxCaption) add("caption_length", `Caption is ${len} characters; ${m.name} allows ${m.text.maxCaption}.`);

  const tags = countHashtags(post.caption);
  if (m.text.maxHashtags != null && tags > m.text.maxHashtags) add("hashtags", `${tags} hashtags; ${m.name} allows ${m.text.maxHashtags}.`);
  else if (m.text.hashtagsAdvised != null && tags > m.text.hashtagsAdvised)
    add("hashtags_advised", `${tags} hashtags; ${m.text.hashtagsAdvised} or fewer work best on ${m.name}.`, "warning");

  if (post.media.length === 0 && (post.format === "reel" || post.format === "video")) add("media_missing", "This video post has no video yet, so nothing was posted. Upload your video in the editor.");
  else if (post.media.length === 0 && NEEDS_MEDIA.includes(post.format)) add("media_missing", "This post has no photo yet, so nothing was posted. Add your photo in the editor, or approve it without one as a text post.");
  if (post.format === "text" && !m.text.textOnlyPosts) add("text_only", `${m.name} doesn't allow text-only posts.`);

  if (post.format === "carousel" && m.media.carousel) {
    const { min, max } = m.media.carousel;
    if (post.media.length < min || post.media.length > max) add("carousel_count", `A carousel needs ${min}–${max} items on ${m.name}.`);
  }

  for (const item of post.media) {
    // (V1) a video follows its placement's rule (a Reel, a feed video, a story), else the platform's general one
    const rule = item.kind === "image" ? m.media.image : videoRuleFor(m, post.format) ?? m.media.video;
    if (!rule) {
      add("media_kind", `${m.name} doesn't take ${item.kind}s here.`);
      continue;
    }
    // (I1) a photo is posted exactly as uploaded: the messages say which platform and what it needs
    const photo = item.kind === "image";
    const place = photoPlacement(m, post.format);
    if (item.sizeMB > rule.maxMB) add("media_size", photo ? `${place} can be up to ${rule.maxMB} MB; this one is ${item.sizeMB} MB.` : `A file is ${item.sizeMB} MB; ${m.name} allows ${rule.maxMB} MB.`);
    if (rule.ratios.length && !rule.ratios.includes(item.ratio)) {
      // Ratios inside the range of the listed ones are fine (e.g. anything from 4:5 to 1.91:1).
      const vals = rule.ratios.map(ratioValue).filter((v) => !Number.isNaN(v));
      const v = ratioValue(item.ratio);
      const [w, h] = item.ratio.split(":").map(Number);
      const crops = photo && !!m.media.image?.crops && w > 0 && h > 0;
      if (Number.isNaN(v) || v < Math.min(...vals) - 0.01 || v > Math.max(...vals) + 0.01)
        add("media_ratio", crops ? `${place} should be ${shapeRange(rule.ratios)}; this one is ${shapeName(w, h)}, so ${m.name} crops it.` : photo && w > 0 && h > 0 ? `${place} must be ${shapeRange(rule.ratios)}; this one is ${shapeName(w, h)}.` : `Ratio ${item.ratio} doesn't fit ${m.name} (${rule.ratios.join(", ")}).`, crops ? "warning" : "error");
    }
    if (photo && m.media.image && !m.media.image.types.includes(item.type))
      add("media_type", `${place} must be ${m.media.image.types.map((t) => t.toUpperCase()).join(" or ")}; this one is ${(item.type || "unknown").toUpperCase()}.`);
    const long = Math.max(item.width ?? 0, item.height ?? 0);
    if (photo && m.media.image?.maxEdge && long > m.media.image.maxEdge) add("media_size", `${place} can be at most ${m.media.image.maxEdge} pixels on the long side; this one is ${long}.`);
    if (item.kind === "video") {
      const vr = videoRuleFor(m, post.format) ?? m.media.video;
      if (vr && item.durationSec != null && (item.durationSec < vr.minSec || item.durationSec > vr.maxSec))
        add("video_length", `${placementName(m, post.format)} need ${vr.minSec}–${vr.maxSec} seconds; this video is ${durationText(item.durationSec)}.`);
      const types = vr && "containers" in vr ? vr.containers : undefined;
      if (types?.length && item.type && !types.includes(item.type === "quicktime" ? "mov" : item.type))
        add("media_type", `${placementName(m, post.format)} need ${types.join(" or ").toUpperCase()} videos.`);
    }
  }

  return { ok: !issues.some((i) => i.severity === "error"), issues };
}
