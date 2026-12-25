/* (LI1) A post has one format for all its platforms, but platforms name and take formats differently: where there are
   no Reels, a Reel is posted as an ordinary video. These helpers say what a platform gets for a post's format, so
   planners, the editor, the checks and the publishing engine agree. Pure; nothing here names a platform (the formats
   come from the manifests). */
import { FORMATS, type Format, type PlatformId, type PlatformManifest } from "./types";

type HasFormats = Pick<PlatformManifest, "formats">;

/** The format a platform posts for a post's format: the same one when it takes it, a Reel as an ordinary video where
 *  there are no Reels, null when it can't take the post (a story where there are no stories). */
export function formatOn(m: HasFormats, format: Format): Format | null {
  if (m.formats.includes(format)) return format;
  if (format === "reel" && m.formats.includes("video")) return "video";
  return null;
}

/** Whether a platform can take a post of this format (its own way, see `formatOn`). */
export const takesFormat = (m: HasFormats, format: Format): boolean => formatOn(m, format) !== null;

/** The formats every one of these platforms can take, in FORMATS order, leaving out one that none of them has under
 *  its own name (a post only for a platform without Reels is planned as a video, not as a Reel). */
export function commonFormats(manifests: readonly HasFormats[], all: readonly Format[]): Format[] {
  return all.filter((f) => manifests.every((m) => takesFormat(m, f)) && manifests.some((m) => m.formats.includes(f)));
}

/** The formats to plan with for these platforms: what every standard one takes. An opt-in platform joins the posts it
 *  can take and is left out of the others (`fitPlatforms`), so connecting one never takes a format away; where a
 *  business only has opt-in ones, what every one of them takes. */
export function planFormats(manifests: readonly Pick<PlatformManifest, "formats" | "optIn">[]): Format[] {
  const lead = manifests.filter((m) => !m.optIn);
  return commonFormats(lead.length ? lead : manifests, FORMATS);
}

/** Where a planned post goes: the platforms that take its format. When none of them does (a story for a business that
 *  only posts where there are no stories) the post becomes the nearest format they take: an ordinary video for a Reel,
 *  a photo for the rest. A format that only fits by another name takes that name when no platform has the original. */
export function fitPlatforms<P extends PlatformId>(format: Format, platforms: readonly P[], manifest: (id: P) => HasFormats): { format: Format; platforms: P[] } {
  const takes = platforms.filter((id) => takesFormat(manifest(id), format));
  if (takes.length) {
    if (takes.some((id) => manifest(id).formats.includes(format))) return { format, platforms: takes };
    return { format: formatOn(manifest(takes[0]), format)!, platforms: takes };
  }
  for (const f of ["image", "text"] as const) {
    const on = platforms.filter((id) => manifest(id).formats.includes(f));
    if (on.length) return { format: f, platforms: on };
  }
  return { format, platforms: [...platforms] };
}
