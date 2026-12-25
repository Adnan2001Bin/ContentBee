/* (V1, own videos; DECISIONS 2026-12-20) ContentBee doesn't make videos: the owner uploads their own product video and
   ContentBee checks it against each platform's rules, writes the caption and publishes it. Pure code shared by the
   editor, the mock API, the server's gate and the platform adapters' validate. The rules come from each platform's
   manifest (`media.videoFormats`, else `media.video`); nothing here names a platform. */
import type { Format, PlatformManifest, VideoRule } from "../platforms/types";
import { formatOn, takesFormat } from "../platforms/formats";
import { EXT, MB } from "./media";

/** Formats that are a video post: the post needs the owner's video. */
export const VIDEO_FORMATS: readonly Format[] = ["reel", "video"];
/** Formats that may carry a video (a story may be a photo or a video). */
export const VIDEO_CAPABLE: readonly Format[] = ["reel", "video", "story"];
export const isVideoFormat = (f: Format | string | null | undefined): boolean => VIDEO_FORMATS.includes(f as Format);

/** What we know about an uploaded video file (read by FFmpeg on the server; by the browser in the demo). Null = not
 *  known (the check for it is skipped, never guessed). */
export type OwnVideoFacts = { seconds: number | null; width: number | null; height: number | null; bytes: number; mime: string; codec?: string | null };

/** The placement's rule: its own (`videoFormats`), else the platform's general video rule for a video format. (LI1) A
 *  Reel on a platform without Reels follows the rule of the ordinary video it becomes there (`formatOn`). */
export function videoRuleFor(m: PlatformManifest, asked: Format): VideoRule | null {
  const format = formatOn(m, asked) ?? asked;
  const own = m.media.videoFormats?.[format];
  if (own) return own;
  if (!m.formats.includes(format) || !VIDEO_CAPABLE.includes(format)) return null;
  const v = m.media.video;
  return v ? { ratios: v.ratios, minSec: v.minSec, maxSec: v.maxSec, maxMB: v.maxMB } : null;
}

/** The format a post with the owner's video uses: the one asked for when every platform of the post takes it, else
 *  the first of Reel, feed video that every platform takes, else the first that any of them takes (the platforms
 *  that can't take it say so in the check). Null: none of them takes a video. */
export function videoFormatFor(manifests: PlatformManifest[], wanted?: Format | null): Format | null {
  const takes = (f: Format) => (m: PlatformManifest) => takesFormat(m, f) && !!videoRuleFor(m, f);
  // (LI1) a name no platform of the post uses isn't the post's format (a Reel only for a platform without Reels)
  const named = (f: Format) => manifests.some((m) => m.formats.includes(f));
  if (wanted && VIDEO_FORMATS.includes(wanted) && named(wanted) && manifests.every(takes(wanted))) return wanted;
  for (const f of VIDEO_FORMATS) if (named(f) && manifests.every(takes(f))) return f;
  if (wanted && VIDEO_FORMATS.includes(wanted) && named(wanted) && manifests.some(takes(wanted))) return wanted;
  return VIDEO_FORMATS.find((f) => named(f) && manifests.some(takes(f))) ?? null;
}

/** The video formats a person may pick for these platforms (any platform takes it), in order. */
export const videoFormatChoices = (manifests: PlatformManifest[]): Format[] => VIDEO_FORMATS.filter((f) => manifests.some((m) => m.formats.includes(f) && !!videoRuleFor(m, f)));

/** The post's format after its media changed: a video → a video format (see videoFormatFor); photos only on a video
 *  post → an image post (a carousel with several photos when every platform takes one); no media → unchanged (a video
 *  idea from the planner waits for its video). */
export function formatForMedia(current: Format, media: { kind?: "image" | "video" }[], manifests: PlatformManifest[], wanted?: Format | null): Format {
  if (media.some((m) => m.kind === "video")) return videoFormatFor(manifests, wanted ?? (isVideoFormat(current) ? current : null)) ?? current;
  if (media.length && isVideoFormat(current)) return media.length > 1 && manifests.every((m) => m.formats.includes("carousel")) ? "carousel" : "image";
  return current;
}

/** "45 seconds", "2 minutes", "1 min 30 s" (English UI copy). */
export function durationText(seconds: number): string {
  const s = Math.round(seconds);
  if (s < 60) return `${s} ${s === 1 ? "second" : "seconds"}`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (r === 0) return `${m} ${m === 1 ? "minute" : "minutes"}`;
  return `${m} min ${r} s`;
}
const rangeText = (min: number, max: number) => (max < 120 ? `${min}–${max} seconds` : `${durationText(min)} to ${durationText(max)}`);

const ratioOf = (r: string) => {
  const [a, b] = r.split(":").map(Number);
  return a > 0 && b > 0 ? a / b : NaN;
};
const near = (w: number, h: number, r: string) => Math.abs(w / h - ratioOf(r)) < 0.02;
/** "9:16", "16:9", "1:1", "4:5", else the rounded shape ("0.62:1"). */
export function shapeName(w: number, h: number): string {
  for (const r of ["9:16", "16:9", "1:1", "4:5", "4:3", "3:4", "2:3", "3:2"]) if (near(w, h, r)) return r;
  return `${(w / h).toFixed(2)}:1`;
}
const shapeWords = (w: number, h: number) => (w > h * 1.05 ? "wide" : h > w * 1.05 ? "tall" : "square");
const listShapes = (rs: string[]) => (rs.length === 2 && rs[0] !== rs[1] && Math.min(...rs.map(ratioOf)) < 0.05 ? "almost any shape" : rs.length === 2 ? `any shape from ${rs[0]} to ${rs[1]}` : rs.join(" or "));

/** The file type of a video ("mp4", "mov", "webm") from its type. */
export const containerOf = (mime: string) => EXT[mime] ?? mime.split("/")[1] ?? "";
const CODEC_NAME: Record<string, string> = { h264: "H.264", hevc: "HEVC (H.265)", vp9: "VP9", av1: "AV1", vp8: "VP8", mpeg4: "MPEG-4", prores: "ProRes" };
const codecName = (c: string) => CODEC_NAME[c] ?? c.toUpperCase();
const typeName = (c: string) => c.toUpperCase();

export type OwnVideoCheck = { label: string; status: "pass" | "warn" | "fail"; note?: string };

/** The placement's name for messages: "Instagram Reels", "Facebook videos", "Facebook stories"; (LI1) a Reel is called
 *  a video where the platform has no Reels. */
export function placementName(m: PlatformManifest, asked: Format): string {
  const format = formatOn(m, asked) ?? asked;
  const word = format === "reel" ? "Reels" : format === "story" ? "stories" : "videos";
  return `${m.name} ${word}`;
}

/** One platform's checks for the owner's video in this format: a line per rule (length, shape, size, file type, codec)
 *  with a friendly fix ("Instagram Reels need 3–90 seconds; yours is 2 minutes. Trim it and upload it again."). */
export function ownVideoChecks(m: PlatformManifest, format: Format, v: OwnVideoFacts): OwnVideoCheck[] {
  const rule = videoRuleFor(m, format);
  const where = placementName(m, format);
  if (!rule) return [{ label: `${m.name} takes this video`, status: "fail", note: `${m.name} can't post a video ${format === "video" ? "in the feed" : `in ${placementName(m, format).slice(m.name.length + 1)}`}. Take ${m.name} off this post, or post it as a ${m.formats.includes("reel") ? "Reel" : "photo"}.` }];
  const out: OwnVideoCheck[] = [];
  if (v.seconds != null) {
    const s = v.seconds;
    const ok = s >= rule.minSec - 0.05 && s <= rule.maxSec + 0.05;
    out.push(ok ? { label: `Length fits ${where} (${durationText(s)})`, status: "pass" }
      : { label: `Length fits ${where}`, status: "fail", note: `${where} need ${rangeText(rule.minSec, rule.maxSec)}; yours is ${durationText(s)}. ${s > rule.maxSec ? "Trim it" : "Use a longer clip"} and upload it again.` });
  }
  if (v.width && v.height) {
    const vals = rule.ratios.map(ratioOf).filter((x) => !Number.isNaN(x));
    const r = v.width / v.height;
    const inRange = !vals.length || (r >= Math.min(...vals) - 0.02 && r <= Math.max(...vals) + 0.02);
    const advisedOk = !rule.advised?.length || rule.advised.some((a) => near(v.width!, v.height!, a));
    const shape = shapeName(v.width, v.height);
    out.push(!inRange ? { label: `Shape fits ${where}`, status: "fail", note: `${where} need ${listShapes(rule.ratios)}; yours is ${shape} (${shapeWords(v.width, v.height)}). Crop it to ${rule.advised?.[0] ?? rule.ratios[0]} and upload it again.` }
      : !advisedOk ? { label: `Shape fits ${where} (${shape})`, status: "warn", note: `${where} fill the screen at ${rule.advised!.join(" or ")}; yours is ${shape}, so it shows with bars or is cropped.` }
        : { label: `Shape fits ${where} (${shape})`, status: "pass" });
  }
  const mb = v.bytes / MB;
  out.push(mb <= rule.maxMB ? { label: `File size fits ${where}`, status: "pass" }
    : { label: `File size fits ${where}`, status: "fail", note: `${where} take up to ${rule.maxMB >= 1024 ? `${Math.round(rule.maxMB / 1024)} GB` : `${rule.maxMB} MB`}; yours is ${mb.toFixed(mb < 10 ? 1 : 0)} MB. Export it smaller and upload it again.` });
  const type = containerOf(v.mime);
  if (rule.containers?.length && type) {
    out.push(rule.containers.includes(type) ? { label: `File type fits ${where} (${typeName(type)})`, status: "pass" }
      : { label: `File type fits ${where}`, status: "fail", note: `${where} need ${rule.containers.map(typeName).join(" or ")}; yours is ${typeName(type)}. Save it as ${typeName(rule.containers[0])} and upload it again.` });
  }
  if (rule.codecs?.length && v.codec) {
    out.push(rule.codecs.includes(v.codec) ? { label: `Video codec fits ${where} (${codecName(v.codec)})`, status: "pass" }
      : { label: `Video codec fits ${where}`, status: "fail", note: `${where} need ${rule.codecs.map(codecName).join(" or ")} video; yours is ${codecName(v.codec)}. Export it as ${codecName(rule.codecs[0])} and upload it again.` });
  }
  return out;
}

/** The post's own video (the first video in its media), as facts for the checks; null without one. */
export function ownVideoOf(media?: { kind?: "image" | "video"; seconds?: number; width?: number; height?: number; bytes?: number; mime?: string; codec?: string }[] | null): OwnVideoFacts | null {
  const v = media?.find((m) => m.kind === "video");
  if (!v) return null;
  return { seconds: v.seconds ?? null, width: v.width ?? null, height: v.height ?? null, bytes: v.bytes ?? 0, mime: v.mime ?? "video/mp4", codec: v.codec ?? null };
}

/** The gate's line for a video post that has no video yet. */
export const NO_VIDEO_CHECK: OwnVideoCheck = { label: "Your video is uploaded", status: "fail", note: "This is a video post: upload your video in the editor, or use a photo instead." };
/** Said where a video post waits for its video (Autopilot, Telegram, the approvals inbox). */
export const WAITING_FOR_VIDEO = "Waiting for your video: upload it in the editor.";

/** (V1, 2026-12-20) The line every plan carries: the owner's own product videos are posted (ContentBee doesn't make
 *  videos; plans have no video quota). */
/** (2026-12-24, I1) Own photos too: ContentBee posts the owner's photos and videos as they are. */
export const OWN_VIDEO_FEATURE = "Your own photos and videos, posted as uploaded";
