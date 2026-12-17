/* The composer (A7): the product's pixels are always the real photo. A cut-out keeps the photo's own colours wherever
   the mask is solid; on a scene (every platform shape) the product area of the encoded image matches the photo (the
   pixel check), and anything drawn over it fails the check; overlays never touch the product; tolerant goldens catch a
   changed look without pinning exact bytes. Set UPDATE_GOLDEN=1 to rewrite the golden grid after an intended change. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { edgeSides, layoutFor, renderSize, type Layout } from "@contentbee/shared/rules/images";
import { borderMask, checkProduct, composeCard, composeFramed, composeScene, composeVideoCard, contactSheet, madeFloor, CutoutEmpty, cutoutFromMask, cutoutSpace, drawScene, edgeContact, fitScene, footprint, photoForCutout, type Overlays, type SceneDraw } from "../compose";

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

describe("the cut-out's edges (A7 browser test)", () => {
  /** A photo whose product runs off the bottom edge (legs, a rail, a chain leaving the frame). */
  async function croppedPhoto(): Promise<Buffer> {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1000"><rect width="100%" height="100%" fill="#f1f0ee"/><rect x="300" y="300" width="200" height="700" fill="#2050a0"/></svg>`;
    return (await photoForCutout(await sharp(Buffer.from(svg)).jpeg({ quality: 95 }).toBuffer())).jpeg;
  }
  it("a product in the frame touches no edge; one that leaves it is measured on that side", async () => {
    const { cut } = await cutout();
    expect(edgeSides(cut.edges)).toEqual([]);
    const photo = await croppedPhoto();
    const off = await cutoutFromMask(photo, await borderMask(photo));
    expect(edgeSides(off.edges)).toEqual(["bottom"]);
    expect(off.edges.bottom).toBeGreaterThan(0.2);
    expect(off.edges.bottom).toBeLessThan(0.3);
  });
  it("a kept cut-out gives the same answer from its own border rows (older cut-outs are measured when next used)", async () => {
    const photo = await croppedPhoto();
    const off = await cutoutFromMask(photo, await borderMask(photo));
    const again = await edgeContact(off.png, { width: 800, height: 1000 });
    for (const k of ["top", "right", "bottom", "left"] as const) expect(again[k]).toBeCloseTo(off.edges[k], 2);
    const { cut } = await cutout();
    expect(edgeSides(await edgeContact(cut.png, { width: 800, height: 1000 }))).toEqual([]);
    expect(cutoutSpace(4000, 3000)).toEqual({ width: 2048, height: 1536 });
    expect(cutoutSpace(800, 1000)).toEqual({ width: 800, height: 1000 });
  });
});

describe("shadows stand on the ground (A7 browser test)", () => {
  const lum = (d: Buffer, i: number) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  it.each(["4:5", "1:1", "1.91:1", "9:16"])("at %s the product's lowest pixels sit on the floor line and the contact shadow is right under them", async (ratio) => {
    const { cut } = await cutout();
    const { width, height, layout: l } = layout(ratio);
    const flat: SceneDraw = { ...SCENE, kind: "gradient", wall: ["#e8e8e8", "#e8e8e8"], floor: ["#e8e8e8", "#e8e8e8"], light: { x: 0.5, y: 0.1, strength: 0 } };
    const c = await composeScene({ scene: await drawScene(flat, width, height), width, height, cutout: cut.png, layout: l, overlays: { headline: null, price: null, logo: null }, brand: "#c0392b", lightX: 0.5 });
    const p = c.product!;
    // the cut-out's transparent margin is trimmed: the product itself stands on the layout's floor
    expect(p.y + p.h).toBe(l.product.y + l.product.h);
    const alpha = { data: Buffer.from(Array.from({ length: c.reference!.width * c.reference!.height }, (_, i) => c.reference!.data[i * 4 + 3])), width: c.reference!.width, height: c.reference!.height, channels: 1 };
    const f = footprint(alpha)!;
    expect(c.shadow.groundY).toBe(p.y + f.bottom + 1);
    expect(Math.abs(c.shadow.contact.cy - c.shadow.groundY)).toBeLessThanOrEqual(2);
    expect(Math.abs(c.shadow.contact.cx - (p.x + (f.x0 + f.x1 + 1) / 2))).toBeLessThanOrEqual(1);
    const img = await sharp(c.jpeg).raw().toBuffer({ resolveWithObject: true });
    const at = (x: number, y: number) => lum(img.data, (Math.min(height - 1, y) * width + Math.round(x)) * img.info.channels);
    const cx = c.shadow.contact.cx;
    const far = at(Math.min(width - 4, p.x + p.w + width * 0.08), c.shadow.groundY + 1);
    // darkest right at the contact, fading out below: no shadow band floating under the product
    expect(far - at(cx, c.shadow.groundY + 1)).toBeGreaterThan(20);
    expect(far - at(cx, c.shadow.groundY + Math.round(height * 0.12))).toBeLessThan(8);
    expect((await checkProduct(c)).status).toBe("pass");
  });
});

describe("scene photos and busy backgrounds (A7 browser test)", () => {
  it("a photo scene is cropped so the floor line falls on its surface band", async () => {
    // a 'room': wall on top, a brown table from 70% down
    const room = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1280"><rect width="1920" height="896" fill="#dddddd"/><rect y="896" width="1920" height="384" fill="#8a5a30"/></svg>`)).png().toBuffer();
    for (const ratio of ["4:5", "9:16", "1.91:1"]) {
      const { width, height } = layout(ratio);
      const floorY = Math.round(height * 0.84);
      const out = await sharp(await fitScene(room, width, height, { surface: [0.7, 1], floorY, seed: 12345 })).raw().toBuffer({ resolveWithObject: true });
      const i = (floorY * width + Math.round(width / 2)) * out.info.channels;
      expect(out.data[i] - out.data[i + 2], ratio).toBeGreaterThan(40); // brown table, not the grey wall
    }
  });
  it("words over a busy background get a panel behind them", async () => {
    const { cut } = await cutout();
    const { width, height, layout: l } = layout("4:5");
    const plain = await composeScene({ scene: await drawScene(SCENE, width, height), width, height, cutout: cut.png, layout: l, overlays: { ...overlays, logo: null, price: null }, brand: "#c0392b" });
    const busy = await sharp({ create: { width, height, channels: 3, background: "#b08050", noise: { type: "gaussian", mean: 128, sigma: 90 } } }).png().toBuffer();
    const noisy = await composeScene({ scene: busy, width, height, cutout: cut.png, layout: l, overlays: { ...overlays, logo: null, price: null }, brand: "#c0392b" });
    expect(plain.overlays.boxes).toHaveLength(1);
    expect(noisy.overlays.boxes).toHaveLength(2);
    expect(noisy.overlays.minContrast).toBeGreaterThanOrEqual(4.5);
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
      // (A7 browser test) the ground under the product: contact shadow, ambient and cast shadow, 16×6 around the base
      base: await (async () => {
        const c = await composeScene({ scene, width, height, cutout: cut.png, layout: l, overlays, brand: "#c0392b" });
        const p = c.product!;
        const box = { left: Math.max(0, p.x - Math.round(p.w * 0.3)), top: c.shadow.groundY - Math.round(p.h * 0.05), width: Math.min(width - Math.max(0, p.x - Math.round(p.w * 0.3)), Math.round(p.w * 1.6)), height: Math.round(p.h * 0.12) };
        return [...(await sharp(c.jpeg).extract(box).resize(16, 6, { fit: "fill" }).removeAlpha().raw().toBuffer())];
      })(),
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

describe("video plates (A8 browser-test fix)", () => {
  /** A plain wall with no floor (a "wall-only" photo scene). */
  const wall = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: "#b9a58c" } }).png().toBuffer();
  // (stats() reads the whole input: cut the region out first)
  const region = async (b: Buffer, box: { left: number; top: number; width: number; height: number }) => sharp(await sharp(b).extract(box).png().toBuffer()).stats();
  const stdev = async (b: Buffer, box: { left: number; top: number; width: number; height: number }) => {
    const st = await region(b, box);
    return st.channels.slice(0, 3).reduce((n, c) => n + c.stdev, 0) / 3;
  };

  it("a wall with no floor gets one made from its own texture: darker at the seam, lighter toward the viewer", async () => {
    const W = 360, H = 640, horizon = 400;
    const out = await madeFloor(await wall(W, H), W, H, horizon);
    const m = await sharp(out).metadata();
    expect([m.width, m.height]).toEqual([W, H]);
    const mean = async (top: number) => (await region(out, { left: 0, top, width: W, height: 6 })).channels[0].mean;
    expect(await mean(horizon + 2)).toBeLessThan(await mean(H - 8));
    expect(await mean(horizon + 2)).toBeLessThan(await mean(100));
  });

  it("layers for parallax: the wall alone, and the floor + product with alpha; the flat plate stays exact", async () => {
    const { cut } = await cutout();
    const { width, height, layout: l } = layout("9:16");
    const none = { headline: null, price: null, logo: null };
    const c = await composeScene({ scene: await wall(width, height), width, height, cutout: cut.png, layout: { ...l, headline: null, price: null, logo: null }, overlays: none, brand: "#c0392b", floor: "make", layers: true });
    expect(c.exact).toBe(true);
    expect((await checkProduct(c)).status).toBe("pass");
    expect(c.layers).toBeTruthy();
    const front = await sharp(c.layers!.front).metadata();
    expect(front).toMatchObject({ width, height, hasAlpha: true });
    // the top of the front layer is see-through (the wall shows from the back layer), the product is solid
    const top = await region(c.layers!.front, { left: 0, top: 0, width, height: 20 });
    expect(top.channels[3].max).toBe(0);
    const p = c.product!;
    const mid = await region(c.layers!.front, { left: p.x + Math.round(p.w * 0.4), top: p.y + Math.round(p.h * 0.5), width: 4, height: 4 });
    expect(mid.channels[3].min).toBe(255);
    expect(c.layers!.horizon).toBeGreaterThan(0);
  });

  it("a brand card for a video with no product is full of shapes, not a flat colour", async () => {
    const W = 360, H = 640;
    const a = await composeVideoCard({ width: W, height: H, colors: ["#c0392b"], seed: 1, panel: { x: 40, y: 200, w: 280, h: 240 } });
    expect(a.product).toBeNull();
    expect(await sharp(a.jpeg).metadata()).toMatchObject({ width: W, height: H, format: "jpeg" });
    // some variation in every quarter of the frame
    for (const [left, top] of [[0, 0], [W / 2, 0], [0, H / 2], [W / 2, H / 2]]) expect(await stdev(a.jpeg, { left, top, width: W / 2, height: H / 2 })).toBeGreaterThan(4);
    const b = await composeVideoCard({ width: W, height: H, colors: ["#c0392b"], seed: 98765, panel: { x: 40, y: 200, w: 280, h: 240 } });
    expect(Buffer.compare(a.jpeg, b.jpeg)).not.toBe(0);
  });
});
