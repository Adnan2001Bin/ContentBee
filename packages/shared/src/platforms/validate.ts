import type { Format, PlatformManifest, PlatformPost, ValidationIssue, ValidationResult } from "./types";

const ratioValue = (r: string): number => {
  const [a, b] = r.split(":").map(Number);
  return b ? a / b : NaN;
};

export function countHashtags(text: string): number {
  return (text.match(/(^|\s)#[\p{L}\p{N}_]+/gu) ?? []).length;
}

const NEEDS_MEDIA: Format[] = ["image", "carousel", "video", "reel", "story"];

/** Checks one platform version of a post against that platform's manifest. Used by every adapter and the quality gate. */
export function validateAgainstManifest(m: PlatformManifest, post: PlatformPost): ValidationResult {
  const issues: ValidationIssue[] = [];
  const add = (code: string, message: string, severity: ValidationIssue["severity"] = "error") => issues.push({ code, message, severity });

  if (!m.formats.includes(post.format)) add("format", `${m.name} can't publish a ${post.format} post.`);

  const len = [...post.caption].length;
  if (len > m.text.maxCaption) add("caption_length", `Caption is ${len} characters; ${m.name} allows ${m.text.maxCaption}.`);

  const tags = countHashtags(post.caption);
  if (m.text.maxHashtags != null && tags > m.text.maxHashtags) add("hashtags", `${tags} hashtags; ${m.name} allows ${m.text.maxHashtags}.`);
  else if (m.text.hashtagsAdvised != null && tags > m.text.hashtagsAdvised)
    add("hashtags_advised", `${tags} hashtags; ${m.text.hashtagsAdvised} or fewer work best on ${m.name}.`, "warning");

  if (post.media.length === 0 && NEEDS_MEDIA.includes(post.format)) add("media_missing", "This format needs a photo or video.");
  if (post.format === "text" && !m.text.textOnlyPosts) add("text_only", `${m.name} doesn't allow text-only posts.`);

  if (post.format === "carousel" && m.media.carousel) {
    const { min, max } = m.media.carousel;
    if (post.media.length < min || post.media.length > max) add("carousel_count", `A carousel needs ${min}–${max} items on ${m.name}.`);
  }

  for (const item of post.media) {
    const rule = item.kind === "image" ? m.media.image : m.media.video;
    if (!rule) {
      add("media_kind", `${m.name} doesn't take ${item.kind}s here.`);
      continue;
    }
    if (item.sizeMB > rule.maxMB) add("media_size", `A file is ${item.sizeMB} MB; ${m.name} allows ${rule.maxMB} MB.`);
    if (rule.ratios.length && !rule.ratios.includes(item.ratio)) {
      // Ratios inside the range of the listed ones are fine (e.g. anything from 4:5 to 1.91:1).
      const vals = rule.ratios.map(ratioValue).filter((v) => !Number.isNaN(v));
      const v = ratioValue(item.ratio);
      if (Number.isNaN(v) || v < Math.min(...vals) - 0.01 || v > Math.max(...vals) + 0.01)
        add("media_ratio", `Ratio ${item.ratio} doesn't fit ${m.name} (${rule.ratios.join(", ")}).`);
    }
    if (item.kind === "image" && m.media.image && !m.media.image.types.includes(item.type))
      add("media_type", `${m.name} needs ${m.media.image.types.join(" or ").toUpperCase()} images.`);
    if (item.kind === "video" && m.media.video && item.durationSec != null) {
      const { minSec, maxSec } = m.media.video;
      if (item.durationSec < minSec || item.durationSec > maxSec) add("video_length", `Video must be ${minSec}–${maxSec} seconds on ${m.name}.`);
    }
  }

  return { ok: !issues.some((i) => i.severity === "error"), issues };
}
