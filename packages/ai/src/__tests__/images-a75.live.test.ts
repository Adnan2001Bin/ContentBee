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
import { SAME_PRODUCT } from "@contentbee/shared/rules/still-design";
const SAME_MAX = SAME_PRODUCT.deltaEMax;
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
  // a crop of 01-knit-scarf (the folded knits on the floor), for a flat lay of clothing
  { file: "01b-folded-knits", name: "Folded Knit Scarves", price: 29, shop: "fashion", description: "Hand-knit wool scarves in brown and rust stripes." },
];
/** How many directions per product in the AFTER set (the rest get 2). */
const DIRECTIONS: Record<string, number> = { "10-watch-reflection": 3, "perfume-C": 4, "06-ceramic-mug": 3, "px-3394666": 3, "px-14174472": 3, "11-potted-plant": 3 };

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

describe.skipIf(!RUN || process.env.A75_BEFORE !== "1" || !!process.env.A75_PREVIEW)("A7.5 BEFORE: the A7 composer as it was", () => {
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

describe.skipIf(!RUN || process.env.A75_BEFORE === "1" || !!process.env.A75_PREVIEW)("A7.5 AFTER: designStill", () => {
  it("renders every product in its directions and all formats", async () => {
    mkdirSync(join(OUT, "after"), { recursive: true });
    // never OpenAI: the vision analysis only on Anthropic (Haiku)
    if (LIVE) process.env.AI_PROVIDER = "anthropic";
    const real = LIVE && process.env.ANTHROPIC_API_KEY ? new VisionAnalysis({ provider: liveProvider().provider, meter }) : null;
    // one vision call per photo (every direction of a product reuses it)
    const seen = new Map<string, Awaited<ReturnType<VisionAnalysis["interpret"]>>>();
    let current = "";
    const vision = real ? { name: "vision" as const, interpret: async (r: never, img: { mime: "image/jpeg"; data: Buffer }, cut?: never) => { if (!seen.has(current)) seen.set(current, await real.interpret(r, img, cut)); return seen.get(current)!; } } : null;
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
      const ownPres: string[] = [];
      for (let k = 0; k < n; k++) {
        const t0 = Date.now();
        const r = await designStill({ photo, cutout: cut.png, rawMask: mask, edges: cut.edges ?? null, ratios: ["4:5", "1:1", "9:16"], platforms: ["facebook", "instagram"], business, seedKey: `${p.file}:post-${k}:0`, recentLooks: [...ownLooks, ...recentLooks].slice(0, 6), recentPresentations: ownPres, library, analysis: vision ? { provider: vision as never, ref } : null });
        ownLooks.unshift(r.design.look.id);
        if (r.design.presentation) ownPres.unshift(r.design.presentation.type);
        const tag = `${p.file}.${k + 1}.${r.design.look.id.replace(":", "-")}`;
        for (const x of r.renders) {
          writeFileSync(join(OUT, "after", `${tag}.${x.ratio.replace(":", "x")}.jpg`), x.jpeg);
          sheet.push({ image: x.jpeg, caption: `${p.name} · ${r.design.presentation?.type ?? "-"} · ${r.design.look.name} · ${r.design.set ?? r.design.background.ref} · ${x.ratio} · QA ${x.qa.ok ? "ok" : "FAIL"}` });
        }
        const prof = r.profile;
        lines.push([
          `## ${tag} (${Date.now() - t0} ms)`,
          `product: ${p.name} · ${price} · ${p.shop} · photo ${p.file}`,
          `visual profile (code): colours ${JSON.stringify(prof.colours.value)} · lightness ${JSON.stringify(prof.lightness.value)} · contrast ${JSON.stringify(prof.contrast?.value)} · temperature ${JSON.stringify(prof.temperature?.value)} · shape ${JSON.stringify(prof.shape.value)} · orientation ${JSON.stringify(prof.orientation?.value)} · materials ${JSON.stringify(prof.materials)} · finish ${JSON.stringify(prof.finish)} · transparency ${JSON.stringify(prof.transparency.value)} · reflectivity ${JSON.stringify(prof.reflectivity.value)} · complexity ${JSON.stringify(prof.complexity.value)} · resolution ${JSON.stringify(prof.resolution?.value)} · box ${JSON.stringify(prof.box?.value)}`,
          `vision (material/finish/only-product/presentations): ${JSON.stringify(r.interpretation)}`,
          `presentation: ${r.design.presentation?.type} (${r.design.presentation?.source}) · ${r.design.presentation?.why.join(" | ")}`,
          `business: ${JSON.stringify(r.design.business)}`,
          `mask: ${JSON.stringify(r.mask)} → ${r.kind}${r.fallback ? ` (${r.fallback})` : ""}`,
          `direction: ${r.design.look.name} (${r.design.look.id}) · set ${r.design.set ?? "-"} · why: ${r.design.look.why.join(" | ")}`,
          `background: ${JSON.stringify(r.design.background)}`,
          `type: ${JSON.stringify(r.design.type)} · params ${JSON.stringify(r.design.params)}`,
          `tips: ${r.design.tips ? `${r.design.tips.verdict} [${r.design.tips.problems.join(", ")}] "${r.design.tips.text}"` : "-"}`,
          ...r.renders.map((x) => `  ${x.ratio} ${x.width}x${x.height}: same-product check ${x.check.status} ${x.check.same ? `IoU ${x.check.same.iou} ΔE ${x.check.same.deltaE.join("/")} ab ${x.check.same.deltaAB?.join("/")} halo ${x.check.same.halo} structure ${x.check.same.structure}/${x.check.same.tile}` : `mean ${x.check.mean} p99 ${x.check.p99}`} · gain ${JSON.stringify(x.report.gain)} · edge ${x.report.edgeSeparation ?? "-"} glow ${x.report.outlineGlow ?? "-"} · product ${x.report.product ? `${Math.round((x.report.product.h / x.height) * 100)} % of height` : "-"} · QA ${x.qa.ok ? "ok" : "FAIL"} · failed soft/hard: ${x.qa.checks.filter((c) => !c.ok).map((c) => `${c.id}${c.hard ? "!" : ""} (${c.note})`).join("; ") || "none"} · words ${x.report.words.map((w) => `${w.role} cap ${Math.round(w.cap)} contrast ${w.contrast}`).join(", ")}`),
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

/* A75_PREVIEW=1: the same look and seed under the old rule (the product's exact pixels, one capped gain) and the new
   one (recognisably the same product: relit to the scene, clear glass showing the scene), 4:5, side by side. Code
   analysis only (no vision call), kept masks only. */
const PREVIEW: { file: string; look: string }[] = [
  { file: "01b-folded-knits", look: process.env.A75_KNITS_LOOK ?? "clean_minimal:0" },
  { file: "perfume-C", look: "luxe_dark:1" },
  { file: "perfume-C", look: "soft_pastel:0" },
  { file: "05-glass-perfume", look: "soft_pastel:2" },
  { file: "06-ceramic-mug", look: "warm_cosy:0" },
  { file: "10-watch-reflection", look: "street_urban:0" },
  { file: "px-14174472", look: "bold_pop:2" },
  { file: "px-3394666", look: "luxe_dark:1" },
];
describe.skipIf(!RUN || !process.env.A75_PREVIEW)("A7.5 preview: old rule | new rule", () => {
  it("renders each product in its look under both rules", async () => {
    mkdirSync(join(OUT, "pairs"), { recursive: true });
    const sheet: { image: Buffer; caption: string }[] = [];
    const notes: string[] = ["A7.5 preview: old rule (exact pixels, one capped uniform gain) | new rule (recognisably the same product), same look and seed, 4:5.", ""];
    for (const v of PREVIEW.filter((x) => { const only = process.env.A75_ONLY; return only ? only.split(",").includes(x.file) : x.file !== "01b-folded-knits"; })) {
      const p = A75_PRODUCTS.find((x) => x.file === v.file)!;
      const photo = (await photoForCutout(readFileSync(photoPath(p.file)))).jpeg;
      const mask = await keptMask(p.file, photo);
      const cut = await cutoutFromMask(photo, mask, { serviceRgb: true });
      const price = formatMoney(p.price, { currency: "USD", locale: "en-US" });
      const business: StillBusiness = { name: p.name, price, priceValue: p.price, shopPrices: [p.price * 0.6, p.price, p.price * 1.5], category: p.shop, tone: null, words: p.description, brand: "#8a5a44", initials: "SH", logo: { initials: "SH" }, lang: "en", font: "Noto Sans", rtl: false, season: null };
      const base = { photo, cutout: cut.png, rawMask: mask, edges: cut.edges ?? null, edgesDecided: true, ratios: ["4:5"], platforms: ["facebook", "instagram"] as ("facebook" | "instagram")[], business, seedKey: process.env.A75_SEEDKEY ?? `${p.file}:preview:0`, recentLooks: [], library: null, look: v.look, presentation: (process.env.A75_PRES ?? "studio") as "studio" };
      const old = await designStill({ ...base, rule: "exact" });
      const neu = await designStill({ ...base, rule: "same" });
      const a = old.renders[0], b = neu.renders[0];
      const pair = await contactSheet([{ image: a.jpeg, caption: "OLD rule: exact pixels, one capped gain" }, { image: b.jpeg, caption: `NEW rule: same product, relit · check ${b.check.status}` }], { cell: 720, columns: 2, caption: 28 });
      const tag = `${p.file}.${v.look.replace(":", "-")}`;
      writeFileSync(join(OUT, "pairs", `${tag}.old-new.jpg`), pair);
      writeFileSync(join(OUT, "pairs", `${tag}.new.jpg`), b.jpeg);
      sheet.push({ image: pair, caption: `${p.name} · ${neu.design.look.name} (${neu.design.look.id}) · old | new · ${b.check.status === "pass" ? "same product ✓" : "CHECK FAIL"}` });
      const s = b.check.same;
      notes.push(
        `## ${p.name} · ${neu.design.look.name} (${neu.design.look.id}) · set ${neu.design.set ?? neu.design.background.ref}`,
        `old: gain ${JSON.stringify(a.report.gain)} · pixel check ${a.check.status} (mean ${a.check.mean}, p99 ${a.check.p99})`,
        `new: relight gain ${JSON.stringify(b.report.gain)}, key-light falloff, scene light wrap at the outline${neu.profile.transparency.value === "clear" ? ", see-through glass shows the scene (tinted)" : ""} · edge separation ${b.report.edgeSeparation ?? "-"} · glow outside the outline ${b.report.outlineGlow ?? "-"} (old ${a.report.outlineGlow ?? "-"})`,
        `same-product check: ${b.check.status} · IoU ${s?.iou} · aspect change ${s?.aspect} · ΔE per main colour ${s?.deltaE.join(" / ")} (max ${SAME_MAX}) · ΔE a,b (hue+chroma) ${s?.deltaAB?.join(" / ")} (max ${SAME_PRODUCT.deltaABMax}) · halo ${s?.halo} (label line ${s?.labelHalo ?? "-"}; max ${SAME_PRODUCT.haloMax}) · structure ${s?.structure} · weakest detailed tile ${s?.tile} · shown ${s?.shown} · ${b.check.note}`,
        `design: ${neu.kind}${neu.fallback ? ` (${neu.fallback})` : ""} · why (last): ${neu.design.look.why.slice(-4).join(" | ")}`,
        `QA: ${b.qa.ok ? "ok" : "FAIL"} ${b.qa.checks.filter((c) => !c.ok).map((c) => `${c.id}${c.hard ? "!" : ""}`).join(", ")}`,
        "",
      );
    }
    writeFileSync(join(OUT, "notes.txt"), notes.join("\n"));
    writeFileSync(join(OUT, "preview-sheet.jpg"), await contactSheet(sheet, { cell: 640, columns: 2, caption: 40 }));
  }, 900_000);
});

/* A75_FORCE="file|look|presentation;…": the given look and presentation (as the owner's choice: code refuses an
   impossible one and says why), every ratio, new rule only; code analysis only (no vision call), kept masks only. */
/** Products only the forced renders use (kept masks from A8's live run): e.g. a close-up needs a product that doesn't
 *  already fill its photo. */
const FORCE_ONLY: A75Product[] = [
  { file: "03-leather-handbag", name: "Leather Handbag", price: 140, shop: "fashion", description: "A brown leather handbag." },
  { file: "04-sunglasses", name: "Classic Sunglasses", price: 45, shop: "fashion", description: "Sunglasses with dark lenses." },
  { file: "07-sneakers-wood", name: "Canvas Sneakers", price: 65, shop: "fashion", description: "A pair of canvas sneakers." },
  { file: "08-gold-pendant", name: "Gold Pendant", price: 180, shop: "jewellery", description: "A gold pendant on a fine chain." },
];
describe.skipIf(!RUN || !process.env.A75_FORCE)("A7.5 forced renders", () => {
  it("renders each forced case", async () => {
    mkdirSync(join(OUT, "forced"), { recursive: true });
    const notes: string[] = [];
    for (const spec of process.env.A75_FORCE!.split(";").filter(Boolean)) {
      const [file, look, pres] = spec.split("|");
      const p = [...A75_PRODUCTS, ...FORCE_ONLY].find((x) => x.file === file)!;
      const photo = (await photoForCutout(readFileSync(photoPath(p.file)))).jpeg;
      const mask = await keptMask(p.file, photo);
      const cut = await cutoutFromMask(photo, mask, { serviceRgb: true });
      const price = formatMoney(p.price, { currency: "USD", locale: "en-US" });
      const business: StillBusiness = { name: p.name, price, priceValue: p.price, shopPrices: [p.price * 0.6, p.price, p.price * 1.5], category: p.shop, tone: null, words: p.description, brand: "#8a5a44", initials: "SH", logo: { initials: "SH" }, lang: "en", font: "Noto Sans", rtl: false, season: null };
      const r = await designStill({ photo, cutout: cut.png, rawMask: mask, edges: cut.edges ?? null, edgesDecided: true, ratios: (process.env.A75_RATIOS ?? "4:5,1:1,9:16").split(","), platforms: ["facebook", "instagram"], business, seedKey: `${p.file}:forced:0`, recentLooks: [], library: null, look, presentation: pres as "studio" });
      const tag = `${p.file}.${look.replace(":", "-")}.${pres}`;
      for (const x of r.renders) writeFileSync(join(OUT, "forced", `${tag}.${x.ratio.replace(":", "x")}.jpg`), x.jpeg);
      notes.push(`## ${p.name} · asked ${look} + ${pres}`, `presentation: ${r.design.presentation?.type} (${r.design.presentation?.source}) · ${r.design.presentation?.why.join(" | ")}`, `look why: ${r.design.look.why.join(" | ")}`, `design: ${r.kind}${r.fallback ? ` (${r.fallback})` : ""} · look ${r.design.look.id} · ${r.renders.map((x) => `${x.ratio} QA ${x.qa.ok ? "ok" : "FAIL " + x.qa.checks.filter((c) => !c.ok).map((c) => c.id).join(",")} · check ${x.check.status} · product ${JSON.stringify(x.report.product)} · words ${x.report.words.map((w) => `${w.role} ${w.contrast}`).join(", ")}`).join(" || ")}`, "");
    }
    writeFileSync(join(OUT, "forced", `notes${process.env.A75_FORCE_TAG ?? ""}.txt`), notes.join("\n"));
  }, 900_000);
});
