/* The composer (A7): the product's pixels are always the real photo. A cut-out keeps the photo's own colours wherever
   the mask is solid; on a scene (every platform shape) the product area of the encoded image matches the photo (the
   pixel check), and anything drawn over it fails the check; overlays never touch the product; tolerant goldens catch a
   changed look without pinning exact bytes. Set UPDATE_GOLDEN=1 to rewrite the golden grid after an intended change. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { layoutFor, renderSize, type Layout } from "@contentbee/shared/rules/images";
import { borderMask, checkProduct, composeCard, composeFramed, composeScene, contactSheet, CutoutEmpty, cutoutFromMask, drawScene, photoForCutout, type Overlays, type SceneDraw } from "../compose";

/** A product photo: a textured red bottle shape on a light studio background (made by code, no files). */
async function productPhoto(w = 800, h = 1000): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <rect width="100%" height="100%" fill="#f1f0ee"/>
    <defs><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="#8a1020"/><stop offset="0.5" stop-color="#e04050"/><stop offset="1" stop-color="#701018"/></linearGradient></defs>
    <rect x="${w * 0.3}" y="${h * 0.25}" width="${w * 0.4}" height="${h * 0.6}" rx="40" fill="url(#g)"/>
    <rect x="${w * 0.42}" y="${h * 0.12}" width="${w * 0.16}" height="${h * 0.14}" fill="#222"/>
    <text x="${w / 2}" y="${h * 0.55}" font-size="60" text-anchor="middle" fill="#fff" font-family="Arial">ROSE</text>
  </svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 95 }).toBuffer();
}

const SCENE: SceneDraw = { kind: "sweep", wall: ["#f6f1ea", "#ece3d6"], floor: ["#e6dccd", "#d3c4ae"], light: { x: 0.25, y: 0.05, strength: 0.8 }, horizon: 0.66, grain: 0 };
const style = { font: "Noto Sans,Segoe UI,Arial,sans-serif" };
const overlays: Overlays = { headline: { text: "Rose Eau de Parfum", style }, price: { text: "$54.00", style, color: "#c0392b" }, logo: { initials: "RB", color: "#c0392b", style } };
const layout = (ratio: string): { width: number; height: number; layout: Layout } => {
  const { width, height } = renderSize(ratio, 720);
  return { width, height, layout: layoutFor(width, height, { headline: true, price: true, logo: "corner" }) };
};

async function cutout() {
  const photo = (await photoForCutout(await productPhoto())).jpeg;
  const mask = await borderMask(photo);
  return { photo, mask, cut: await cutoutFromMask(photo, mask) };
}

describe("cut-out", () => {
  it("keeps the photo's own pixels wherever the mask is solid, even if the service sent other colours", async () => {
    const { photo, mask } = await cutout();
    // a service answer whose colours are wrong (a watermark, a colour shift): its RGB must never reach the product
    const meta = await sharp(photo).metadata();
    const wrong = await sharp({ create: { width: meta.width!, height: meta.height!, channels: 3, background: "#00ff00" } }).joinChannel(await sharp(mask).greyscale().extractChannel(0).raw().toBuffer(), { raw: { width: meta.width!, height: meta.height!, channels: 1 } }).png().toBuffer();
    const cut = await cutoutFromMask(photo, wrong, { serviceRgb: true });
    const c = await sharp(cut.png).raw().toBuffer({ resolveWithObject: true });
    let solid = 0, green = 0;
    for (let i = 0; i < c.info.width * c.info.height; i++) {
      if (c.data[i * 4 + 3] < 250) continue;
      solid++;
      if (c.data[i * 4 + 1] > 240 && c.data[i * 4] < 20) green++;
    }
    expect(solid).toBeGreaterThan(1000);
    expect(green).toBe(0);
    expect(cut.coverage).toBeGreaterThan(0.1);
  });
  it("an empty mask is refused (no product found)", async () => {
    const { photo } = await cutout();
    const meta = await sharp(photo).metadata();
    const empty = await sharp(Buffer.alloc(meta.width! * meta.height!), { raw: { width: meta.width!, height: meta.height!, channels: 1 } }).png().toBuffer();
    await expect(cutoutFromMask(photo, empty)).rejects.toBeInstanceOf(CutoutEmpty);
  });
});

describe("composition and the pixel check", () => {
  it.each(["4:5", "1:1", "1.91:1", "9:16"])("product on a scene at %s: exact before encoding, the check passes after", async (ratio) => {
    const { cut } = await cutout();
    const { width, height, layout: l } = layout(ratio);
    const scene = await drawScene(SCENE, width, height);
    const c = await composeScene({ scene, width, height, cutout: cut.png, layout: l, overlays, brand: "#c0392b" });
    expect(c.exact).toBe(true);
    expect(await sharp(c.jpeg).metadata()).toMatchObject({ width, height, format: "jpeg" });
    const check = await checkProduct(c);
    expect(check.status).toBe("pass");
    expect(check.pixels).toBeGreaterThan(500);
    // every overlay is outside the product
    for (const b of c.overlays.boxes) expect(b.x >= c.product!.x + c.product!.w || b.x + b.w <= c.product!.x || b.y >= c.product!.y + c.product!.h || b.y + b.h <= c.product!.y).toBe(true);
  });
  it("anything drawn over the product fails the check", async () => {
    const { cut } = await cutout();
    const { width, height, layout: l } = layout("4:5");
    const c = await composeScene({ scene: await drawScene(SCENE, width, height), width, height, cutout: cut.png, layout: l, overlays, brand: "#c0392b" });
    const p = c.product!;
    const blot = await sharp({ create: { width: Math.round(p.w / 2), height: Math.round(p.h / 3), channels: 3, background: "#2050ff" } }).png().toBuffer();
    const tampered = await sharp(c.jpeg).composite([{ input: blot, left: p.x + Math.round(p.w / 4), top: p.y + Math.round(p.h / 3) }]).jpeg({ quality: 92 }).toBuffer();
    const check = await checkProduct({ ...c, jpeg: tampered });
    expect(check.status).toBe("fail");
    // a slight recolour (a "model redrew it") fails too
    const shifted = await sharp(c.jpeg).modulate({ hue: 25 }).jpeg({ quality: 92 }).toBuffer();
    expect((await checkProduct({ ...c, jpeg: shifted })).status).toBe("fail");
  });
  it("an overlay box over the product is refused before anything is encoded", async () => {
    const { cut } = await cutout();
    const { width, height, layout: l } = layout("4:5");
    const bad: Layout = { ...l, price: { ...l.product } };
    await expect(composeScene({ scene: await drawScene(SCENE, width, height), width, height, cutout: cut.png, layout: bad, overlays, brand: "#c0392b" })).rejects.toThrow(/overlay/i);
  });
  it("the framed photo keeps the whole photo untouched; a card has no product to check", async () => {
    const { photo } = await cutout();
    const { width, height, layout: l } = layout("1:1");
    const f = await composeFramed({ scene: await drawScene(SCENE, width, height), width, height, photo, layout: l, overlays, brand: "#c0392b" });
    expect(f.exact).toBe(true);
    expect((await checkProduct(f)).status).toBe("pass");
    const card = await composeCard({ width, height, colors: ["#c0392b", "#f5e6d3"], layout: layoutFor(width, height, { headline: true, price: false, logo: "corner" }), overlays: { ...overlays, price: null }, brand: "#c0392b" });
    expect((await checkProduct(card)).status).toBe("skip");
  });
  it("renders right-to-left and non-Latin text without touching the product", async () => {
    const { cut } = await cutout();
    const { width, height, layout: l } = layout("4:5");
    for (const [text, rtl] of [["عطر الورد", true], ["গোলাপ সুগন্ধি", false]] as const) {
      const o: Overlays = { ...overlays, headline: { text, style: { ...style, rtl } } };
      const c = await composeScene({ scene: await drawScene(SCENE, width, height), width, height, cutout: cut.png, layout: l, overlays: o, brand: "#c0392b" });
      expect((await checkProduct(c)).status).toBe("pass");
    }
  });
});

describe("tolerant goldens", () => {
  /** An 8×10 grid of mean colours: the look, not the bytes (fonts and encoders may move single pixels). */
  const grid = async (jpeg: Buffer) => [...(await sharp(jpeg).resize(8, 10, { fit: "fill" }).removeAlpha().raw().toBuffer())];
  const file = join(__dirname, "golden-compose.json");

  it("a scene, a framed photo and a card look as they did", async () => {
    const { cut, photo } = await cutout();
    const { width, height, layout: l } = layout("4:5");
    const scene = await drawScene(SCENE, width, height);
    const out = {
      scene: await grid((await composeScene({ scene, width, height, cutout: cut.png, layout: l, overlays, brand: "#c0392b" })).jpeg),
      framed: await grid((await composeFramed({ scene, width, height, photo, layout: l, overlays, brand: "#c0392b" })).jpeg),
      card: await grid((await composeCard({ width, height, colors: ["#c0392b", "#f5e6d3"], layout: l, overlays, brand: "#c0392b" })).jpeg),
    };
    if (process.env.UPDATE_GOLDEN === "1" || !existsSync(file)) writeFileSync(file, `${JSON.stringify(out)}\n`);
    const golden = JSON.parse(readFileSync(file, "utf8")) as typeof out;
    for (const k of Object.keys(out) as (keyof typeof out)[]) {
      const diffs = out[k].map((v, i) => Math.abs(v - golden[k][i]));
      expect(Math.max(...diffs), k).toBeLessThanOrEqual(24);
      expect(diffs.reduce((a, b) => a + b, 0) / diffs.length, k).toBeLessThanOrEqual(4);
    }
  });
  it("the contact sheet puts every image in a grid", async () => {
    const img = await sharp({ create: { width: 200, height: 250, channels: 3, background: "#888" } }).jpeg().toBuffer();
    const sheet = await contactSheet([1, 2, 3, 4, 5].map((n) => ({ image: img, caption: `Photo ${n}` })), { cell: 120, columns: 3 });
    const m = await sharp(sheet).metadata();
    expect(m.width).toBe(360);
    expect(m.height).toBeGreaterThan(240);
  });
});
