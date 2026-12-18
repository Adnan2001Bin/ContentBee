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
import { capRatio, fitHeadline, frameJpeg } from "@contentbee/video";
import { headlineRule, moodsFor, safeArea, videoZones } from "@contentbee/shared/rules/video";
import { writeStoryboard, type StoryInput } from "../agents/storyboard";
import { createVideoEngine, makePostVideo, planVideo } from "../videos";
import { styleFor } from "../images";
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
  { file: "05-glass-perfume", name: "Rose Eau de Parfum", price: 54, category: "beauty", description: "A rose eau de parfum in a faceted clear glass bottle with a gold cap, standing on a light surface against a soft backdrop. Notes of rose and warm amber; lasts from day to evening." },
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
        expect(new Set(said).size).toBeGreaterThanOrEqual(said.length - 1);
        expect(b.scenes.some((s) => s.motion === "still")).toBe(false);
        console.log(`@live A8 ${p.name} · ${template} (${b.info.mood}${b.fixes.length ? `; fixes: ${b.fixes.join(" | ")}` : ""}): ${b.scenes.map((s) => `[${s.from}-${s.to}s ${s.motion}] ${s.text}${s.sub ? ` / ${s.sub}` : ""}`).join("  ")}`);
      });

  afterAll(() => console.log(`@live A8 storyboards spent ${dollars(spentSoFar().costMicros)} (${spentSoFar().inputTokens} in / ${spentSoFar().outputTokens} out tokens)`));
});

/** Lookbook's words sit as a side tag (narrower); the sample's title says which template it is. */
const t0Words = (title: string) => /Lookbook/.test(title);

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

describe.skipIf(!SAMPLES)("@live A8: the sample set (3 products × 2 templates, a brand card and a no-product post; Remotion, music)", () => {
  let db: TestDb;
  let template = "";
  let wsMarket: string | null = null;
  const sheet: { image: Buffer; caption: string }[] = [];
  const rows: string[] = [];
  afterAll(async () => {
    if (sheet.length) writeFileSync(join(OUT, "contact-sheet.jpg"), await contactSheet(sheet, { cell: 300, columns: 5, caption: 64 }));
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

    /** Saves a made video, its cover and five frames for the sheet: 0.5 s, 25 %, 60 %, the last frame, the cover. */
    const keep = async (wsId: string, base: string, out: Awaited<ReturnType<typeof makePostVideo>>, wall: number, board: Awaited<ReturnType<typeof planVideo>>, title: string) => {
      const row = await withWorkspace(db.db, wsId, (s) => mediaRepo.get(s, out.mediaId));
      const mp4 = (await store.get(row!.storageKey))!;
      const file = join(OUT, `${base}.mp4`);
      writeFileSync(file, mp4);
      const cover = await withWorkspace(db.db, wsId, (s) => mediaRepo.get(s, out.coverMediaId));
      const coverJpg = (await store.get(cover!.storageKey))!;
      writeFileSync(join(OUT, `${base}.cover.jpg`), coverJpg);
      const line = `${base}: ${out.width}x${out.height} ${out.seconds.toFixed(2)} s, ${(out.bytes / 1e6).toFixed(2)} MB, renderer ${out.renderer}${out.fallback ? ` (${out.fallback})` : ""}, render ${(out.renderMs / 1000).toFixed(1)} s, whole ${(wall / 1000).toFixed(1)} s, check ${out.check.status} (mean ${out.check.mean}, p99 ${out.check.p99}, ${out.check.frames} frames), music ${out.track ?? "none"} (${board.info.mood}), kind ${out.kind}, scenes ${(out.sceneIds ?? []).join(",") || "-"}`;
      console.log(`@live A8 sample ${line}`);
      // (A8 re-test 2) each headline's cap height as drawn: the size the render measured with the font × its cap ratio
      const zone = videoZones(safeArea(["facebook", "instagram"])).headline;
      const font = styleFor(wsMarket, "en").font;
      const cap = await capRatio(font);
      const caps: string[] = [];
      for (const sc of board.scenes.filter((x) => x.text.trim() && x.productId)) {
        const f = await fitHeadline(sc.text, { width: out.width, height: out.height, zone, font, side: t0Words(title), weak: headlineRule("en").weak });
        caps.push(`${((f.size * cap) / out.height * 100).toFixed(2)} %`);
      }
      rows.push(line, `  label: ${out.label}`, `  scenes: ${board.scenes.map((s) => `[${s.motion}] ${s.text}${s.sub ? ` / ${s.sub}` : ""}`).join(" | ")}`, ...(caps.length ? [`  headline cap height: ${caps.join(", ")}`] : []), ...(board.fixes.length ? [`  fixes: ${board.fixes.join(" | ")}`] : []));
      const end = Math.max(0.1, out.seconds - 0.2);
      for (const [at, what] of [[0.5, "0.5 s"], [out.seconds * 0.25, "25 %"], [out.seconds * 0.6, "60 %"], [end, "last"]] as const) {
        sheet.push({ image: await frameJpeg(file, at, 270, 480), caption: `${title} · ${what}` });
      }
      sheet.push({ image: coverJpg, caption: `${title} · cover` });
    };

    // one workspace: the scenes and tracks rotate over its history (no same scene or track twice in a row); a friendly
    // brand voice (the mood registry then picks among upbeat, calm and playful for a beauty shop)
    const ws = await makeWorkspace(db.db, { category: "beauty", color: "#8a5a44", captionLanguages: ["en"], defaultLanguage: "en" });
    wsMarket = ws.regionMarket ?? null;
    const owner = await makeMember(db.db, ws.id, "owner");
    await withWorkspace(db.db, ws.id, (s) => workspacesRepo.upsertBrandKit(s, { tone: "Friendly" } as never));
    const ref = { workspaceId: ws.id, memberId: owner.id };
    let last: { scenes: string[]; track: string | null } | null = null;
    for (const p of PRODUCTS) {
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
        const board = await planVideo(rt, ref, post.id, t);
        const t0 = Date.now();
        const out = await makePostVideo(rt, ref, post.id);
        await keep(ws.id, `${p.file}.${t.toLowerCase()}`, out, Date.now() - t0, board, `${p.name} · ${t}`);
        expect(out).toMatchObject({ width: 1080, height: 1920, kind: "scene" });
        expect(out.seconds).toBeGreaterThanOrEqual(8);
        expect(out.seconds).toBeLessThanOrEqual(15.2);
        expect(out.check.status).toBe("pass");
        expect(out.checks.every((c) => c.ok)).toBe(true);
        expect(out.track).toBeTruthy();
        if (last) {
          expect(out.sceneIds!.some((x) => last!.scenes.includes(x)), "a scene of the last video again").toBe(false);
          expect(out.trackId).not.toBe(last.track);
        }
        last = { scenes: out.sceneIds ?? [], track: out.trackId ?? null };
      }
    }

    // a product with no photo: brand cards with its name and price
    const plain = await makeProduct(db.db, ws.id, { name: "Gift Card", price: 25, priceKnown: true, description: "A gift card for the shop.", category: "other" });
    const cardPost = await makePost(db.db, ws.id, "draft", { format: "reel", platforms: ["facebook", "instagram"], productId: plain.id, title: "Gift Card", scheduledAt: new Date("2026-12-20T15:00:00Z") });
    const cardBoard = await planVideo(rt, ref, cardPost.id, "Showcase");
    let t0 = Date.now();
    const card = await makePostVideo(rt, ref, cardPost.id);
    await keep(ws.id, "brand-card.showcase", card, Date.now() - t0, cardBoard, "Brand card");
    expect(card.kind).toBe("card");

    // a post with no product: its own words on brand cards, never another product
    const wordsPost = await makePost(db.db, ws.id, "draft", { format: "reel", platforms: ["facebook", "instagram"], productId: null, title: "Our week in the studio", scheduledAt: new Date("2026-12-20T15:00:00Z") });
    const { postsRepo } = await import("@contentbee/db");
    await withWorkspace(db.db, ws.id, (s) => postsRepo.setVersions(s, wordsPost.id, ["facebook", "instagram"].map((platform) => ({ platform, captions: { en: "We packed every order by hand this week. New colours are on the way. Thank you for being here!" }, hashtags: [], ratio: "9:16" }))));
    const wordsBoard = await planVideo(rt, ref, wordsPost.id, "Showcase");
    t0 = Date.now();
    const words = await makePostVideo(rt, ref, wordsPost.id);
    await keep(ws.id, "no-product.showcase", words, Date.now() - t0, wordsBoard, "No product");
    expect(words).toMatchObject({ kind: "card", words: true });
    expect(wordsBoard.scenes.every((x) => !x.productId)).toBe(true);
    console.log(`@live A8 samples: Photoroom calls ${cutout.calls}, AI ${dollars(spentSoFar().costMicros)}`);
  }, 3_600_000);
});
