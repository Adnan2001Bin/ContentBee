/* The A7.5 image-quality sample set (specs/ai/architecture.md §23), by hand only: no paid call unless a kept mask is
   missing (then one Photoroom sandbox call, logged and limited by A75_MAX_CALLS), and Haiku vision only with
   AI_LIVE=1 (AI_LIVE_MAX_USD caps it). Never OpenAI.

     A75_OUT=<folder> A75_MASKS=<folder with <name>.mask.png> A75_PHOTOS=<extra photos folder>
     pnpm --filter @contentbee/ai exec vitest run --config vitest.live.config.ts images-a75

   A75_BEFORE=1: the BEFORE set (the A7 composer as it was: a library scene, the generic stacked layout, Noto Sans
   overlays with panels). The AFTER set is made by `designPostImage` (the engine's DB-free core). */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "vitest";
import { checkProduct, composeScene, contactSheet, cutoutFromMask, photoForCutout } from "@contentbee/media";
import { formatMoney } from "@contentbee/shared/rules/format";
import { hashSeed, layoutFor, renderSize, type SceneBrief } from "@contentbee/shared/rules/images";
import { designStill, type StillBusiness } from "../stills";
import { VisionAnalysis } from "../providers/analysis";
import { LIVE, liveProvider, loadRootEnv, meter, spentSoFar, dollars } from "./live-env";
import { PhotoroomCutout } from "../providers/cutout";
import { LibraryScenes } from "../providers/scenes";

loadRootEnv();
const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const PHOTOS = join(ROOT, "test-assets/product-photos");
const EXTRA = (process.env.A75_PHOTOS ?? "").split(";").filter(Boolean);
const OUT = process.env.A75_OUT ?? join(process.cwd(), ".a75-live");
const MASKS = (process.env.A75_MASKS ?? "").split(";").filter(Boolean);
const MAX_CALLS = Number(process.env.A75_MAX_CALLS ?? "15");
const RUN = !!process.env.A75_OUT;

export type A75Product = { file: string; name: string; price: number; shop: string; description: string };
export const A75_PRODUCTS: A75Product[] = [
  { file: "perfume-C", name: "Copper Cologne", price: 38, shop: "beauty", description: "A fresh citrus cologne in a flat clear glass bottle with a copper cap." },
  { file: "05-glass-perfume", name: "Rose Eau de Parfum", price: 54, shop: "beauty", description: "A rose eau de parfum in a round clear glass bottle with a faceted crystal cap. Notes of rose and warm amber." },
  { file: "06-ceramic-mug", name: "Black Ceramic Mug", price: 16, shop: "home", description: "A glossy black ceramic mug, 350 ml, dishwasher safe." },
  { file: "09-candle-brass", name: "Brass Candle", price: 32, shop: "home", description: "A hand-poured soy wax candle in a brass holder. Sandalwood and vanilla scent." },
  { file: "11-potted-plant", name: "Aglaonema Plant", price: 28, shop: "home", description: "An aglaonema house plant with green and pink leaves in a white ceramic pot." },
  { file: "10-watch-reflection", name: "Steel Watch", price: 120, shop: "fashion", description: "A steel wristwatch with a black dial." },
  { file: "12-cake-slice", name: "Chocolate Cake Slice", price: 6, shop: "food", description: "A slice of layered chocolate cake." },
  { file: "01-knit-scarf", name: "Chunky Knit Scarf", price: 34, shop: "fashion", description: "A hand-knit chunky wool scarf." },
  // downloaded from Pexels for A7.5 (free licence; no brand names visible): 3394666 headphones, 14174472 sneaker
  { file: "px-3394666", name: "White Headphones", price: 59, shop: "electronics", description: "Wireless on-ear headphones in white." },
  { file: "px-14174472", name: "Cream Runner Sneaker", price: 89, shop: "fashion", description: "A cream and grey running sneaker." },
];
/** How many directions per product in the AFTER set (the rest get 2). */
const DIRECTIONS: Record<string, number> = { "perfume-C": 4, "06-ceramic-mug": 3, "px-3394666": 3, "px-14174472": 3, "11-potted-plant": 3 };

export function photoPath(file: string): string {
  for (const dir of [...EXTRA, PHOTOS]) {
    const f = join(dir, `${file}.jpg`);
    if (existsSync(f)) return f;
  }
  return join(PHOTOS, `${file}.jpg`);
}

/** Photoroom's mask, kept (A8.5 runs) or made once here: logged, limited. */
export async function keptMask(name: string, photo: Buffer): Promise<Buffer> {
  for (const dir of [...MASKS, OUT]) {
    const f = join(dir, `${name}.mask.png`);
    if (existsSync(f)) return readFileSync(f);
  }
  const log = join(OUT, "calls.log");
  const used = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter((l) => l.trim()).length : 0;
  if (used >= MAX_CALLS) throw new Error(`Photoroom call limit reached (${MAX_CALLS}).`);
  const key = process.env.CUTOUT_API_KEY;
  if (!key) throw new Error(`No kept mask for ${name} and no CUTOUT_API_KEY.`);
  appendFileSync(log, `${new Date().toISOString()} ${name}\n`);
  const out = await new PhotoroomCutout({ apiKey: key, priceMicros: 20_000 }).cutout(photo);
  writeFileSync(join(OUT, `${name}.mask.png`), out.png);
  return out.png;
}

describe.skipIf(!RUN || process.env.A75_BEFORE !== "1")("A7.5 BEFORE: the A7 composer as it was", () => {
  it("renders the before set", async () => {
    mkdirSync(join(OUT, "before"), { recursive: true });
    const lib = new LibraryScenes(process.env.SCENE_LIBRARY_DIR ? { dir: process.env.SCENE_LIBRARY_DIR } : {});
    const style = { font: "Noto Sans,Segoe UI,Arial,sans-serif" };
    const sheet: { image: Buffer; caption: string }[] = [];
    for (const p of A75_PRODUCTS) {
      const photo = (await photoForCutout(readFileSync(photoPath(p.file)))).jpeg;
      const cut = await cutoutFromMask(photo, await keptMask(p.file, photo), { serviceRgb: true });
      const brand = "#8a5a44";
      const overlays = { headline: { text: p.name, style }, price: { text: formatMoney(p.price, { currency: "USD", locale: "en-US" }), style, color: brand }, logo: { initials: "SH", color: brand, style } };
      for (const [i, ratio] of ["4:5", "1:1", "9:16"].entries()) {
        const { width, height } = renderSize(ratio);
        const layout = layoutFor(width, height, { headline: true, price: true, logo: "corner" });
        const brief: SceneBrief = { category: p.shop === "beauty" ? "beauty" : "other", season: "winter", mood: "warm", colors: [brand], ratio, attempt: i, seed: hashSeed(p.file) };
        const sc = await lib.scene({ ...brief, standing: true }, { width, height }, { horizon: layout.horizon });
        const place = sc.id.startsWith("file:") ? { surface: sc.surface ?? null, seed: hashSeed(`${p.file}:${i}`) } : undefined;
        const lightX = sc.light === "left" ? 0.2 : sc.light === "right" ? 0.8 : sc.light === "top" ? 0.5 : undefined;
        const c = await composeScene({ scene: sc.png, width, height, cutout: cut.png, layout, overlays, brand, ...(lightX != null ? { lightX } : {}), ...(place ? { place } : {}) });
        const check = await checkProduct(c);
        writeFileSync(join(OUT, "before", `${p.file}.${ratio.replace(":", "x")}.jpg`), c.jpeg);
        sheet.push({ image: c.jpeg, caption: `BEFORE ${p.name} ${ratio} · ${sc.label} · check ${check.status}` });
      }
    }
    writeFileSync(join(OUT, "before", "before-sheet.jpg"), await contactSheet(sheet, { cell: 360, columns: 6, caption: 60 }));
  }, 600_000);
});

describe.skipIf(!RUN || process.env.A75_BEFORE === "1")("A7.5 AFTER: designStill", () => {
  it("renders every product in its directions and all formats", async () => {
    mkdirSync(join(OUT, "after"), { recursive: true });
    // never OpenAI: the vision analysis only on Anthropic (Haiku)
    if (LIVE) process.env.AI_PROVIDER = "anthropic";
    const real = LIVE && process.env.ANTHROPIC_API_KEY ? new VisionAnalysis({ provider: liveProvider().provider, meter }) : null;
    // one vision call per photo (every direction of a product reuses it)
    const seen = new Map<string, Awaited<ReturnType<VisionAnalysis["interpret"]>>>();
    let current = "";
    const vision = real ? { name: "vision" as const, interpret: async (r: never, img: { mime: "image/jpeg"; data: Buffer }) => { if (!seen.has(current)) seen.set(current, await real.interpret(r, img)); return seen.get(current)!; } } : null;
    const library = new LibraryScenes(process.env.SCENE_LIBRARY_DIR ? { dir: process.env.SCENE_LIBRARY_DIR } : {});
    const only = process.env.A75_ONLY?.split(",");
    const lines: string[] = [];
    const sheet: { image: Buffer; caption: string }[] = [];
    const recentLooks: string[] = [];
    const ref = { workspaceId: "00000000-0000-0000-0000-000000000075", memberId: null, runId: null } as never;
    for (const p of A75_PRODUCTS.filter((x) => !only || only.includes(x.file))) {
      current = p.file;
      const photo = (await photoForCutout(readFileSync(photoPath(p.file)))).jpeg;
      const mask = await keptMask(p.file, photo);
      const cut = await cutoutFromMask(photo, mask, { serviceRgb: true });
      const price = formatMoney(p.price, { currency: "USD", locale: "en-US" });
      const business: StillBusiness = { name: p.name, price, priceValue: p.price, shopPrices: [p.price * 0.6, p.price, p.price * 1.5], category: p.shop, tone: null, words: p.description, brand: "#8a5a44", initials: "SH", logo: { initials: "SH" }, lang: "en", font: "Noto Sans", rtl: false, season: null };
      const n = DIRECTIONS[p.file] ?? 2;
      const ownLooks: string[] = [];
      for (let k = 0; k < n; k++) {
        const t0 = Date.now();
        const r = await designStill({ photo, cutout: cut.png, rawMask: mask, edges: cut.edges ?? null, ratios: ["4:5", "1:1", "9:16"], platforms: ["facebook", "instagram"], business, seedKey: `${p.file}:post-${k}:0`, recentLooks: [...ownLooks, ...recentLooks].slice(0, 6), library, analysis: vision ? { provider: vision as never, ref } : null });
        ownLooks.unshift(r.design.look.id);
        const tag = `${p.file}.${k + 1}.${r.design.look.id.replace(":", "-")}`;
        for (const x of r.renders) {
          writeFileSync(join(OUT, "after", `${tag}.${x.ratio.replace(":", "x")}.jpg`), x.jpeg);
          sheet.push({ image: x.jpeg, caption: `${p.name} · ${r.design.look.name} · ${r.design.set ?? r.design.background.ref} · ${x.ratio} · QA ${x.qa.ok ? "ok" : "FAIL"}` });
        }
        const prof = r.profile;
        lines.push([
          `## ${tag} (${Date.now() - t0} ms)`,
          `product: ${p.name} · ${price} · ${p.shop} · photo ${p.file}`,
          `visual profile (code): colours ${JSON.stringify(prof.colours.value)} · lightness ${JSON.stringify(prof.lightness.value)} · contrast ${JSON.stringify(prof.contrast?.value)} · temperature ${JSON.stringify(prof.temperature?.value)} · shape ${JSON.stringify(prof.shape.value)} · orientation ${JSON.stringify(prof.orientation?.value)} · materials ${JSON.stringify(prof.materials)} · finish ${JSON.stringify(prof.finish)} · transparency ${JSON.stringify(prof.transparency.value)} · reflectivity ${JSON.stringify(prof.reflectivity.value)} · complexity ${JSON.stringify(prof.complexity.value)} · resolution ${JSON.stringify(prof.resolution?.value)} · box ${JSON.stringify(prof.box?.value)}`,
          `vision (material/finish only): ${JSON.stringify(r.interpretation)}`,
          `business: ${JSON.stringify(r.design.business)}`,
          `mask: ${JSON.stringify(r.mask)} → ${r.kind}${r.fallback ? ` (${r.fallback})` : ""}`,
          `direction: ${r.design.look.name} (${r.design.look.id}) · set ${r.design.set ?? "-"} · why: ${r.design.look.why.join(" | ")}`,
          `background: ${JSON.stringify(r.design.background)}`,
          `type: ${JSON.stringify(r.design.type)} · params ${JSON.stringify(r.design.params)}`,
          `tips: ${r.design.tips ? `${r.design.tips.verdict} [${r.design.tips.problems.join(", ")}] "${r.design.tips.text}"` : "-"}`,
          ...r.renders.map((x) => `  ${x.ratio} ${x.width}x${x.height}: pixel check ${x.check.status} mean ${x.check.mean} p99 ${x.check.p99} (${x.check.pixels} px) · gain ${JSON.stringify(x.report.gain)} · QA ${x.qa.ok ? "ok" : "FAIL"} · failed soft/hard: ${x.qa.checks.filter((c) => !c.ok).map((c) => `${c.id}${c.hard ? "!" : ""} (${c.note})`).join("; ") || "none"} · words ${x.report.words.map((w) => `${w.role} cap ${Math.round(w.cap)} contrast ${w.contrast}`).join(", ")}`),
          "",
        ].join("\n"));
      }
      recentLooks.unshift(...ownLooks.slice(0, 1));
    }
    lines.push(`AI spend (vision): ${dollars(spentSoFar().costMicros)}`);
    writeFileSync(join(OUT, "samples.txt"), lines.join("\n"));
    writeFileSync(join(OUT, "contact-sheet.jpg"), await contactSheet(sheet, { cell: 360, columns: 6, caption: 34 }));
  }, 1_800_000);
});
