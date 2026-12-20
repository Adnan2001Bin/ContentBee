/* The video engine's @live suite (A8, specs/ai/testing.md §10), by hand only.

   1. Storyboards on the real provider (AI_LIVE=1, AI_LIVE_MAX_USD): three of the owner's test products × two templates,
      each answer through the same code checks as production (no price, amount or offer in the AI's words; the price only
      on the closing scene, written by code; the lengths add up; a mood from the list).
   2. The sample set (also TEST_INFRA=1 and A8_SAMPLES=1): the same products as real posts on a test database, made by
      the whole engine: the cut-out (Photoroom's mask kept from the A7 run in A8_MASKS, or one call each with
      CUTOUT_API_KEY, at most A8_LIVE_MAX_CALLS = 10 logged in calls.log), library scenes (SCENE_LIBRARY_DIR), the
      storyboard on the real provider, music from test-assets/music, the Remotion render (FFmpeg when it fails), the
      frame check and the platform checks. MP4s, covers and a contact sheet go to A8_LIVE_OUT.

   AI_LIVE=1 AI_LIVE_MAX_USD=0.30 pnpm --filter @contentbee/ai exec vitest run --config vitest.live.config.ts videos
   (+ TEST_INFRA=1 A8_SAMPLES=1 A8_LIVE_OUT=<folder> A8_MASKS=<A7 live folder> for the samples) */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { FakeClock, uuidv7 } from "@contentbee/config";
import { mediaRepo, withWorkspace, workspacesRepo } from "@contentbee/db";
import { createTemplate, createTestDatabase, dropDatabase, makeMember, makePost, makeProduct, makeWorkspace, type TestDb } from "@contentbee/db/testing";
import { contactSheet, MemoryObjectStore, photoForCutout } from "@contentbee/media";
import { formatMoney } from "@contentbee/shared/rules/format";
import { photoWordIn } from "@contentbee/shared/rules/facts";
import { storageKeys } from "@contentbee/shared/rules/media";
import { MUSIC_MOODS, SCENE_SEC } from "@contentbee/shared/rules/video";
import { frameJpeg } from "@contentbee/video";
import { headlineRule, moodsFor } from "@contentbee/shared/rules/video";
import { writeStoryboard, type StoryInput } from "../agents/storyboard";
import { createVideoEngine, makePostVideo, planVideo } from "../videos";
import { Meter } from "../meter";
import { PhotoroomCutout, type CutoutProvider, type CutoutResult } from "../providers/cutout";
import { LibraryScenes } from "../providers/scenes";
import { dollars, LIVE, liveProvider, meter, spentSoFar } from "./live-env";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const PHOTOS = join(ROOT, "test-assets/product-photos");
const OUT = process.env.A8_LIVE_OUT ?? join(process.cwd(), ".a8-live");
const MASKS = process.env.A8_MASKS ?? "";
const MAX_CALLS = Number(process.env.A8_LIVE_MAX_CALLS ?? "10");
const SAMPLES = LIVE && process.env.TEST_INFRA === "1" && process.env.A8_SAMPLES === "1";

// (A8 re-test 2) descriptions as the product reader writes them from a photo: facts mixed with what the photo shows
// (the backdrop, the surface, a label); the video's words must sell the facts and never repeat the photo's
const PRODUCTS = [
  { file: "05-glass-perfume", name: "Rose Eau de Parfum", price: 54, category: "beauty", description: "A rose eau de parfum in a round clear glass bottle with a faceted crystal cap, standing on a white surface against a soft backdrop. Notes of rose and warm amber; lasts from day to evening." },
  { file: "10-watch-reflection", name: "Steel Watch", price: 199, category: "electronics", description: "A stainless steel wristwatch with a clean white dial and a link bracelet, photographed against a blurred outdoor background. Water resistant to 50 m, sapphire glass." },
  { file: "09-candle-brass", name: "Brass Candle", price: 32, category: "other", description: "A hand-poured soy wax candle in a brass holder with a small beige label, on a wooden tabletop. Sandalwood and vanilla scent, about 40 hours of burn time." },
] as const;
const TEMPLATES = ["Showcase", "Lookbook"] as const;
const REGION = { currency: "USD", locale: "en-US" };

describe.skipIf(!LIVE)("@live A8: storyboards on the real provider", () => {
  const ref = { workspaceId: "live", memberId: null };
  let provider: ReturnType<typeof liveProvider>["provider"];
  it("is configured from env (keys never printed)", () => {
    const live = liveProvider();
    provider = live.provider;
    console.log(`@live ${live.label}`);
  });

  for (const p of PRODUCTS)
    for (const template of TEMPLATES)
      it(`${p.name} · ${template}: the AI's words pass the code checks; the price is code's, on the last scene only`, async () => {
        const input: StoryInput = { template, title: `Meet our ${p.name}`, items: [{ productId: p.file, name: p.name, price: formatMoney(p.price, REGION), priceValue: p.price, description: p.description, tags: [] }], lengthSec: 15, language: "en", region: REGION, banned: [], sizes: "", moods: moodsFor("beauty", "Friendly") };
        const b = await writeStoryboard({ provider, meter: meter as never }, ref, input);
        expect(b.info.by).toBe("ai");
        expect(MUSIC_MOODS).toContain(b.info.mood);
        expect(b.scenes.at(-1)!.to).toBe(15);
        expect(b.scenes.filter((s) => s.price).map((s) => s.n)).toEqual([b.scenes.length]);
        for (const s of b.scenes) {
          expect(s.to - s.from).toBeGreaterThanOrEqual(SCENE_SEC.min);
          expect(`${s.text} ${s.sub ?? ""}`).not.toMatch(/[$€£%]|\d+[.,]\d\d|\bfree\b|\d+\s*off\b|discount|\bsale\b/i);
          // (A8 re-test 2) one short line that sells, never the photo (its backdrop, surface, light, label)
          expect(s.text.length).toBeLessThanOrEqual(headlineRule("en").max);
          expect(photoWordIn(`${s.text} ${s.sub ?? ""}`, p.name), `${s.text} / ${s.sub ?? ""}`).toBeNull();
          // no brain here says the business has a shop to visit, a link, a website or orders by message; no purpose or
          // occasion the facts don't hold (A8 browser-test fix: the code checks catch them, these confirm it)
          expect(`${s.text} ${s.sub ?? ""}`).not.toMatch(/visit (us|our)|in[- ]store|try (it|them|one) on|pick (it|them) up/i);
          expect(`${s.text} ${s.sub ?? ""}`).not.toMatch(/link in (the )?bio|tap the link|our website|\bDM\b|message us|made for|made to be|holiday|perfect gift/i);
        }
        // the words differ from scene to scene (the name at most twice; close-ups may have none)
        const said = b.scenes.map((s) => s.text.toLowerCase()).filter(Boolean);
        expect(new Set(said).size, `${said.join(" | ")} || raw: ${b.scenes.map((s) => s.text).join(" | ")} || fixes: ${b.fixes.join(" ; ")}`).toBeGreaterThanOrEqual(said.length - 1);
        expect(b.scenes.some((s) => s.motion === "still")).toBe(false);
        console.log(`@live A8 ${p.name} · ${template} (${b.info.mood}${b.fixes.length ? `; fixes: ${b.fixes.join(" | ")}` : ""}): ${b.scenes.map((s) => `[${s.from}-${s.to}s ${s.motion}] ${s.text}${s.sub ? ` / ${s.sub}` : ""}`).join("  ")}`);
      });

  afterAll(() => console.log(`@live A8 storyboards spent ${dollars(spentSoFar().costMicros)} (${spentSoFar().inputTokens} in / ${spentSoFar().outputTokens} out tokens)`));
});

/** Photoroom's mask for the product being made, kept from the A7 run (or made once here, logged and limited). The
 *  engine sends the photo re-encoded, so the product is named by the test (`current`), not by the photo's bytes. */
class KeptMasks implements CutoutProvider {
  readonly name = "photoroom";
  readonly sandbox = (process.env.CUTOUT_API_KEY ?? "").startsWith("sandbox_");
  calls = 0;
  current = "";
  estimateMicros() {
    return 20_000;
  }
  async cutout(photo: Buffer): Promise<CutoutResult> {
    const name = this.current;
    if (!name) throw new Error("No product named for the cut-out.");
    for (const dir of [MASKS, OUT].filter(Boolean)) {
      const f = join(dir, `${name}.mask.png`);
      if (existsSync(f)) return { png: readFileSync(f), edgeRgb: true, costMicros: 20_000, model: "kept-mask" };
    }
    const log = join(OUT, "calls.log");
    const used = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter((l) => l.trim()).length : 0;
    if (used >= MAX_CALLS) throw new Error(`Photoroom call limit for this test reached (${MAX_CALLS}).`);
    const key = process.env.CUTOUT_API_KEY;
    if (!key) throw new Error(`No kept mask for ${name} and no CUTOUT_API_KEY.`);
    appendFileSync(log, `${new Date().toISOString()} ${name}\n`);
    this.calls++;
    const out = await new PhotoroomCutout({ apiKey: key, priceMicros: 20_000 }).cutout(photo);
    writeFileSync(join(OUT, `${name}.mask.png`), out.png);
    return out;
  }
}

/** (A8.5) The v4 sample set: products of several kinds in several businesses (looks change per product and rotate
 *  per workspace), the prototype's perfumes B and C (A shows a real brand, so it is left out), a brand card and a
 *  no-product post. */
type Sample = { file: string; photo?: string; name: string; price: number; description: string; template: "Showcase" | "Lookbook"; shop: string; out?: string };
const SHOPS: Record<string, { category: string; tone: string; color: string; prices: number[] }> = {
  beauty: { category: "beauty", tone: "Elegant", color: "#8a5a44", prices: [18, 24, 32, 45] },
  home: { category: "other", tone: "Friendly", color: "#5b7553", prices: [12, 20, 28, 40] },
  fashion: { category: "fashion", tone: "Playful", color: "#c2477a", prices: [25, 40, 60, 90] },
  tech: { category: "electronics", tone: "Professional", color: "#2f5d8a", prices: [49, 99, 149, 250] },
  food: { category: "food", tone: "Friendly", color: "#b5651d", prices: [4, 6, 9, 14] },
  // (A8.5 fix 1) the owner's luxury perfume brief: a premium house (high prices, an elegant tone)
  luxury: { category: "beauty", tone: "Luxurious, calm and refined", color: "#b08d57", prices: [95, 140, 180, 260] },
};
const SAMPLE_SET: Sample[] = [
  { file: "01-knit-scarf", name: "Chunky Knit Scarf", price: 40, template: "Showcase", shop: "fashion", description: "A chunky hand-knit wool scarf in warm oatmeal, soft and long enough to wrap twice." },
  { file: "perfume-B", photo: "perfume-B", out: "premium-perfume", name: "Ambre Nocturne", price: 240, template: "Showcase", shop: "luxury", description: "An extrait de parfum of amber, labdanum and smoked vanilla in a hand-cut crystal bottle. Lasts into the night." },
  { file: "05-glass-perfume", name: "Rose Eau de Parfum", price: 54, template: "Showcase", shop: "beauty", description: "A rose eau de parfum in a round clear glass bottle with a faceted crystal cap. Notes of rose and warm amber; lasts from day to evening." },
  { file: "08-gold-pendant", name: "Gold Sphere Pendant", price: 120, template: "Showcase", shop: "beauty", description: "A gold-plated pendant with a textured sphere on a fine chain, 45 cm. Hypoallergenic clasp." },
  { file: "09-candle-brass", name: "Brass Candle", price: 32, template: "Lookbook", shop: "home", description: "A hand-poured soy wax candle in a brass holder. Sandalwood and vanilla scent, about 40 hours of burn time." },
  { file: "06-ceramic-mug", name: "Black Ceramic Mug", price: 16, template: "Showcase", shop: "home", description: "A glossy black ceramic mug, 350 ml, dishwasher safe." },
  { file: "11-potted-plant", name: "Aglaonema Plant", price: 28, template: "Showcase", shop: "home", description: "An aglaonema house plant with green and pink leaves in a white ceramic pot. Easy care, low light." },
  { file: "03-leather-handbag", name: "Leather Crossbody Bag", price: 89, template: "Showcase", shop: "fashion", description: "A tan pebbled leather crossbody bag with gold-tone hardware and an adjustable strap." },
  { file: "04-sunglasses", name: "Square Sunglasses", price: 35, template: "Lookbook", shop: "fashion", description: "Square sunglasses with dark grey UV400 lenses and slim metal arms." },
  { file: "07-sneakers-wood", name: "Canvas Sneakers", price: 55, template: "Showcase", shop: "fashion", description: "Light blue canvas high-top sneakers with white laces and rubber soles." },
  { file: "10-watch-reflection", name: "Steel Watch", price: 199, template: "Showcase", shop: "tech", description: "A stainless steel wristwatch with a dark dial and a leather strap. Water resistant to 50 m, sapphire glass." },
  { file: "12-cake-slice", name: "Carrot Cake Slice", price: 6, template: "Showcase", shop: "food", description: "A slice of carrot cake with cream cheese frosting, walnuts and blueberries. Baked fresh every morning." },
  { file: "perfume-B", photo: "perfume-B", name: "Soft Amber Parfum", price: 45, template: "Showcase", shop: "beauty", description: "A soft amber eau de parfum in a round glass bottle with a crystal cap." },
  { file: "perfume-C", photo: "perfume-C", name: "Copper Cologne", price: 38, template: "Showcase", shop: "beauty", description: "A fresh citrus cologne in a flat clear glass bottle with a copper cap." },
];
const PROTOTYPE_PHOTOS = process.env.A8_PROTOTYPE_PHOTOS ?? "";

describe.skipIf(!SAMPLES)("@live A8.5: the v5 sample set (products of many kinds, looks per product; Remotion, music)", () => {
  let db: TestDb;
  let template = "";
  const sheet: { image: Buffer; caption: string }[] = [];
  const rows: string[] = [];
  const notes: string[] = [];
  afterAll(async () => {
    if (sheet.length) writeFileSync(join(OUT, "contact-sheet.jpg"), await contactSheet(sheet, { cell: 270, columns: 8, caption: 40 }));
    if (rows.length) writeFileSync(join(OUT, "samples.txt"), rows.join("\n") + "\n");
    if (notes.length) writeFileSync(join(OUT, "notes.txt"), notes.join("\n") + "\n");
    await db?.drop();
    if (template) await dropDatabase(template);
  });

  it("renders every sample from the real photos, each in its own look, with the frame check passing", async () => {
    mkdirSync(OUT, { recursive: true });
    template = await createTemplate();
    db = await createTestDatabase(template);
    const store = new MemoryObjectStore();
    const cutout = new KeptMasks();
    const library = new LibraryScenes({ ...(process.env.SCENE_LIBRARY_DIR ? { dir: process.env.SCENE_LIBRARY_DIR } : {}) });
    const images = { cutout, scenes: library, library, store };
    const videos = createVideoEngine({ renderer: "remotion", concurrency: 1, musicDir: join(ROOT, "test-assets/music"), renderPriceUsd: 0, cpuPriceUsdPerHour: 0.05 }, store)!;
    const clock = new FakeClock("2026-12-17T10:00:00Z");
    const dbMeter = new Meter({ db: db.db, clock, caps: { monthlyUsd: 15, dailyUsd: 3, globalMonthlyUsd: 30 } });
    const { provider } = liveProvider();
    const rt = { meter: dbMeter, images, videos, db: db.db, clock, llm: { provider, meter: meter as never } };

    const keep = async (wsId: string, base: string, out: Awaited<ReturnType<typeof makePostVideo>>, wall: number, board: Awaited<ReturnType<typeof planVideo>>, title: string) => {
      const row = await withWorkspace(db.db, wsId, (s) => mediaRepo.get(s, out.mediaId));
      const mp4 = (await store.get(row!.storageKey))!;
      const file = join(OUT, `${base}.mp4`);
      writeFileSync(file, mp4);
      const cover = await withWorkspace(db.db, wsId, (s) => mediaRepo.get(s, out.coverMediaId));
      writeFileSync(join(OUT, `${base}.cover.jpg`), (await store.get(cover!.storageKey))!);
      const lk = out.look;
      const prof = lk?.profile ? Object.entries(lk.profile).filter(([k]) => k !== "quality" && k !== "colours").map(([k, f]) => `${k}=${typeof f.value === "object" ? JSON.stringify(f.value) : String(typeof f.value === "number" ? Math.round(f.value * 100) / 100 : f.value)} (${f.source}${f.confidence ? ` ${f.confidence}` : ""})`).join(", ") : "-";
      const q = lk?.profile?.quality?.value as { productPx?: number; sharpness?: number; exposure?: string; clutter?: number; issues?: string[] } | "unknown" | undefined;
      const line = `${base}: ${out.width}x${out.height} ${out.seconds.toFixed(2)} s, ${(out.bytes / 1e6).toFixed(2)} MB, renderer ${out.renderer}${out.fallback ? ` (${out.fallback})` : ""}, render ${(out.renderMs / 1000).toFixed(1)} s, whole ${(wall / 1000).toFixed(1)} s, check ${out.check.status} (mean ${out.check.mean}, p99 ${out.check.p99}, ${out.check.frames} frames), music ${out.track ?? "none"} (${board.info.mood}), kind ${out.kind}`;
      console.log(`@live A8.5 sample ${line}`);
      rows.push(
        line,
        `  look: ${lk ? `${lk.name} (${lk.id}), AI suggested ${board.info.style ?? "-"}` : "-"}`,
        `  why: ${lk?.why.join("; ") ?? "-"}`,
        `  params: ${lk?.params ? JSON.stringify(lk.params) : "-"}; blocks ${lk?.blocks?.join(", ") ?? "-"}; gain ${lk?.gain?.join("/") ?? "-"}; min contrast ${lk?.minContrast ?? "-"}; palette ${lk?.palette ? `${lk.palette.wall.join("→")} accent ${lk.palette.accent}` : "-"}`,
        `  visual profile: ${prof}`,
        `  photo quality: ${q && q !== "unknown" ? `${q.productPx} px, sharpness ${q.sharpness}, exposure ${q.exposure}, clutter ${q.clutter}, issues ${q.issues?.join(", ") || "none"}` : "-"}`,
        `  business: ${lk?.business ? JSON.stringify(lk.business) : "-"}`,
        `  label: ${out.label}`,
        `  scenes: ${board.scenes.map((s) => `[${s.motion}] ${s.text}${s.sub ? ` / ${s.sub}` : ""}`).join(" | ")}`,
        ...(board.fixes.length ? [`  fixes: ${board.fixes.join(" | ")}`] : []),
      );
      const end = Math.max(0.1, out.seconds - 0.2);
      for (const [at, what] of [[0.6, "hook"], [out.seconds * 0.35, "35 %"], [out.seconds * 0.65, "65 %"], [end, "close"]] as const) {
        sheet.push({ image: await frameJpeg(file, at, 270, 480), caption: `${title} · ${what}` });
      }
      // (A8.5 fix 1) one contact sheet per video (6 frames) and one notes line: look, presentation, why
      const six: { image: Buffer; caption: string }[] = [];
      for (const f of [0.04, 0.2, 0.38, 0.55, 0.75, 0.96]) six.push({ image: await frameJpeg(file, Math.min(end, out.seconds * f), 360, 640), caption: `${(out.seconds * f).toFixed(1)} s` });
      writeFileSync(join(OUT, `${base}.sheet.jpg`), await contactSheet(six, { cell: 360, columns: 6, caption: 30 }));
      notes.push(`${base}: look ${lk?.name ?? "-"} (${lk?.id ?? "-"}); presentation ${lk?.presentation?.type ?? out.kind}${lk?.set ? ` on ${lk.set}` : ""}; designs ${out.designs?.join(", ") ?? "-"}; qa ${lk?.qa ? `${lk.qa.ok ? "ok" : `failed ${lk.qa.failed.join(", ")}`}, ${lk.qa.tries} retries` : "-"}; why: ${lk?.why.join("; ") ?? "-"}`);
    };

    const shops = new Map<string, { id: string; ref: { workspaceId: string; memberId: string } }>();
    for (const [key, sh] of Object.entries(SHOPS)) {
      const ws = await makeWorkspace(db.db, { category: sh.category, color: sh.color, captionLanguages: ["en"], defaultLanguage: "en" });
      const owner = await makeMember(db.db, ws.id, "owner");
      await withWorkspace(db.db, ws.id, (s) => workspacesRepo.upsertBrandKit(s, { tone: sh.tone } as never));
      // the shop's other products set its price range (the price tier)
      for (const [i, pr] of sh.prices.entries()) await makeProduct(db.db, ws.id, { name: `Other ${i + 1}`, price: pr, priceKnown: true, description: "", category: sh.category });
      shops.set(key, { id: ws.id, ref: { workspaceId: ws.id, memberId: owner.id } });
    }
    const only = (process.env.A8_ONLY ?? "").split(",").filter(Boolean);
    for (const p of SAMPLE_SET.filter((x) => !only.length || only.includes(x.file))) {
      const shop = shops.get(p.shop)!;
      const photoFile = p.photo ? join(PROTOTYPE_PHOTOS, `${p.photo}.jpg`) : join(PHOTOS, `${p.file}.jpg`);
      if (!existsSync(photoFile)) { rows.push(`${p.file}: skipped (no photo at ${photoFile})`); continue; }
      const product = await makeProduct(db.db, shop.id, { name: p.name, price: p.price, priceKnown: true, description: p.description, category: SHOPS[p.shop].category });
      const { jpeg, width, height } = await photoForCutout(readFileSync(photoFile));
      cutout.current = p.file;
      const id = uuidv7();
      const key = storageKeys.media(shop.id, id, "jpg");
      await store.put(key, jpeg, "image/jpeg");
      await withWorkspace(db.db, shop.id, async (s) => {
        await mediaRepo.create(s, { id, kind: "image", source: "upload", storageKey: key, name: `${p.file}.jpg`, mime: "image/jpeg", bytes: jpeg.length, width, height, status: "ready", createdBy: shop.ref.memberId });
        await mediaRepo.setProductPhotos(s, product.id, [id]);
      });
      const post = await makePost(db.db, shop.id, "draft", { format: "reel", platforms: ["facebook", "instagram"], productId: product.id, title: `${p.name}`, scheduledAt: new Date("2026-12-20T15:00:00Z") });
      const board = await planVideo(rt, shop.ref, post.id, p.template);
      const t0 = Date.now();
      const out = await makePostVideo(rt, shop.ref, post.id);
      await keep(shop.id, `${p.out ?? p.file}.${p.template.toLowerCase()}`, out, Date.now() - t0, board, `${p.name} · ${out.look?.name ?? ""}`);
      // a cut-out the A7 checks refuse (a busy photo) is framed instead: still a product video in its look
      expect(out).toMatchObject({ width: 1080, height: 1920 });
      expect(["scene", "framed"]).toContain(out.kind);
      expect(out.check.status).toBe("pass");
      expect(out.checks.every((c) => c.ok)).toBe(true);
    }

    const shop = shops.get("home")!;
    const plain = await makeProduct(db.db, shop.id, { name: "Gift Card", price: 25, priceKnown: true, description: "A gift card for the shop.", category: "other" });
    const cardPost = await makePost(db.db, shop.id, "draft", { format: "reel", platforms: ["facebook", "instagram"], productId: plain.id, title: "Gift Card", scheduledAt: new Date("2026-12-20T15:00:00Z") });
    const cardBoard = await planVideo(rt, shop.ref, cardPost.id, "Showcase");
    let t0 = Date.now();
    const card = await makePostVideo(rt, shop.ref, cardPost.id);
    await keep(shop.id, "brand-card.showcase", card, Date.now() - t0, cardBoard, `Brand card · ${card.look?.name ?? ""}`);
    expect(card.kind).toBe("card");

    const wordsPost = await makePost(db.db, shop.id, "draft", { format: "reel", platforms: ["facebook", "instagram"], productId: null, title: "Our week in the studio", scheduledAt: new Date("2026-12-20T15:00:00Z") });
    const { postsRepo } = await import("@contentbee/db");
    await withWorkspace(db.db, shop.id, (s) => postsRepo.setVersions(s, wordsPost.id, ["facebook", "instagram"].map((platform) => ({ platform, captions: { en: "We packed every order by hand this week. New colours are on the way. Thank you for being here!" }, hashtags: [], ratio: "9:16" }))));
    const wordsBoard = await planVideo(rt, shop.ref, wordsPost.id, "Showcase");
    t0 = Date.now();
    const words = await makePostVideo(rt, shop.ref, wordsPost.id);
    await keep(shop.id, "no-product.showcase", words, Date.now() - t0, wordsBoard, `No product · ${words.look?.name ?? ""}`);
    expect(words).toMatchObject({ kind: "card", words: true });
    console.log(`@live A8.5 samples: Photoroom calls ${cutout.calls}, AI ${dollars(spentSoFar().costMicros)}`);
  }, 7_200_000);
});
