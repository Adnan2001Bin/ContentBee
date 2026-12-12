import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { imageVariant, MediaRejected, processImage } from "../process";
import { MemoryObjectStore } from "../store";
import { jpegWithExif, png, pngBomb, solid, SVG } from "./fixtures";

describe("processImage", () => {
  it("re-encodes a photo: EXIF gone, turned upright, a WebP thumb", async () => {
    const input = await jpegWithExif(400, 200);
    expect((await sharp(input).metadata()).exif).toBeDefined();
    const out = await processImage(input, "image");
    const meta = await sharp(out.main.body).metadata();
    expect(out.main.mime).toBe("image/jpeg");
    expect(meta.exif).toBeUndefined();
    expect(out.main.body.includes(Buffer.from("SecretPhone"))).toBe(false);
    expect(out.main.body.includes(Buffer.from("51.5007"))).toBe(false);
    // Orientation 6: the stored copy is the upright one (portrait)
    expect([out.main.width, out.main.height]).toEqual([200, 400]);
    expect(out.thumb.mime).toBe("image/webp");
    expect(Math.max(out.thumb.width, out.thumb.height)).toBeLessThanOrEqual(480);
  });

  it("scales very big photos down to 4096 px", async () => {
    const out = await processImage(await solid(6000, 3000).jpeg().toBuffer(), "image");
    expect([out.main.width, out.main.height]).toEqual([4096, 2048]);
  });

  it("keeps transparency as PNG", async () => {
    const out = await processImage(await png(200, 200, true), "image");
    expect(out.main.mime).toBe("image/png");
    expect((await sharp(out.main.body).metadata()).hasAlpha).toBe(true);
  });

  it("turns an SVG logo into a PNG (no script survives)", async () => {
    const out = await processImage(SVG, "logo");
    expect(out.main.mime).toBe("image/png");
    expect(out.main.body.includes(Buffer.from("script"))).toBe(false);
    expect(out.main.width).toBeGreaterThan(0);
  });

  it("refuses a decompression bomb before decoding it", async () => {
    const bomb = pngBomb();
    expect(bomb.length).toBeLessThan(10_000);
    await expect(processImage(bomb, "image")).rejects.toThrow(MediaRejected);
    await expect(processImage(bomb, "image")).rejects.toThrow(/too many pixels/);
  });

  it("refuses a damaged or fake image", async () => {
    await expect(processImage(Buffer.from("not an image at all"), "image")).rejects.toThrow(MediaRejected);
    const good = await solid(100, 100).jpeg().toBuffer();
    await expect(processImage(good.subarray(0, 120), "image")).rejects.toThrow(MediaRejected);
  });
});

describe("imageVariant", () => {
  it("crops to the platform ratio and the platform's type", async () => {
    const src = await solid(1200, 900).png().toBuffer();
    const out = await imageVariant(src, { ratio: "4:5", types: ["jpeg"], maxBytes: 8 * 1024 * 1024 });
    expect(out.mime).toBe("image/jpeg");
    expect(out.width / out.height).toBeCloseTo(0.8, 2);
    expect(out.height).toBe(900);
  });
  it("lowers quality to fit the size limit, or refuses", async () => {
    const noisy = await sharp(Buffer.from(Array.from({ length: 800 * 800 * 3 }, () => Math.floor(Math.random() * 256))), { raw: { width: 800, height: 800, channels: 3 } }).png().toBuffer();
    const big = await imageVariant(noisy, { ratio: "1:1", types: ["jpeg"], maxBytes: 10 * 1024 * 1024 });
    const small = await imageVariant(noisy, { ratio: "1:1", types: ["jpeg"], maxBytes: Math.floor(big.body.length * 0.7) });
    expect(small.body.length).toBeLessThan(big.body.length * 0.7);
    await expect(imageVariant(noisy, { ratio: "1:1", types: ["jpeg"], maxBytes: 2000 })).rejects.toThrow(MediaRejected);
  }, 30_000); // encodes an 800×800 noise image several times: slow on a busy machine
});

describe("MemoryObjectStore (the fake used by API tests)", () => {
  it("enforces the signed Content-Type and the expiry like S3", async () => {
    const s = new MemoryObjectStore();
    const put = await s.presignPut("ws/a/upload/1", { mime: "image/png", expiresIn: 600 });
    expect(s.receive(put.url, Buffer.from("x"), "text/html").status).toBe(403);
    expect(s.receive(put.url, Buffer.from("x"), "image/png").ok).toBe(true);
    expect(await s.head("ws/a/upload/1")).toEqual({ bytes: 1, mime: "image/png" });
    const old = await s.presignPut("ws/a/upload/2", { mime: "image/png", expiresIn: 600, signingDate: new Date(Date.now() - 3600_000) });
    expect(s.receive(old.url, Buffer.from("x"), "image/png").status).toBe(403);
    await s.delete(["ws/a/upload/1"]);
    expect(await s.get("ws/a/upload/1")).toBeNull();
  });
});
