/* (I1, own images; DECISIONS 2026-12-24) The owner's photo is stored and published exactly as uploaded: never cropped,
   resized, re-compressed or written on. The upload keeps only the safety work:
   - the type comes from the bytes and the photo must decode (sharp reads it with the decompression-bomb limit and makes
     the app's own thumbnail from it; a damaged file is refused);
   - the virus scan (the API runs it when ClamAV is set up);
   - metadata is removed WITHOUT touching the picture: the camera's EXIF (place, time, camera, serial numbers), XMP,
     IPTC, comments, text chunks and anything after the end of the image are cut out of the file; the compressed
     picture data, the colour profile and the JFIF/Adobe headers stay byte for byte. A JPEG turned by its EXIF
     rotation keeps that one tag (a minimal EXIF block with only the orientation), so it shows the right way up.
   A PNG or WebP carrying a rotation tag (rare) is the one case turned upright by sharp, losslessly.
   The published file is this stored file, byte for byte (packages/media/src/links.ts). */
import sharp from "sharp";
import { MAX_INPUT_PIXELS, THUMB_EDGE } from "@contentbee/shared/rules/media";
import { MediaRejected, type Encoded } from "./process";

export type KeptPhoto = { main: Encoded; thumb: Encoded; /** what was removed (for tests and the audit) */ removed: string[] };

/* ---------- JPEG ---------- */

/** The marker segments a JPEG keeps: JFIF (APP0), the ICC colour profile (APP2 "ICC_PROFILE"), Adobe's colour
 *  transform (APP14) and every non-APP segment the decoder needs. Everything else (APP1 EXIF/XMP, APP13 IPTC, APP2
 *  multi-picture data, other APPn, comments) goes. */
function keepJpegSegment(marker: number, payload: Buffer): boolean {
  if (marker === 0xfe) return false; // COM
  if (marker < 0xe0 || marker > 0xef) return true; // not an APPn: tables, frame headers, restart intervals
  if (marker === 0xe0) return payload.subarray(0, 5).toString("latin1") === "JFIF\0" || payload.subarray(0, 5).toString("latin1") === "JFXX\0";
  if (marker === 0xe2) return payload.subarray(0, 12).toString("latin1") === "ICC_PROFILE\0";
  if (marker === 0xee) return payload.subarray(0, 5).toString("latin1") === "Adobe";
  return false;
}

/** A minimal EXIF block (big-endian TIFF, one IFD entry: Orientation) so a rotated photo still shows upright. */
export function orientationApp1(orientation: number): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write("MM", 0, "latin1");
  tiff.writeUInt16BE(0x2a, 2);
  tiff.writeUInt32BE(8, 4); // IFD0 right after the header
  tiff.writeUInt16BE(1, 8); // one entry
  tiff.writeUInt16BE(0x0112, 10); // Orientation
  tiff.writeUInt16BE(3, 12); // SHORT
  tiff.writeUInt32BE(1, 14); // one value
  tiff.writeUInt16BE(orientation, 18); // the value, left-justified in the 4-byte field
  tiff.writeUInt32BE(0, 22); // no next IFD
  const payload = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const head = Buffer.alloc(4);
  head.writeUInt16BE(0xffe1, 0);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

/** The JPEG without its metadata segments and without anything after its end-of-image marker. The scan data is
 *  copied as it is (never decoded or encoded again). */
export function stripJpeg(input: Buffer, orientation = 1): { body: Buffer; removed: string[] } {
  if (input[0] !== 0xff || input[1] !== 0xd8) throw new MediaRejected("We couldn't open this image. The file may be damaged.");
  const parts: Buffer[] = [input.subarray(0, 2)];
  const removed: string[] = [];
  let i = 2;
  let wroteOrientation = orientation === 1;
  const putOrientation = () => {
    if (!wroteOrientation) parts.push(orientationApp1(orientation));
    wroteOrientation = true;
  };
  for (;;) {
    if (i + 4 > input.length) throw new MediaRejected("We couldn't open this image. The file may be damaged.");
    if (input[i] !== 0xff) throw new MediaRejected("We couldn't open this image. The file may be damaged.");
    const marker = input[i + 1];
    if (marker === 0xff) {
      i++; // fill byte
      continue;
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      parts.push(input.subarray(i, i + 2));
      i += 2;
      continue;
    }
    if (marker === 0xd9) {
      putOrientation();
      parts.push(input.subarray(i, i + 2));
      break;
    }
    const len = input.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > input.length) throw new MediaRejected("We couldn't open this image. The file may be damaged.");
    const payload = input.subarray(i + 4, i + 2 + len);
    if (marker === 0xda) {
      // Start of scan: the compressed picture follows. Copy it (and any later tables and scans of a progressive JPEG)
      // as it is, up to the end-of-image marker; data stuffed as FF 00 and restart markers belong to it.
      putOrientation();
      let j = i + 2 + len;
      for (;;) {
        if (j + 1 >= input.length) {
          j = input.length;
          break;
        }
        if (input[j] === 0xff && input[j + 1] === 0xd9) {
          j += 2;
          break;
        }
        j++;
      }
      parts.push(input.subarray(i, j));
      if (j < input.length) removed.push(`${input.length - j} bytes after the end of the image`);
      break;
    }
    if (keepJpegSegment(marker, payload)) {
      parts.push(input.subarray(i, i + 2 + len));
      // the orientation block goes right after JFIF (or first, when there is none)
      if (marker === 0xe0) putOrientation();
    } else {
      removed.push(marker === 0xfe ? "a comment" : `APP${marker - 0xe0} (${payload.subarray(0, 4).toString("latin1").replace(/[^\x20-\x7e]/g, "") || "data"})`);
      if (!wroteOrientation && marker !== 0xe0) putOrientation();
    }
    i += 2 + len;
  }
  return { body: Buffer.concat(parts), removed };
}

/* ---------- PNG ---------- */

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** The chunks a PNG keeps: the picture (IHDR, PLTE, IDAT, IEND), transparency, colour (gAMA, cHRM, sRGB, iCCP, sBIT,
 *  bKGD), pixel size (pHYs) and animation frames. Text (tEXt, zTXt, iTXt), EXIF (eXIf), the time (tIME) and private
 *  chunks go. */
const PNG_KEEP = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "sBIT", "bKGD", "pHYs", "acTL", "fcTL", "fdAT"]);

export function stripPng(input: Buffer): { body: Buffer; removed: string[] } {
  if (!input.subarray(0, 8).equals(PNG_SIG)) throw new MediaRejected("We couldn't open this image. The file may be damaged.");
  const parts: Buffer[] = [PNG_SIG];
  const removed: string[] = [];
  let i = 8;
  for (;;) {
    if (i + 12 > input.length) throw new MediaRejected("We couldn't open this image. The file may be damaged.");
    const len = input.readUInt32BE(i);
    const type = input.subarray(i + 4, i + 8).toString("latin1");
    const end = i + 12 + len;
    if (end > input.length) throw new MediaRejected("We couldn't open this image. The file may be damaged.");
    if (PNG_KEEP.has(type)) parts.push(input.subarray(i, end));
    else removed.push(type);
    i = end;
    if (type === "IEND") break;
  }
  if (i < input.length) removed.push(`${input.length - i} bytes after the end of the image`);
  return { body: Buffer.concat(parts), removed };
}

/* ---------- WebP ---------- */

const WEBP_DROP = new Set(["EXIF", "XMP "]);

export function stripWebp(input: Buffer): { body: Buffer; removed: string[] } {
  if (input.subarray(0, 4).toString("latin1") !== "RIFF" || input.subarray(8, 12).toString("latin1") !== "WEBP") throw new MediaRejected("We couldn't open this image. The file may be damaged.");
  const riffEnd = Math.min(input.length, 8 + input.readUInt32LE(4));
  const parts: Buffer[] = [];
  const removed: string[] = [];
  let i = 12;
  while (i + 8 <= riffEnd) {
    const type = input.subarray(i, i + 4).toString("latin1");
    const size = input.readUInt32LE(i + 4);
    const end = i + 8 + size + (size % 2);
    if (end > input.length) throw new MediaRejected("We couldn't open this image. The file may be damaged.");
    if (WEBP_DROP.has(type)) removed.push(type.trim());
    else if (type === "VP8X") {
      const chunk = Buffer.from(input.subarray(i, end));
      chunk[8] &= ~(0x08 | 0x04); // the EXIF and XMP flags
      parts.push(chunk);
    } else parts.push(input.subarray(i, end));
    i = end;
  }
  if (input.length > riffEnd) removed.push(`${input.length - riffEnd} bytes after the end of the image`);
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(12);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(body.length + 4, 4);
  head.write("WEBP", 8, "latin1");
  return { body: Buffer.concat([head, body]), removed };
}

/* ---------- the upload ---------- */

/** The stored copy of an uploaded photo (I1): the upload itself with only its metadata removed (see the top), and the
 *  app's own thumbnail. Refuses a file that doesn't decode or has too many pixels. */
export async function keepAsUploaded(input: Buffer): Promise<KeptPhoto> {
  let meta: Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;
  try {
    meta = await sharp(input, { limitInputPixels: false }).metadata();
  } catch {
    throw new MediaRejected("We couldn't open this image. The file may be damaged.");
  }
  if (!meta.width || !meta.height) throw new MediaRejected("We couldn't open this image.");
  if (meta.width * meta.height > MAX_INPUT_PIXELS) throw new MediaRejected("This image is too large (too many pixels). Please use a smaller one.");
  const orientation = meta.orientation && meta.orientation >= 1 && meta.orientation <= 8 ? meta.orientation : 1;
  const turned = orientation >= 5;
  let kept: { body: Buffer; removed: string[] };
  let mime: Encoded["mime"];
  if (meta.format === "jpeg") {
    kept = stripJpeg(input, orientation);
    mime = "image/jpeg";
  } else if (meta.format === "png" || meta.format === "webp") {
    mime = meta.format === "png" ? "image/png" : "image/webp";
    if (orientation !== 1) {
      // (rare) a rotation tag in a PNG or WebP: turned upright without losing quality
      const body = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, autoOrient: true })[meta.format === "png" ? "png" : "webp"](meta.format === "png" ? { compressionLevel: 9 } : { lossless: true }).toBuffer();
      kept = { body, removed: ["the rotation tag (turned upright, lossless)"] };
    } else kept = meta.format === "png" ? stripPng(input) : stripWebp(input);
  } else throw new MediaRejected("Use a JPG, PNG or WebP photo.");
  // The thumbnail is the app's own (never published); making it decodes the whole photo, so a damaged file stops here.
  let thumb: Encoded;
  try {
    const { data, info } = await sharp(kept.body, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error", autoOrient: true, animated: false })
      .resize({ width: THUMB_EDGE, height: THUMB_EDGE, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer({ resolveWithObject: true });
    thumb = { body: data, mime: "image/webp", width: info.width, height: info.height };
  } catch {
    throw new MediaRejected("We couldn't open this image. The file may be damaged.");
  }
  const width = orientation !== 1 && meta.format !== "jpeg" ? (turned ? meta.height : meta.width) : turned ? meta.height : meta.width;
  const height = orientation !== 1 && meta.format !== "jpeg" ? (turned ? meta.width : meta.height) : turned ? meta.width : meta.height;
  return { main: { body: kept.body, mime, width, height }, thumb, removed: kept.removed };
}

/** A small JPEG photo made by sharp (tests and the demo's sample photos; nothing committed is needed): a soft
 *  two-colour gradient so it is a real picture. `exif` adds a camera block with a place in it (to prove it is removed). */
export async function makeTestPhoto(width: number, height: number, o: { color?: string; exif?: boolean; quality?: number } = {}): Promise<Buffer> {
  const color = o.color ?? "#C2477A";
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${color}"/><stop offset="1" stop-color="#F4E9DC"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="${width / 2}" cy="${height / 2}" r="${Math.min(width, height) / 4}" fill="#ffffff" fill-opacity="0.55"/></svg>`);
  const img = sharp(svg).jpeg({ quality: o.quality ?? 82 });
  return o.exif ? img.withExif({ IFD0: { Make: "SecretPhone", Model: "X1", ImageDescription: "home 51.5007,-0.1246" } }).toBuffer() : img.toBuffer();
}
