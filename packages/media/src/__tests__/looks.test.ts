/* A8.5: the looks' pixels. Mask cleaning (a watermark never shows), what a product's pixels say (any product, with
   synthetic images), and a look's plate: the product's own pixels under one small uniform gain, nothing drawn over it. */
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { EXPOSURE_MATCH, exposureGain, gainAllowed, gained, LOOK_FAMILIES, LOOKS, lookPalette } from "@contentbee/shared/rules/looks";
import { MASK_LIMITS } from "@contentbee/shared/rules/still-design";
import { cleanAlpha } from "../compose";
import { cutoutSpurs } from "../stills";
import { backStats, baseDepth, cleanCutout, composeLook, composeLookCard, productFacts } from "../looks";

const svg = (w: number, h: number, body: string) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body}</svg>`)).png().toBuffer();

/** Synthetic "unusual" products: cut-outs drawn on transparency. */
const SHAPES: Record<string, () => Promise<Buffer>> = {
  honeyJar: () => svg(300, 360, `<rect x="70" y="40" width="160" height="40" rx="8" fill="#6b4a1c"/><rect x="50" y="80" width="200" height="260" rx="30" fill="#d9941f"/><rect x="80" y="110" width="30" height="180" fill="#ffe9b0" opacity=".8"/>`),
  book: () => svg(260, 360, `<rect x="20" y="10" width="220" height="330" fill="#2a3f6e"/><rect x="20" y="10" width="18" height="330" fill="#1b2a4a"/>`),
  powerTool: () => svg(400, 300, `<rect x="30" y="40" width="300" height="90" rx="30" fill="#e0b41c"/><rect x="150" y="120" width="80" height="160" rx="16" fill="#222"/><rect x="330" y="70" width="60" height="30" fill="#888"/>`),
  plant: () => svg(300, 400, `${Array.from({ length: 9 }, (_, i) => `<ellipse cx="${150 + Math.cos(i) * 80}" cy="${150 + Math.sin(i * 1.7) * 70}" rx="60" ry="22" transform="rotate(${i * 40} ${150 + Math.cos(i) * 80} ${150 + Math.sin(i * 1.7) * 70})" fill="hsl(${110 + i * 4},55%,${30 + (i % 3) * 8}%)"/>`).join("")}<rect x="100" y="270" width="100" height="120" fill="#a0522d"/>`),
};

async function alphaOf(png: Buffer) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const a = Buffer.alloc(info.width * info.height);
  for (let i = 0; i < a.length; i++) a[i] = data[i * 4 + 3];
  return { a, w: info.width, h: info.height };
}

describe("mask cleaning (A8.5)", () => {
  it("fills a watermark's bites and holes, keeps a real gap, drops specks, feathers only the outer edge", async () => {
    const w = 200, h = 200;
    const raw = Buffer.alloc(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const inBody = x >= 40 && x < 160 && y >= 30 && y < 180;
      const watermark = x >= 80 && x < 120 && y >= 90 && y < 96; // a thin see-through stripe (a sandbox watermark)
      const hole = x >= 70 && x < 74 && y >= 60 && y < 64; // a small hole
      const handle = x >= 120 && x < 150 && y >= 120 && y < 170; // a big real gap, left empty by the service
      raw[y * w + x] = inBody && !hole && !handle ? (watermark ? 150 : 255) : 0;
      if (x >= 5 && x < 8 && y >= 5 && y < 8) raw[y * w + x] = 255; // a speck
    }
    // the watermark stripe fully see-through too (worst case)
    for (let y = 90; y < 96; y++) for (let x = 80; x < 120; x++) raw[y * w + x] = 0;
    const out = await cleanAlpha(raw, w, h);
    expect(out[93 * w + 100]).toBe(255);
    expect(out[62 * w + 72]).toBe(255);
    expect(out[145 * w + 135]).toBeLessThan(128);
    expect(out[6 * w + 6]).toBe(0);
    // inside is fully solid; the outer edge is soft
    expect(out[100 * w + 60]).toBe(255);
    const edge = [out[100 * w + 39], out[100 * w + 40], out[100 * w + 41]];
    expect(edge.some((v) => v > 0 && v < 255)).toBe(true);
  });

  it("(A7.5) a sliver of the surface at the product's base (a water splash) is dropped; a dark part like the background but like the body too stays", async () => {
    const w = 400, h = 300;
    const raw = Buffer.alloc(w * h), rgb = Buffer.alloc(w * h * 3);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const body = (x - 220) ** 2 + (y - 140) ** 2 < 100 ** 2; // a silver watch body
      const splash = x >= 60 && x < 200 && y >= 232 && y < 240; // a thin wet strip along the floor, attached at its right end
      const c = body ? [190, 195, 200] : [40, 70, 80]; // the water around is dark cyan; the splash is water too
      rgb[i * 3] = c[0]; rgb[i * 3 + 1] = c[1]; rgb[i * 3 + 2] = c[2];
      raw[i] = body || splash ? 255 : 0;
    }
    const out = await cleanAlpha(raw, w, h, rgb);
    expect(out[236 * w + 90]).toBe(0); // the splash went
    expect(out[140 * w + 220]).toBe(255); // the body stayed
    // a strip as thick as a strap end or a sole, in the body's colour, is the product: it stays
    for (let y = 214; y < 240; y++) for (let x = 60; x < 200; x++) { const i = y * w + x; raw[i] = 255; rgb[i * 3] = 190; rgb[i * 3 + 1] = 195; rgb[i * 3 + 2] = 200; }
    const kept = await cleanAlpha(raw, w, h, rgb);
    expect(kept[230 * w + 90]).toBeGreaterThan(128);
  });

  it("(A7.5 re-test) a thin fin joined to the base and a thin line rising from it go whatever their colour, QA fails them, a handle and a thick foot stay", async () => {
    const w = 400, h = 300;
    const raw = Buffer.alloc(w * h), rgb = Buffer.alloc(w * h * 3);
    const body = (x: number, y: number) => (x - 220) ** 2 + (y - 140) ** 2 < 100 ** 2;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      // a fin in the case's own silver, tapering from the base out to the left, and a 3-px dark line rising from it
      const fin = x >= 70 && x < 190 && y >= 240 - Math.max(2, Math.round(10 * (x - 70) / 120)) && y < 240;
      const line = x >= 100 && x < 103 && y >= 160 && y < 240;
      const c = line ? [50, 52, 55] : [190, 195, 200];
      rgb[i * 3] = c[0]; rgb[i * 3 + 1] = c[1]; rgb[i * 3 + 2] = c[2];
      raw[i] = body(x, y) || fin || line ? 255 : 0;
    }
    const spurs = (b: Buffer) => cutoutSpurs({ data: b, width: w, height: h, channels: 1 } as never);
    expect(spurs(raw)).toBeGreaterThan(MASK_LIMITS.spurs);
    const out = await cleanAlpha(raw, w, h, rgb);
    expect(out[237 * w + 110]).toBe(0); // the fin went
    expect(out[200 * w + 101]).toBe(0); // the line went
    expect(out[140 * w + 220]).toBe(255); // the body stayed
    expect(spurs(out)).toBeLessThanOrEqual(MASK_LIMITS.spurs);
    // a mug: its handle (thin, beside the body, not at the base) and a thick foot stay
    const mug = Buffer.alloc(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const inBody = x >= 120 && x < 260 && y >= 60 && y < 240;
      const handle = ((x - 275) ** 2 + (y - 130) ** 2 < 45 ** 2) && ((x - 275) ** 2 + (y - 130) ** 2 > 33 ** 2) && x > 255;
      const foot = x >= 110 && x < 270 && y >= 226 && y < 240;
      mug[y * w + x] = inBody || handle || foot ? 255 : 0;
    }
    const m2 = await cleanAlpha(mug, w, h, null);
    expect(m2[130 * w + 315]).toBe(255);
    expect(m2[233 * w + 115]).toBe(255);
  });

  it("cleanCutout keeps the photo's colours and only changes alpha", async () => {
    const png = await svg(120, 120, `<circle cx="60" cy="60" r="45" fill="#c04040"/><rect x="40" y="58" width="40" height="4" fill="#000" fill-opacity="0"/>`);
    const clean = await cleanCutout(png);
    const a = await sharp(png).ensureAlpha().raw().toBuffer();
    const b = await sharp(clean).ensureAlpha().raw().toBuffer();
    const i = (60 * 120 + 60) * 4;
    expect([b[i], b[i + 1], b[i + 2]]).toEqual([a[i], a[i + 1], a[i + 2]]);
    expect(b[i + 3]).toBe(255);
  });
});

describe("what a product's pixels say (any product)", () => {
  it("reads colour, lightness, shape and texture of unusual products", async () => {
    const honey = await productFacts(await SHAPES.honeyJar());
    expect(honey.saturation).toBeGreaterThan(0.4);
    expect(honey.fill!).toBeGreaterThan(0.7);
    const book = await productFacts(await SHAPES.book());
    expect(book.aspect).toBeGreaterThan(1.3);
    expect(book.lightness).toBeLessThan(0.4);
    const tool = await productFacts(await SHAPES.powerTool());
    expect(tool.aspect).toBeLessThan(1);
    expect(tool.fill!).toBeLessThan(0.75);
    const plant = await productFacts(await SHAPES.plant());
    expect(plant.colours[0].hex).toMatch(/^#/);
    expect(plant.texture!).toBeGreaterThan(book.texture!);
  });

  it("tells an eye-level photo from one taken from above (the base's curve)", async () => {
    const eye = await svg(200, 300, `<rect x="40" y="20" width="120" height="260" fill="#888"/>`);
    const high = await svg(200, 300, `<rect x="40" y="20" width="120" height="230" fill="#888"/><ellipse cx="100" cy="250" rx="60" ry="30" fill="#888"/>`);
    const top = await svg(200, 200, `<circle cx="100" cy="100" r="80" fill="#888"/>`);
    expect((await productFacts(eye)).view).toBe("eye");
    expect((await productFacts(high)).view).toBe("high");
    // (A8.5 fix 1) a round, full shape (a watch face, a plate) is no proof of a top view: eye level, not sure
    const round = await productFacts(top);
    expect(round.view).toBe("eye");
    expect(round.viewSure).toBe(false);
    const { a, w, h } = await alphaOf(eye);
    const rgba = Buffer.alloc(w * h * 4);
    for (let i = 0; i < w * h; i++) rgba[i * 4 + 3] = a[i];
    expect(baseDepth(rgba, w, h, 4)).toBeLessThan(0.05);
  });
});

describe("a look's plate", () => {
  it("every family and variant draws; the product's solid pixels are its own under one allowed gain", async () => {
    const cut = await SHAPES.honeyJar();
    const facts = await productFacts(cut);
    const W = 270, H = 480;
    for (const family of LOOK_FAMILIES.filter((f) => f !== "photo_scene")) {
      for (let v = 0; v < LOOKS[family].variants.length; v++) {
        const palette = lookPalette(family, v, facts, "#3d5a80");
        const c = await composeLook({ family, variant: v, palette, width: W, height: H, cutout: cut, box: { x: 20, y: 110, w: 230, h: 260 }, seed: 42, view: facts.view, gainFor: (st) => exposureGain(facts, { lightness: st, key: palette.key }) });
        expect(c.exact).toBe(true);
        expect(gainAllowed(c.gain)).toBe(true);
        expect(c.layers.front.length).toBeGreaterThan(0);
        // the reference stays ungained; the plate has reference × gain on solid pixels
        const ref = c.reference!;
        const { data } = await sharp(c.layers.front).raw().toBuffer({ resolveWithObject: true });
        const pb = c.product!;
        let checked = 0;
        for (let y = 0; y < ref.height; y += 7) for (let x = 0; x < ref.width; x += 7) {
          const ri = (y * ref.width + x) * 4;
          if (ref.data[ri + 3] !== 255) continue;
          const fi = ((pb.y + y) * W + pb.x + x) * 4;
          for (let k = 0; k < 3; k++) expect(data[fi + k]).toBe(gained(ref.data[ri + k], c.gain[k]));
          checked++;
        }
        expect(checked).toBeGreaterThan(20);
      }
    }
  }, 120_000);

  it("a brand card in a look, and text-background stats for the contrast check", async () => {
    const palette = lookPalette("festive", 0, null, "#c2477a");
    const card = await composeLookCard({ family: "festive", variant: 0, palette, width: 270, height: 480, seed: 3, panel: { x: 20, y: 150, w: 230, h: 200 } });
    expect(card.product).toBeNull();
    const st = await backStats(card.jpeg, { x: 0, y: 0, w: 270, h: 60 });
    expect(st.light.every((v, i) => v >= st.dark[i])).toBe(true);
    expect(EXPOSURE_MATCH.max).toBeLessThan(1.1);
  });
});
