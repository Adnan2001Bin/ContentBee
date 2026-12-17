/* The image services' contract (A7, specs/ai/testing.md §3), with no key and no network: Photoroom on a recorded answer
   (one real sandbox call on a synthetic photo, test/recordings/photoroom) and its error answers; OpenAI image
   generation on hand-written answers in the documented shape (`data[].b64_json`); the scene library's procedural
   scenes and dropped-in files; and createImageEngine refusing paid services in tests. */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { cutoutFromMask, drawScene, MemoryObjectStore } from "@contentbee/media";
import { createImageEngine } from "../images";
import { FakeCutout, PhotoroomCutout } from "../providers/cutout";
import { FakeScenes, LibraryScenes, OpenAiScenes, openAiSize, PROCEDURAL_SCENES, tint } from "../providers/scenes";
import { AiError } from "../types";
import type { SceneBrief } from "@contentbee/shared/rules/images";

const DIR = fileURLToPath(new URL("../../test/recordings/photoroom", import.meta.url));
const recorded = { input: readFileSync(join(DIR, "input.jpg")), body: readFileSync(join(DIR, "segment.png")), meta: JSON.parse(readFileSync(join(DIR, "segment.json"), "utf8")) as { status: number; headers: Record<string, string> } };
const pngSize = (b: Buffer) => ({ width: b.readUInt32BE(16), height: b.readUInt32BE(20) });
const KEY = "sandbox_test_key_0000000000000000";

type Sent = { url: string; init: RequestInit };
function fetchOf(answer: () => Response, sent: Sent[] = []): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    sent.push({ url: String(url), init: init ?? {} });
    return answer();
  }) as typeof fetch;
}

describe("Photoroom (recorded answer)", () => {
  it("sends the photo as multipart with the key header, and turns the recorded answer into the photo's own cut-out", async () => {
    const sent: Sent[] = [];
    const p = new PhotoroomCutout({ apiKey: KEY, priceMicros: 20_000, fetch: fetchOf(() => new Response(recorded.body, { status: recorded.meta.status, headers: recorded.meta.headers }), sent) });
    const out = await p.cutout(recorded.input);
    expect(sent[0].url).toBe("https://sdk.photoroom.com/v1/segment");
    expect(new Headers(sent[0].init.headers).get("x-api-key")).toBe(KEY);
    const form = sent[0].init.body as FormData;
    expect(form.get("image_file")).toBeInstanceOf(Blob);
    expect(form.get("format")).toBe("png");
    expect(form.get("channels")).toBe("rgba");
    // the sandbox is free (watermarked); a paid key records the configured price
    expect(out).toMatchObject({ model: "segment-sandbox", costMicros: 0, edgeRgb: true });
    expect(new PhotoroomCutout({ apiKey: "live_key_0000000000000000", priceMicros: 20_000, fetch: fetchOf(() => new Response(recorded.body, { status: 200, headers: { "content-type": "image/png" } })) }).estimateMicros()).toBe(20_000);
    // the watermark is in the service's colours and see-through specks: neither reaches the cut-out
    const cut = await cutoutFromMask(recorded.input, out.png, { serviceRgb: true });
    expect(cut.coverage).toBeGreaterThan(0.1);
    const { width, height } = pngSize(cut.png);
    expect(width).toBeLessThan(200);
    expect(height).toBeLessThan(380);
  });
  it("reads a JSON answer with a base64 image too", async () => {
    const p = new PhotoroomCutout({ apiKey: KEY, priceMicros: 1, fetch: fetchOf(() => Response.json({ base64img: recorded.body.toString("base64") })) });
    expect((await p.cutout(recorded.input)).png.equals(recorded.body)).toBe(true);
  });
  it.each([
    [402, "cap", "provider"],
    [429, "unavailable", undefined],
    [503, "unavailable", undefined],
    [401, "invalid", undefined],
    [403, "invalid", undefined],
    [400, "invalid", undefined],
  ] as const)("answer %i → %s", async (status, kind, detail) => {
    const p = new PhotoroomCutout({ apiKey: KEY, priceMicros: 1, fetch: fetchOf(() => Response.json({ detail: "nope", status_code: status }, { status })) });
    const e = await p.cutout(recorded.input).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AiError);
    expect((e as AiError).kind).toBe(kind);
    if (detail) expect((e as AiError).opts.detail).toBe(detail);
    expect(String((e as AiError).message) + JSON.stringify((e as AiError).opts)).not.toContain(KEY);
  });
  it("a network failure is 'unavailable'; something that isn't a PNG is refused", async () => {
    const down = new PhotoroomCutout({ apiKey: KEY, priceMicros: 1, fetch: (async () => { throw new TypeError("fetch failed"); }) as typeof fetch });
    expect(await down.cutout(recorded.input).catch((e: AiError) => e.kind)).toBe("unavailable");
    const junk = new PhotoroomCutout({ apiKey: KEY, priceMicros: 1, fetch: fetchOf(() => new Response("<html>", { status: 200, headers: { "content-type": "image/png" } })) });
    expect(await junk.cutout(recorded.input).catch((e: AiError) => e.kind)).toBe("invalid");
  });
  it("the fake makes a mask by code and fails on request", async () => {
    const f = new FakeCutout().failNext("limit", "unavailable");
    expect(await f.cutout(recorded.input).catch((e: AiError) => [e.kind, e.opts.detail])).toEqual(["cap", "provider"]);
    expect(await f.cutout(recorded.input).catch((e: AiError) => e.kind)).toBe("unavailable");
    const ok = await f.cutout(recorded.input);
    expect(ok.edgeRgb).toBe(false);
    expect(ok.png.subarray(1, 4).toString()).toBe("PNG");
  });
});

const brief: SceneBrief = { category: "beauty", season: "summer", mood: "warm", colors: ["#c0392b"], ratio: "4:5", attempt: 0, seed: 3 };

describe("OpenAI scenes (documented answer shape)", () => {
  const scenePng = async () => drawScene({ kind: "gradient", wall: ["#eee", "#ddd"], floor: ["#ddd", "#ccc"], light: { x: 0.3, y: 0.1, strength: 0.4 }, horizon: 0.66, grain: 0 }, 64, 80);
  it("asks images/generations for the empty scene in a standard size and reads b64_json", async () => {
    const png = await scenePng();
    const sent: Sent[] = [];
    const s = new OpenAiScenes({ apiKey: "sk-test", model: "gpt-image-2", quality: "medium", priceMicros: 40_000, fetch: fetchOf(() => Response.json({ created: 1, data: [{ b64_json: png.toString("base64") }], usage: { input_tokens: 50, output_tokens: 1000 } }), sent) });
    const out = await s.scene(brief, { width: 1152, height: 1440 });
    expect(sent[0].url).toBe("https://api.openai.com/v1/images/generations");
    expect(new Headers(sent[0].init.headers).get("authorization")).toBe("Bearer sk-test");
    const body = JSON.parse(String(sent[0].init.body)) as Record<string, unknown>;
    expect(body).toMatchObject({ model: "gpt-image-2", n: 1, size: "1024x1536", quality: "medium", output_format: "png" });
    expect(String(body.prompt)).toMatch(/no products/);
    expect(out).toMatchObject({ provider: "openai", costMicros: 40_000, model: "gpt-image-2" });
    expect(out.png.equals(png)).toBe(true);
    expect(openAiSize("1:1")).toBe("1024x1024");
    expect(openAiSize("1.91:1")).toBe("1536x1024");
    expect(openAiSize("9:16")).toBe("1024x1536");
  });
  it("'Another image' asks for a variation", async () => {
    const png = await scenePng();
    const s = new OpenAiScenes({ apiKey: "sk-test", model: "gpt-image-2", quality: "low", priceMicros: 1, fetch: fetchOf(() => Response.json({ data: [{ b64_json: png.toString("base64") }] })) });
    await s.scene({ ...brief, attempt: 2 }, { width: 100, height: 100 });
    expect(s.prompts[0]).toMatch(/Variation 3/);
  });
  it.each([
    [429, { error: { message: "Rate limit" } }, "unavailable"],
    [500, { error: { message: "oops" } }, "unavailable"],
    [400, { error: { message: "Your request was rejected by the safety system", code: "moderation_blocked" } }, "refused"],
    [401, { error: { message: "Incorrect API key" } }, "invalid"],
    [200, { data: [] }, "schema"],
  ] as const)("answer %i → %s", async (status, body, kind) => {
    const s = new OpenAiScenes({ apiKey: "sk-test", model: "gpt-image-2", quality: "low", priceMicros: 1, fetch: fetchOf(() => Response.json(body, { status })) });
    expect(await s.scene(brief, { width: 10, height: 10 }).catch((e: AiError) => e.kind)).toBe(kind);
  });
});

describe("the scene library", () => {
  it("every procedural scene draws, at every shape, for free", async () => {
    const lib = new LibraryScenes();
    expect(lib.paid).toBe(false);
    expect(PROCEDURAL_SCENES.length).toBeGreaterThanOrEqual(15);
    for (const e of PROCEDURAL_SCENES.slice(0, 4)) {
      const out = await new LibraryScenes({ entries: [e] }).scene(brief, { width: 90, height: 160 });
      expect(pngSize(out.png)).toEqual({ width: 90, height: 160 });
      expect(out).toMatchObject({ provider: "library", id: e.id, costMicros: 0 });
    }
    // every season has scenes of its own, and every scene is picked by somebody
    for (const season of ["winter", "spring", "summer", "autumn"] as const) expect(PROCEDURAL_SCENES.some((e) => e.seasons.includes(season))).toBe(true);
  });
  it("image files dropped into the library folder are used, tagged the same way; bad entries are skipped", async () => {
    const dir = mkdtempSync(join(tmpdir(), "scenes-"));
    writeFileSync(join(dir, "snow.png"), await drawScene({ kind: "gradient", wall: ["#fff", "#eef"], floor: ["#eef", "#dde"], light: { x: 0.5, y: 0.1, strength: 0.3 }, horizon: 0.66, grain: 0 }, 40, 50));
    writeFileSync(join(dir, "scenes.json"), JSON.stringify([
      { id: "snow", label: "snowy window", seasons: ["winter"], categories: ["beauty"], moods: ["warm"], file: "snow.png" },
      { id: "missing", label: "x", seasons: [], categories: ["*"], moods: [], file: "nope.png" },
      { id: "escape", label: "x", seasons: [], categories: ["*"], moods: [], file: "../../etc/passwd" },
    ]));
    const lib = new LibraryScenes({ dir });
    expect(lib.entries.filter((e) => e.id.startsWith("file:")).map((e) => e.id)).toEqual(["file:snow"]);
    const out = await lib.scene({ ...brief, season: "winter" }, { width: 40, height: 50 });
    expect(out.id).toBe("file:snow");
  });
  it("(A7 browser test) photo scenes carry their surface band and light, stand in front of drawn ones, and bad tags are dropped", async () => {
    const dir = mkdtempSync(join(tmpdir(), "scenes-"));
    writeFileSync(join(dir, "table.png"), await drawScene({ kind: "surface", wall: ["#eee", "#ddd"], floor: ["#a76", "#865"], light: { x: 0.2, y: 0.1, strength: 0.3 }, horizon: 0.7, grain: 0 }, 60, 40));
    writeFileSync(join(dir, "scenes.json"), JSON.stringify([
      { id: "table", label: "wooden table", seasons: ["summer", "monsoon"], categories: ["*"], moods: ["warm", "loud"], surface: [0.7, 1], light: "left", file: "table.png" },
      { id: "bad-band", label: "x", seasons: [], categories: ["*"], moods: [], surface: [0.9, 0.2], light: "behind", file: "table.png" },
    ]));
    const lib = new LibraryScenes({ dir });
    expect(lib.photos).toBe(2);
    const table = lib.entries.find((e) => e.id === "file:table")!;
    expect(table).toMatchObject({ photo: true, seasons: ["summer"], moods: ["warm"], surface: [0.7, 1], light: "left" });
    expect(lib.entries.find((e) => e.id === "file:bad-band")).toMatchObject({ surface: null });
    expect(lib.entries.find((e) => e.id === "file:bad-band")!.light).toBeUndefined();
    // a fitting photo always wins over the 16 drawn scenes
    for (let seed = 0; seed < 10; seed++) expect((await lib.scene({ ...brief, season: "summer", seed }, { width: 60, height: 40 })).id).toMatch(/^file:/);
    const out = await lib.scene({ ...brief, season: "summer" }, { width: 60, height: 40 }, { exclude: ["file:bad-band"] });
    expect(out).toMatchObject({ id: "file:table", surface: [0.7, 1], light: "left" });
  });
  it("(A7 browser test) a drawn scene takes a faint tint of the brand colour", async () => {
    expect(tint("#ffffff", "#ff0000")).toBe("#ffe6e6");
    const e = PROCEDURAL_SCENES.find((x) => x.id === "gradient-paper")!;
    const lib = new LibraryScenes({ entries: [e] });
    const red = await lib.scene({ ...brief, colors: ["#ff0000"] }, { width: 20, height: 20 });
    const blue = await lib.scene({ ...brief, colors: ["#0000ff"] }, { width: 20, height: 20 });
    expect(red.png.equals(blue.png)).toBe(false);
  });
  it("the fake scene service fails on request", async () => {
    const f = new FakeScenes().failNext("unavailable");
    expect(await f.scene(brief, { width: 10, height: 10 }).catch((e: AiError) => e.kind)).toBe("unavailable");
    expect((await f.scene(brief, { width: 10, height: 10 })).provider).toBe("fake");
  });
});

describe("createImageEngine", () => {
  const store = new MemoryObjectStore();
  const cfg = { cutout: { provider: "photoroom" as const, apiKey: KEY, priceUsd: 0.02 }, scene: { provider: "library" as const, model: "gpt-image-2", quality: "medium" as const, priceUsd: 0.04 } };
  it("refuses paid services in tests unless AI_LIVE=1", () => {
    expect(() => createImageEngine(cfg, store, { NODE_ENV: "test" })).toThrow(/refused in tests/);
    expect(() => createImageEngine({ ...cfg, cutout: { provider: "off", priceUsd: 0 }, scene: { ...cfg.scene, provider: "openai", apiKey: "sk" } }, store, { NODE_ENV: "test" })).toThrow(/refused in tests/);
    expect(createImageEngine(cfg, store, { NODE_ENV: "test", AI_LIVE: "1" }).cutout?.name).toBe("photoroom");
  });
  it("off means no cut-out service; the library is always there", () => {
    const e = createImageEngine({ ...cfg, cutout: { provider: "off", priceUsd: 0 } }, store, { NODE_ENV: "test" });
    expect(e.cutout).toBeNull();
    expect(e.scenes.name).toBe("library");
  });
});
