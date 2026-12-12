import { describe, expect, it } from "vitest";
import { closestRatio, contentError, mediaError, MB, parseRatio, sniffMime, storageKeys, variantFormat, variantSize } from "../rules/media";

const bytes = (...xs: (number | string)[]) => new Uint8Array(xs.flatMap((x) => (typeof x === "string" ? [...new TextEncoder().encode(x)] : [x])));

describe("sniffMime: the type comes from the bytes", () => {
  it.each([
    ["image/jpeg", bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0)],
    ["image/png", bytes(0x89, "PNG", 0x0d, 0x0a, 0x1a, 0x0a, 0)],
    ["image/webp", bytes("RIFF", 0, 0, 0, 0, "WEBPVP8 ")],
    ["image/gif", bytes("GIF89a")],
    ["application/pdf", bytes("%PDF-1.7")],
    ["video/webm", bytes(0x1a, 0x45, 0xdf, 0xa3, 0)],
    ["video/mp4", bytes(0, 0, 0, 0x18, "ftypisom", 0)],
    ["video/quicktime", bytes(0, 0, 0, 0x14, "ftypqt  ", 0)],
    ["image/heic", bytes(0, 0, 0, 0x18, "ftypheic", 0)],
    ["image/svg+xml", bytes('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>')],
    ["image/svg+xml", bytes("﻿  <svg viewBox='0 0 1 1'/>")],
  ])("%s", (mime, b) => expect(sniffMime(b)).toBe(mime));

  it("knows nothing about text, HTML or tiny files", () => {
    expect(sniffMime(bytes("hello world, not an image"))).toBeNull();
    expect(sniffMime(bytes("<html><svg></svg></html>"))).toBeNull();
    expect(sniffMime(bytes(0xff, 0xd8))).toBeNull();
  });
});

describe("limits", () => {
  it("mediaError checks the browser's type and the size before uploading", () => {
    expect(mediaError("image", { type: "image/jpeg", size: 1000 })).toBeNull();
    expect(mediaError("image", { type: "image/gif", size: 1000 })).toMatch(/JPG, PNG or WebP/);
    expect(mediaError("image", { type: "image/jpeg", size: 11 * MB })).toMatch(/over 10 MB/);
    expect(mediaError("logo", { type: "image/svg+xml", size: 1000 })).toBeNull();
    expect(mediaError("logo", { type: "image/png", size: 3 * MB })).toMatch(/over 2 MB/);
    expect(mediaError("video", { type: "video/mp4", size: 0 })).toMatch(/empty/);
  });
  it("contentError checks what really arrived", () => {
    expect(contentError("image", "image/png", 500)).toBeNull();
    expect(contentError("image", "application/pdf", 500)).toMatch(/isn't a JPG, PNG or WebP/);
    expect(contentError("image", null, 500)).toMatch(/isn't/);
    expect(contentError("image", "image/heic", 500)).toMatch(/HEIC/);
    expect(contentError("image", "image/jpeg", 10 * MB + 1)).toMatch(/over 10 MB/);
    expect(contentError("logo", "image/svg+xml", 10)).toBeNull();
    expect(contentError("image", "image/svg+xml", 10)).toMatch(/isn't/);
  });
});

describe("platform variants", () => {
  it("parses ratios", () => {
    expect(parseRatio("4:5")).toBe(0.8);
    expect(parseRatio("1.91:1")).toBe(1.91);
    expect(() => parseRatio("wide")).toThrow();
  });
  it("picks the ratio that crops least", () => {
    expect(closestRatio(1200, 1500, ["4:5", "1:1", "1.91:1"])).toBe("4:5");
    expect(closestRatio(1000, 1000, ["4:5", "1:1"])).toBe("1:1");
    expect(closestRatio(3000, 1500, ["4:5", "1:1", "1.91:1"])).toBe("1.91:1");
    expect(closestRatio(1080, 1920, ["9:16", "4:5"])).toBe("9:16");
  });
  it("sizes the crop without enlarging and caps the long edge", () => {
    expect(variantSize(4000, 3000, "1:1", 1440)).toEqual({ width: 1440, height: 1440 });
    expect(variantSize(800, 1200, "4:5", 1440)).toEqual({ width: 800, height: 1000 });
    expect(variantSize(300, 300, "1.91:1", 1440)).toEqual({ width: 300, height: 157 });
  });
  it("encodes JPEG when the platform takes it", () => {
    expect(variantFormat(["jpeg"])).toBe("jpeg");
    expect(variantFormat(["png", "jpeg"])).toBe("jpeg");
    expect(variantFormat(["png"])).toBe("png");
  });
  it("keys start with the workspace", () => {
    expect(storageKeys.upload("w1", "m1")).toBe("ws/w1/upload/m1");
    expect(storageKeys.media("w1", "m1", "jpg")).toBe("ws/w1/media/m1.jpg");
  });
});
