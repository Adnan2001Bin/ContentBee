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
import { mediaRepo, withWorkspace } from "@contentbee/db";
import { createTemplate, createTestDatabase, dropDatabase, makeMember, makePost, makeProduct, makeWorkspace, type TestDb } from "@contentbee/db/testing";
import { contactSheet, MemoryObjectStore, photoForCutout } from "@contentbee/media";
import { formatMoney } from "@contentbee/shared/rules/format";
import { storageKeys } from "@contentbee/shared/rules/media";
import { MUSIC_MOODS, SCENE_SEC } from "@contentbee/shared/rules/video";
import { frameJpeg } from "@contentbee/video";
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

const PRODUCTS = [
  { file: "05-glass-perfume", name: "Rose Eau de Parfum", price: 54, category: "beauty", description: "A soft rose perfume in a clear glass bottle." },
  { file: "10-watch-reflection", name: "Steel Watch", price: 199, category: "electronics", description: "A steel wristwatch with a clean dial." },
  { file: "09-candle-brass", name: "Brass Candle", price: 32, category: "other", description: "A scented candle in a brass holder." },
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
        const input: StoryInput = { template, title: `Meet our ${p.name}`, items: [{ productId: p.file, name: p.name, price: formatMoney(p.price, REGION), priceValue: p.price, description: p.description, tags: [] }], lengthSec: 15, language: "en", region: REGION, banned: [], sizes: "" };
        const b = await writeStoryboard({ provider, meter: meter as never }, ref, input);
        expect(b.info.by).toBe("ai");
        expect(MUSIC_MOODS).toContain(b.info.mood);
        expect(b.scenes.at(-1)!.to).toBe(15);
        expect(b.scenes.filter((s) => s.price).map((s) => s.n)).toEqual([b.scenes.length]);
        for (const s of b.scenes) {
          expect(s.to - s.from).toBeGreaterThanOrEqual(SCENE_SEC.min);
          expect(`${s.text} ${s.sub ?? ""}`).not.toMatch(/[$€£%]|\d+[.,]\d\d|\bfree\b|\d+\s*off\b|discount|\bsale\b/i);
          expect(s.text.length).toBeLessThanOrEqual(60);
          // no brain here says the business has a shop to visit
          expect(`${s.text} ${s.sub ?? ""}`).not.toMatch(/visit (us|our)|in[- ]store|try (it|them|one) on|pick (it|them) up/i);
        }
        // the words differ from scene to scene (the name at most twice)
        expect(new Set(b.scenes.map((s) => s.text.toLowerCase())).size).toBeGreaterThanOrEqual(b.scenes.length - 1);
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

describe.skipIf(!SAMPLES)("@live A8: the sample set (3 products × 2 templates, Remotion, music)", () => {
  let db: TestDb;
  let template = "";
  const sheet: { image: Buffer; caption: string }[] = [];
  const rows: string[] = [];
  afterAll(async () => {
    if (sheet.length) writeFileSync(join(OUT, "contact-sheet.jpg"), await contactSheet(sheet, { cell: 300, columns: 4, caption: 64 }));
    if (rows.length) writeFileSync(join(OUT, "samples.txt"), rows.join("\n") + "\n");
    await db?.drop();
    if (template) await dropDatabase(template);
  });

  it("renders every sample from the real photos, with the frame check passing", async () => {
    mkdirSync(OUT, { recursive: true });
    template = await createTemplate();
    db = await createTestDatabase(template);
    const store = new MemoryObjectStore();
    const cutout = new KeptMasks();
    const library = new LibraryScenes({ ...(process.env.SCENE_LIBRARY_DIR ? { dir: process.env.SCENE_LIBRARY_DIR } : {}) });
    const images = { cutout, scenes: library, library, store };
    const videos = createVideoEngine({ renderer: "remotion", concurrency: 1, musicDir: join(ROOT, "test-assets/music"), renderPriceUsd: 0, cpuPriceUsdPerHour: 0.05 }, store)!;
    expect(videos.music.length).toBeGreaterThan(0);
    const clock = new FakeClock("2026-12-17T10:00:00Z");
    const dbMeter = new Meter({ db: db.db, clock, caps: { monthlyUsd: 15, dailyUsd: 3, globalMonthlyUsd: 30 } });
    const { provider } = liveProvider();
    const rt = { meter: dbMeter, images, videos, db: db.db, clock, llm: { provider, meter: meter as never } };

    for (const p of PRODUCTS) {
      const ws = await makeWorkspace(db.db, { category: p.category, color: "#8a5a44", captionLanguages: ["en"], defaultLanguage: "en" });
      const owner = await makeMember(db.db, ws.id, "owner");
      const product = await makeProduct(db.db, ws.id, { name: p.name, price: p.price, priceKnown: true, description: p.description, category: p.category });
      const { jpeg, width, height } = await photoForCutout(readFileSync(join(PHOTOS, `${p.file}.jpg`)));
      cutout.current = p.file;
      const id = uuidv7();
      const key = storageKeys.media(ws.id, id, "jpg");
      await store.put(key, jpeg, "image/jpeg");
      await withWorkspace(db.db, ws.id, async (s) => {
        await mediaRepo.create(s, { id, kind: "image", source: "upload", storageKey: key, name: `${p.file}.jpg`, mime: "image/jpeg", bytes: jpeg.length, width, height, status: "ready", createdBy: owner.id });
        await mediaRepo.setProductPhotos(s, product.id, [id]);
      });
      for (const t of TEMPLATES) {
        const post = await makePost(db.db, ws.id, "draft", { format: "reel", platforms: ["facebook", "instagram"], productId: product.id, title: `${p.name} · ${t}`, scheduledAt: new Date("2026-12-20T15:00:00Z") });
        const ref = { workspaceId: ws.id, memberId: owner.id };
        const board = await planVideo(rt, ref, post.id, t);
        const t0 = Date.now();
        const out = await makePostVideo(rt, ref, post.id);
        const wall = Date.now() - t0;
        const row = await withWorkspace(db.db, ws.id, (s) => mediaRepo.get(s, out.mediaId));
        const mp4 = (await store.get(row!.storageKey))!;
        const base = `${p.file}.${t.toLowerCase()}`;
        const file = join(OUT, `${base}.mp4`);
        writeFileSync(file, mp4);
        const cover = await withWorkspace(db.db, ws.id, (s) => mediaRepo.get(s, out.coverMediaId));
        writeFileSync(join(OUT, `${base}.cover.jpg`), (await store.get(cover!.storageKey))!);
        const line = `${base}: ${out.width}x${out.height} ${out.seconds.toFixed(2)} s, ${(out.bytes / 1e6).toFixed(2)} MB, renderer ${out.renderer}${out.fallback ? ` (${out.fallback})` : ""}, render ${(out.renderMs / 1000).toFixed(1)} s, whole ${(wall / 1000).toFixed(1)} s, check ${out.check.status} (mean ${out.check.mean}, p99 ${out.check.p99}, ${out.check.frames} frames), music ${out.track ?? "none"} (${board.info.mood}), kind ${out.kind}`;
        console.log(`@live A8 sample ${line}`);
        rows.push(line, `  label: ${out.label}`, `  scenes: ${board.scenes.map((s) => s.text).join(" | ")}`);
        // the middle of the first, a middle and the last scene (the words are on screen then)
        for (const sc of [board.scenes[0], board.scenes[Math.floor(board.scenes.length / 2)], board.scenes.at(-1)!]) {
          const at = (sc.from + sc.to) / 2;
          sheet.push({ image: await frameJpeg(file, at, 270, 480), caption: `${p.name} · ${t} · ${at.toFixed(1)} s` });
        }
        expect(out).toMatchObject({ width: 1080, height: 1920, kind: "scene" });
        expect(out.seconds).toBeGreaterThanOrEqual(8);
        expect(out.seconds).toBeLessThanOrEqual(15.2);
        expect(out.check.status).toBe("pass");
        expect(out.checks.every((c) => c.ok)).toBe(true);
        expect(out.track).toBeTruthy();
      }
    }
    console.log(`@live A8 samples: Photoroom calls ${cutout.calls}, AI ${dollars(spentSoFar().costMicros)}`);
  }, 3_600_000);
});
