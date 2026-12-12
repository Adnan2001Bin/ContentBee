/* Media rules shared by the web app, the API and the worker (specs/backend/security.md §6, jobs.md §6).
   Pure code: what each kind of upload may be (types and sizes), the file type read from its first bytes
   (never from the name or the browser's claim), and the size of a platform variant from the manifest's ratios. */

export const MEDIA_KINDS = ["image", "logo", "video"] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

export const MB = 1024 * 1024;

type KindRule = { mimes: readonly string[]; maxBytes: number; label: string; typesText: string };

/** What each kind of upload may be. Images and logos are re-encoded on the server; videos are kept as uploaded. */
export const MEDIA_RULES: Record<MediaKind, KindRule> = {
  image: { mimes: ["image/jpeg", "image/png", "image/webp"], maxBytes: 10 * MB, label: "photo", typesText: "a JPG, PNG or WebP photo" },
  logo: { mimes: ["image/png", "image/jpeg", "image/webp", "image/svg+xml"], maxBytes: 2 * MB, label: "logo", typesText: "a PNG, JPG, SVG or WebP file" },
  video: { mimes: ["video/mp4", "video/quicktime", "video/webm"], maxBytes: 500 * MB, label: "video", typesText: "an MP4, MOV or WebM video" },
};

/** Images bigger than this many pixels are refused before decoding (decompression bombs). 80 MP covers every phone camera. */
export const MAX_INPUT_PIXELS = 80_000_000;
/** The longest edge of a stored image; bigger photos are scaled down (originals stay sharp enough for the image agent). */
export const MAX_IMAGE_EDGE = 4096;
export const MAX_LOGO_EDGE = 2048;
export const THUMB_EDGE = 480;
/** Presigned upload URLs live this long. */
export const UPLOAD_URL_SECONDS = 10 * 60;
/** Signed read URLs (the `/file` redirect) live this long. */
export const READ_URL_SECONDS = 15 * 60;
/** Public links for platforms that pull media. */
export const PUBLIC_LINK_MINUTES = 30;

const mb = (bytes: number) => `${Math.round(bytes / MB)} MB`;

/** Why a file can't be uploaded as this kind, or null. `type` is what the browser says; the server checks the bytes again. */
export function mediaError(kind: MediaKind, file: { type: string; size: number }): string | null {
  const r = MEDIA_RULES[kind];
  if (!r.mimes.includes(file.type)) return `Use ${r.typesText}.`;
  if (file.size <= 0) return `This ${r.label} is empty.`;
  if (file.size > r.maxBytes) return `This ${r.label} is over ${mb(r.maxBytes)}. Please pick a smaller one.`;
  return null;
}

const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((x, i) => b[at + i] === x);
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.slice(from, to));

/** The real type of a file from its first bytes (4 KB is plenty), or null when it is none we know. */
export function sniffMime(b: Uint8Array): string | null {
  if (b.length < 4) return null;
  if (startsWith(b, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") return "image/webp";
  if (ascii(b, 0, 4) === "GIF8") return "image/gif";
  if (ascii(b, 0, 4) === "%PDF") return "application/pdf";
  if (startsWith(b, [0x1a, 0x45, 0xdf, 0xa3])) return "video/webm";
  if (b.length >= 12 && ascii(b, 4, 8) === "ftyp") {
    const brand = ascii(b, 8, 12);
    if (brand === "qt  ") return "video/quicktime";
    if (/^(heic|heix|hevc|mif1|msf1|avif)$/.test(brand)) return "image/heic";
    return "video/mp4";
  }
  // SVG is text: an optional BOM, XML declaration or comments, then <svg.
  const head = new TextDecoder("utf-8", { fatal: false }).decode(b.slice(0, 4096)).replace(/^\uFEFF/, "").trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(head)) return "image/svg+xml";
  return null;
}

/** Checks the uploaded bytes against the kind: the type read from the content and the real size. Null = fine. */
export function contentError(kind: MediaKind, sniffed: string | null, bytes: number): string | null {
  const r = MEDIA_RULES[kind];
  if (bytes <= 0) return `This ${r.label} is empty.`;
  if (bytes > r.maxBytes) return `This ${r.label} is over ${mb(r.maxBytes)}. Please pick a smaller one.`;
  if (!sniffed || !r.mimes.includes(sniffed)) {
    if (sniffed === "image/heic") return `iPhone HEIC photos aren't supported yet. Use ${r.typesText}.`;
    return `This file isn't ${r.typesText}.`;
  }
  return null;
}

/** "4:5" → 0.8, "1.91:1" → 1.91. */
export function parseRatio(r: string): number {
  const [w, h] = r.split(":").map(Number);
  if (!(w > 0) || !(h > 0)) throw new Error(`Bad ratio "${r}"`);
  return w / h;
}

/** The platform ratio closest to the photo's own shape (least cropping). */
export function closestRatio(width: number, height: number, ratios: readonly string[]): string {
  if (!ratios.length) throw new Error("No ratios to choose from");
  const own = Math.log(width / height);
  return [...ratios].sort((a, b) => Math.abs(Math.log(parseRatio(a)) - own) - Math.abs(Math.log(parseRatio(b)) - own))[0];
}

/** Output size for a ratio: as large as the source allows without enlarging, the long edge at most `maxEdge`. */
export function variantSize(width: number, height: number, ratio: string, maxEdge = 1440): { width: number; height: number } {
  const r = parseRatio(ratio);
  // the biggest crop of the source with this ratio
  let w = width;
  let h = Math.round(width / r);
  if (h > height) {
    h = height;
    w = Math.round(height * r);
  }
  const s = Math.min(1, maxEdge / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)) };
}

/** Manifest image types ("jpeg", "png") → the output format we encode a variant to. JPEG when the platform takes it. */
export function variantFormat(types: readonly string[]): "jpeg" | "png" {
  return types.includes("jpeg") || !types.includes("png") ? "jpeg" : "png";
}

/** Where an object lives in the bucket. Every key starts with the workspace, so a key can never point into another one. */
export const storageKeys = {
  upload: (ws: string, id: string) => `ws/${ws}/upload/${id}`,
  media: (ws: string, id: string, ext: string) => `ws/${ws}/media/${id}.${ext}`,
};

export const EXT: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm",
};
