/* The image engine's @live suite (A7, specs/ai/testing.md §6): the real Photoroom service (a `sandbox_` key is free and
   watermarked) on a few of the owner's test photos (test-assets/product-photos, git-ignored), then our composer on
   library scenes. By hand only: AI_LIVE=1 and CUTOUT_API_KEY. Each photo's mask is kept in the output folder, so a
   second run makes no new calls; every call is logged in calls.log there, and the suite refuses to pass A7_LIVE_MAX_CALLS
   (default 20) in that log. A7_SHEET=1 also makes a contact sheet of all 12 photos for a person to judge (A7 browser-test
   fixes: contact-sheet-v2.jpg, three scenes per product from the photo library in SCENE_LIBRARY_DIR when set, the
   edge check's result per photo, and the framed image where the check says so).

   AI_LIVE=1 A7_LIVE_OUT=<folder> pnpm --filter @contentbee/ai live -- images */
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkProduct, composeFramed, composeScene, contactSheet, cutoutFromMask, photoForCutout } from "@contentbee/media";
import { cutoutUse, edgeSides } from "@contentbee/shared/rules/images";
import { formatMoney } from "@contentbee/shared/rules/format";
import { hashSeed, imageRatios, layoutFor, renderSize, type SceneBrief, type Season } from "@contentbee/shared/rules/images";
import { loadRootEnv } from "./live-env";
import { PhotoroomCutout } from "../providers/cutout";
import { LibraryScenes } from "../providers/scenes";

loadRootEnv();
const KEY = process.env.CUTOUT_API_KEY ?? "";
const LIVE = process.env.AI_LIVE === "1" && KEY.length > 10;
const PHOTOS = fileURLToPath(new URL("../../../../test-assets/product-photos", import.meta.url));
const OUT = process.env.A7_LIVE_OUT ?? join(process.cwd(), ".a7-live");
const MAX_CALLS = Number(process.env.A7_LIVE_MAX_CALLS ?? "20");
const LOG = join(OUT, "calls.log");

const callsSoFar = () => (existsSync(LOG) ? readFileSync(LOG, "utf8").split("\n").filter((l) => l.trim()).length : 0);

/** The photo's mask from Photoroom, once: kept as <name>.mask.png in the output folder. */
async function maskFor(service: PhotoroomCutout, name: string, photo: Buffer): Promise<{ png: Buffer; called: boolean }> {
  const file = join(OUT, `${name}.mask.png`);
  if (existsSync(file)) return { png: readFileSync(file), called: false };
  if (callsSoFar() >= MAX_CALLS) throw new Error(`Photoroom call limit for this test reached (${MAX_CALLS}).`);
  appendFileSync(LOG, `${new Date().toISOString()} ${name}\n`);
  const out = await service.cutout(photo);
  writeFileSync(file, out.png);
  return { png: out.png, called: true };
}

const NAMES: Record<string, { name: string; price: number; category: string }> = {
  "01-knit-scarf": { name: "Knit Scarf", price: 29, category: "fashion" },
  "02-tshirts-on-rack": { name: "Cotton T-shirts", price: 18, category: "fashion" },
  "03-leather-handbag": { name: "Leather Handbag", price: 129, category: "fashion" },
  "04-sunglasses": { name: "Classic Sunglasses", price: 59, category: "fashion" },
  "05-glass-perfume": { name: "Rose Eau de Parfum", price: 54, category: "beauty" },
  "06-ceramic-mug": { name: "Ceramic Mug", price: 16, category: "other" },
  "07-sneakers-wood": { name: "Canvas Sneakers", price: 75, category: "fashion" },
  "08-gold-pendant": { name: "Gold Pendant", price: 89, category: "fashion" },
  "09-candle-brass": { name: "Brass Candle", price: 32, category: "other" },
  "10-watch-reflection": { name: "Steel Watch", price: 199, category: "electronics" },
  "11-potted-plant": { name: "Potted Plant", price: 24, category: "other" },
  "12-cake-slice": { name: "Chocolate Cake Slice", price: 6, category: "food" },
};

/** One photo through the whole pipeline: cut-out (mask from the service, pixels from the photo), a library scene per
 *  ratio, overlays, the pixel check. */
async function compose(service: PhotoroomCutout, file: string, ratios: string[], attempt = 0) {
  const name = file.replace(/\.jpg$/, "");
  const meta = NAMES[name] ?? { name, price: 10, category: "other" };
  const photo = (await photoForCutout(readFileSync(join(PHOTOS, file)))).jpeg;
  const mask = await maskFor(service, name, photo);
  const cut = await cutoutFromMask(photo, mask.png, { serviceRgb: true });
  writeFileSync(join(OUT, `${name}.cutout.png`), cut.png);
  const lib = new LibraryScenes();
  const style = { font: "Noto Sans,Segoe UI,Arial,sans-serif" };
  const overlays = { headline: { text: meta.name, style }, price: { text: formatMoney(meta.price, { currency: "USD", locale: "en-US" }), style, color: "#8a3b2e" }, logo: { initials: "CB", color: "#8a3b2e", style } };
  const out = [];
  for (const ratio of ratios) {
    const { width, height } = renderSize(ratio);
    const layout = layoutFor(width, height, { headline: true, price: true, logo: "corner" });
    const brief: SceneBrief = { category: meta.category, season: "summer", mood: "warm", colors: ["#8a3b2e"], ratio, attempt, seed: hashSeed(name) };
    const scene = await lib.scene(brief, { width, height }, { horizon: layout.horizon });
    const c = await composeScene({ scene: scene.png, width, height, cutout: cut.png, layout, overlays, brand: "#8a3b2e" });
    const check = await checkProduct(c);
    writeFileSync(join(OUT, `${name}.${ratio.replace(":", "x")}.jpg`), c.jpeg);
    out.push({ ratio, c, check, scene: scene.label });
  }
  const framed = await (async () => {
    const { width, height } = renderSize("4:5");
    const layout = layoutFor(width, height, { headline: true, price: true, logo: "corner" });
    const scene = await lib.scene({ category: meta.category, season: "summer", mood: "warm", colors: ["#8a3b2e"], ratio: "4:5", attempt, seed: hashSeed(name) }, { width, height }, { horizon: layout.horizon });
    return composeFramed({ scene: scene.png, width, height, photo, layout, overlays, brand: "#8a3b2e" });
  })();
  return { name, meta, cut, out, framed, called: mask.called };
}

describe.skipIf(!LIVE)("@live Photoroom sandbox → our composer (A7)", () => {
  mkdirSync(OUT, { recursive: true });
  const service = new PhotoroomCutout({ apiKey: KEY, priceMicros: 20_000 });

  it.each(["04-sunglasses.jpg", "05-glass-perfume.jpg", "08-gold-pendant.jpg", "11-potted-plant.jpg"])("%s: a real cut-out, the product's pixels unchanged on every platform shape", async (file) => {
    const r = await compose(service, file, imageRatios(["facebook", "instagram"], "image"));
    expect(r.cut.coverage).toBeGreaterThan(0.01);
    for (const x of r.out) {
      expect(x.c.exact, x.ratio).toBe(true);
      expect(x.check.status, `${file} ${x.ratio} mean ${x.check.mean} p99 ${x.check.p99}`).toBe("pass");
    }
    console.log(`${file}: coverage ${(r.cut.coverage * 100).toFixed(1)}%, checks ${r.out.map((x) => `${x.ratio} ${x.check.mean}/${x.check.p99}`).join(", ")}${r.called ? " (1 call)" : " (cached)"}`);
  });

  it.skipIf(process.env.A7_SHEET !== "1")("contact sheet v2: every photo on three scenes, its edge check, framed where the check says so", async () => {
    const files = readdirSync(PHOTOS).filter((f) => /^\d\d-.*\.jpg$/.test(f)).sort();
    const lib = new LibraryScenes(process.env.SCENE_LIBRARY_DIR ? { dir: process.env.SCENE_LIBRARY_DIR } : {});
    const items: { image: Buffer; caption: string }[] = [];
    const used: string[] = [];
    const seasons: Season[] = ["winter", "summer", "autumn"];
    const style = { font: "Noto Sans,Segoe UI,Arial,sans-serif" };
    for (const f of files) {
      const name = f.replace(/\.jpg$/, "");
      const meta = NAMES[name] ?? { name, price: 10, category: "other" };
      const prepared = await photoForCutout(readFileSync(join(PHOTOS, f)));
      const mask = await maskFor(service, name, prepared.jpeg);
      const cut = await cutoutFromMask(prepared.jpeg, mask.png, { serviceRgb: true });
      const sides = edgeSides(cut.edges);
      const use = cutoutUse(null, cut.edges).use;
      const overlays = { headline: { text: meta.name, style }, price: { text: formatMoney(meta.price, { currency: "USD", locale: "en-US" }), style, color: "#8a3b2e" }, logo: { initials: "CB", color: "#8a3b2e", style } };
      const { width, height } = renderSize("4:5");
      const layout = layoutFor(width, height, { headline: true, price: true, logo: "corner" });
      const product: string[] = [];
      for (let i = 0; i < 3; i++) {
        const brief: SceneBrief = { category: meta.category, season: seasons[i], mood: i === 1 ? "fresh" : "warm", colors: ["#8a3b2e"], ratio: "4:5", attempt: i, seed: hashSeed(name) };
        // the engine's rule: not the product's recent scenes, nor the workspace's newest six
        const sc = await lib.scene(brief, { width, height }, { exclude: [...product, ...used.slice(-6)], horizon: layout.horizon });
        product.push(sc.id);
        used.push(sc.id);
        const place = sc.id.startsWith("file:") ? { surface: sc.surface ?? null, seed: hashSeed(`${name}:${i}`) } : undefined;
        const lightX = sc.light === "left" ? 0.2 : sc.light === "right" ? 0.8 : sc.light === "top" ? 0.5 : undefined;
        const framed = use === "framed";
        const c = framed
          ? await composeFramed({ scene: sc.png, width, height, photo: prepared.jpeg, layout, overlays, brand: "#8a3b2e", ...(place ? { place } : {}) })
          : await composeScene({ scene: sc.png, width, height, cutout: cut.png, layout, overlays, brand: "#8a3b2e", ...(lightX != null ? { lightX } : {}), ...(place ? { place } : {}) });
        const check = await checkProduct(c);
        if (i === 0) writeFileSync(join(OUT, `${name}.v2.jpg`), c.jpeg);
        const edge = sides.length ? `edge ${sides.map((k) => `${k} ${(cut.edges[k] * 100).toFixed(1)}%`).join(", ")} → framed` : "edges clear → cut-out";
        items.push({ image: c.jpeg, caption: `${meta.name} · ${seasons[i]} · ${sc.label} · check ${check.status} · ${edge}` });
        expect(check.status, `${name} ${sc.id}`).toBe("pass");
      }
    }
    writeFileSync(join(OUT, "contact-sheet-v2.jpg"), await contactSheet(items, { cell: 360, columns: 6, caption: 80 }));
    console.log(`contact-sheet-v2: ${items.length} images; Photoroom calls in ${LOG}: ${callsSoFar()}`);
    expect(callsSoFar()).toBeLessThanOrEqual(MAX_CALLS);
  });

  it.skipIf(process.env.A7_SHEET !== "1")("contact sheet of all 12 photos (4:5 on a library scene, plus the framed fallback)", async () => {
    const files = readdirSync(PHOTOS).filter((f) => /^\d\d-.*\.jpg$/.test(f)).sort();
    const items: { image: Buffer; caption: string }[] = [];
    const framed: { image: Buffer; caption: string }[] = [];
    for (const f of files) {
      const r = await compose(service, f, ["4:5"]);
      const x = r.out[0];
      items.push({ image: x.c.jpeg, caption: `${r.meta.name} · ${x.scene} · check ${x.check.status} (${x.check.mean}/${x.check.p99})` });
      framed.push({ image: r.framed.jpeg, caption: `${r.meta.name} · framed (fallback)` });
    }
    writeFileSync(join(OUT, "contact-sheet.jpg"), await contactSheet(items, { cell: 420, columns: 4 }));
    writeFileSync(join(OUT, "contact-sheet-framed.jpg"), await contactSheet(framed, { cell: 300, columns: 6 }));
    // one image in other shapes, so the layouts can be judged too
    const shapes = await compose(service, "05-glass-perfume.jpg", ["1:1", "1.91:1", "9:16"], 1);
    writeFileSync(join(OUT, "contact-sheet-shapes.jpg"), await contactSheet(shapes.out.map((x) => ({ image: x.c.jpeg, caption: `${x.ratio} · ${x.scene}` })), { cell: 420, columns: 3 }));
    console.log(`Photoroom calls in ${LOG}: ${callsSoFar()}`);
    expect(callsSoFar()).toBeLessThanOrEqual(MAX_CALLS);
  });
});
