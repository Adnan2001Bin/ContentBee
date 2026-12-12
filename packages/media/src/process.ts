/* Image processing with sharp (security.md §6, jobs.md §6). Every image is decoded and encoded again: that drops EXIF
   (location, camera) and anything hidden in the file, turns the photo the right way up, and refuses decompression
   bombs before decoding (limitInputPixels). Logos keep transparency (PNG); photos become JPEG unless they have
   transparency. SVG logos become PNG (no scripts survive). */
import sharp, { type Sharp } from "sharp";
import { MAX_IMAGE_EDGE, MAX_INPUT_PIXELS, MAX_LOGO_EDGE, THUMB_EDGE, variantFormat, variantSize } from "@contentbee/shared/rules/media";

export type Encoded = { body: Buffer; mime: "image/jpeg" | "image/png" | "image/webp"; width: number; height: number };
export type ProcessedImage = { main: Encoded; thumb: Encoded };

/** A problem with the file itself (shown to the owner); anything else is our fault and is retried. */
export class MediaRejected extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MediaRejected";
  }
}

const open = (input: Buffer) =>
  sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error", autoOrient: true, density: 144, animated: false });

async function readable(input: Buffer) {
  try {
    const meta = await sharp(input, { limitInputPixels: false }).metadata();
    if (!meta.width || !meta.height) throw new MediaRejected("We couldn't open this image.");
    if (meta.width * meta.height > MAX_INPUT_PIXELS) throw new MediaRejected("This image is too large (too many pixels). Please use a smaller one.");
    return meta;
  } catch (e) {
    if (e instanceof MediaRejected) throw e;
    throw new MediaRejected("We couldn't open this image. The file may be damaged.");
  }
}

async function encode(pipeline: Sharp, as: "jpeg" | "png" | "webp", quality = 86): Promise<Encoded> {
  const p = as === "jpeg" ? pipeline.flatten({ background: "#ffffff" }).jpeg({ quality, mozjpeg: true }) : as === "png" ? pipeline.png({ compressionLevel: 9 }) : pipeline.webp({ quality: 80 });
  try {
    const { data, info } = await p.toBuffer({ resolveWithObject: true });
    return { body: data, mime: `image/${as}` as Encoded["mime"], width: info.width, height: info.height };
  } catch {
    throw new MediaRejected("We couldn't open this image. The file may be damaged.");
  }
}

/** The stored copy and a thumbnail of an uploaded photo or logo. */
export async function processImage(input: Buffer, kind: "image" | "logo"): Promise<ProcessedImage> {
  const meta = await readable(input);
  const alpha = !!meta.hasAlpha || meta.format === "svg";
  const edge = kind === "logo" ? MAX_LOGO_EDGE : MAX_IMAGE_EDGE;
  const as = kind === "logo" || alpha ? "png" : "jpeg";
  const main = await encode(open(input).resize({ width: edge, height: edge, fit: "inside", withoutEnlargement: true }), as);
  const thumb = await encode(sharp(main.body).resize({ width: THUMB_EDGE, height: THUMB_EDGE, fit: "inside", withoutEnlargement: true }), "webp");
  return { main, thumb };
}

/** A copy for one platform: cropped to the ratio (from the centre), sized down, in a type the platform takes and under
 *  its size limit (lower JPEG quality first, then smaller). */
export async function imageVariant(input: Buffer, opts: { ratio: string; types: readonly string[]; maxBytes: number; maxEdge?: number }): Promise<Encoded> {
  const meta = await readable(input);
  const as = variantFormat(opts.types);
  let size = variantSize(meta.width!, meta.height!, opts.ratio, opts.maxEdge ?? 1440);
  for (const quality of [88, 80, 72, 64, 56]) {
    const out = await encode(sharp(input, { limitInputPixels: MAX_INPUT_PIXELS }).resize({ ...size, fit: "cover", position: "attention" }), as, quality);
    if (out.body.length <= opts.maxBytes) return out;
    if (as === "png") size = { width: Math.round(size.width * 0.8), height: Math.round(size.height * 0.8) };
  }
  throw new MediaRejected("This image is too big for the platform even after shrinking it.");
}
