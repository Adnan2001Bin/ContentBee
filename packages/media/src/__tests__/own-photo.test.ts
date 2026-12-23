/* (I1) The owner's photo is kept exactly as uploaded: only its metadata goes; the picture data is never re-encoded. */
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { keepAsUploaded, stripJpeg } from "../own-photo";
import { MediaRejected } from "../process";
import { jpegWithExif, png, pngBomb, solid } from "./fixtures";

/** The compressed picture of a JPEG: from its first start-of-scan marker to its end-of-image marker. */
function scanOf(jpeg: Buffer): Buffer {
  const at = jpeg.indexOf(Buffer.from([0xff, 0xda]));
  return jpeg.subarray(at, jpeg.lastIndexOf(Buffer.from([0xff, 0xd9])) + 2);
}

describe("keepAsUploaded (I1)", () => {
  it("a JPEG keeps its picture byte for byte; the camera's EXIF goes; the rotation tag stays so it shows upright", async () => {
    const input = await jpegWithExif(400, 200);
    const out = await keepAsUploaded(input);
    expect(out.main.mime).toBe("image/jpeg");
    expect(scanOf(out.main.body).equals(scanOf(input))).toBe(true);
    expect(out.main.body.includes(Buffer.from("SecretPhone"))).toBe(false);
    expect(out.main.body.includes(Buffer.from("51.5007"))).toBe(false);
    const meta = await sharp(out.main.body).metadata();
    expect([meta.width, meta.height, meta.orientation]).toEqual([400, 200, 6]);
    // the size the app and the checks use is the upright one (portrait)
    expect([out.main.width, out.main.height]).toEqual([200, 400]);
    expect(out.thumb.mime).toBe("image/webp");
    expect(out.removed.length).toBeGreaterThan(0);
  });

  it("a clean JPEG is stored unchanged; a progressive one keeps all its scans; junk after the end goes", async () => {
    const clean = await solid(320, 400).jpeg({ quality: 77 }).toBuffer();
    expect((await keepAsUploaded(clean)).main.body.equals(clean)).toBe(true);
    const prog = await solid(300, 300, "#22AA55").jpeg({ progressive: true }).toBuffer();
    expect((await keepAsUploaded(prog)).main.body.equals(prog)).toBe(true);
    const tail = Buffer.concat([clean, Buffer.from("PK\x03\x04 hidden zip")]);
    const kept = await keepAsUploaded(tail);
    expect(kept.main.body.equals(clean)).toBe(true);
    expect(kept.removed.join(" ")).toMatch(/after the end/);
  });

  it("a comment segment goes, the ICC profile stays", async () => {
    const withIcc = await solid(100, 100).withIccProfile("p3").jpeg().toBuffer();
    const com = Buffer.from([0xff, 0xfe, 0x00, 0x0e, ...Buffer.from("my secret!!!")]);
    const input = Buffer.concat([withIcc.subarray(0, 2), com, withIcc.subarray(2)]);
    const out = stripJpeg(input);
    expect(out.body.includes(Buffer.from("my secret"))).toBe(false);
    expect(out.body.includes(Buffer.from("ICC_PROFILE"))).toBe(true);
    expect((await sharp(out.body).metadata()).icc).toBeDefined();
  });

  it("a PNG keeps its picture chunks and loses text chunks; WebP loses EXIF", async () => {
    const input = await solid(200, 100, "#3366FF").png().withMetadata().toBuffer();
    // add a tEXt chunk before IEND by hand
    const end = input.length - 12;
    const text = Buffer.from("Author\0Somebody private");
    const head = Buffer.alloc(8);
    head.writeUInt32BE(text.length, 0);
    head.write("tEXt", 4, "latin1");
    const withText = Buffer.concat([input.subarray(0, end), head, text, Buffer.alloc(4), input.subarray(end)]);
    const out = await keepAsUploaded(withText);
    expect(out.main.mime).toBe("image/png");
    expect(out.main.body.includes(Buffer.from("Somebody private"))).toBe(false);
    expect([out.main.width, out.main.height]).toEqual([200, 100]);
    const plain = await png(120, 80);
    expect((await keepAsUploaded(plain)).main.body.equals(plain)).toBe(true);
    const webp = await solid(90, 60).webp().withExif({ IFD0: { Make: "SecretPhone" } }).toBuffer();
    const w = await keepAsUploaded(webp);
    expect(w.main.mime).toBe("image/webp");
    expect(w.main.body.includes(Buffer.from("SecretPhone"))).toBe(false);
    expect((await sharp(w.main.body).metadata()).width).toBe(90);
  });

  it("refuses damaged files, decompression bombs and other types", async () => {
    await expect(keepAsUploaded(Buffer.from("not an image"))).rejects.toBeInstanceOf(MediaRejected);
    await expect(keepAsUploaded(pngBomb())).rejects.toBeInstanceOf(MediaRejected);
    const cut = (await solid(300, 300).jpeg().toBuffer()).subarray(0, 200);
    await expect(keepAsUploaded(cut)).rejects.toBeInstanceOf(MediaRejected);
    await expect(keepAsUploaded(await solid(40, 40).gif().toBuffer())).rejects.toThrow(/JPG, PNG or WebP/);
  });
});
