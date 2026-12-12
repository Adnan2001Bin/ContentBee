/* Test images made with sharp (no binary files in the repo). */
import { deflateSync } from "node:zlib";
import sharp from "sharp";

export const solid = (width: number, height: number, color = "#C2477A", alpha = false) =>
  sharp({ create: { width, height, channels: alpha ? 4 : 3, background: alpha ? { r: 194, g: 71, b: 122, alpha: 0.5 } : color } });

/** A JPEG with EXIF: a GPS-ish comment, a camera and Orientation 6 (rotate 90° to show it upright). */
export const jpegWithExif = (width = 400, height = 200) =>
  solid(width, height)
    .jpeg()
    .withExif({ IFD0: { Make: "SecretPhone", Model: "X1", ImageDescription: "home 51.5007,-0.1246" } })
    .withMetadata({ orientation: 6 })
    .toBuffer();

export const png = (width = 300, height = 300, alpha = false) => solid(width, height, "#3366FF", alpha).png().toBuffer();

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (b: Buffer) => {
  let c = 0xffffffff;
  for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type: string, data: Buffer) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

/** A tiny PNG (a few hundred bytes) whose header claims 50 000 × 50 000 pixels: a decompression bomb. */
export function pngBomb(side = 50_000): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(side, 0);
  ihdr.writeUInt32BE(side, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // greyscale
  const rows = deflateSync(Buffer.alloc(side + 1)); // one row of zeros; the rest is missing
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", rows), chunk("IEND", Buffer.alloc(0))]);
}

export const SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"><script>alert(1)</script><rect width="120" height="60" fill="#C2477A"/></svg>',
);
