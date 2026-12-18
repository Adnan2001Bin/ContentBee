/* Background scenes (A7, specs/ai/architecture.md §21, DECISIONS 2026-12-17). Agents talk only to `SceneProvider`.
   A scene is only ever the empty background: the real product photo is placed on it by our code.

   - LibraryScenes (testing, and the fallback everywhere): a scene library picked by season (the market pack's
     hemisphere), business category, mood and shape. It starts with procedural scenes our code draws (gradients, soft
     studio sweeps, simple surfaces with light: free, instant, deterministic) and takes image files dropped into a
     folder (SCENE_LIBRARY_DIR) with a `scenes.json` that tags them the same way.
   - OpenAiScenes (production): OpenAI image generation of the empty scene (POST /v1/images/generations, `b64_json`
     back; checked in OpenAI's docs 2026-12-17) with a background-only prompt (rules/images.ts scenePrompt). Built and
     contract-tested on recorded/hand-written answers; the live test waits for the OpenAI key (A10).
   - FakeScenes: a flat colour, with switches for failures (tests). */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { drawScene, type SceneDraw } from "@contentbee/media";
import { pickScene, scenePrompt, ratioValue, type SceneBrief, type SceneEntry } from "@contentbee/shared/rules/images";
import { AiError } from "../types";

export type SceneResult = {
  png: Buffer;
  provider: "library" | "openai" | "fake";
  /** The scene's id (library) or a short id of the generation (AI). */
  id: string;
  /** A few words a person can read ("soft linen sweep"). */
  label: string;
  costMicros: number;
  model: string;
  /** (A7 browser test) A photographed scene: where its surface is (shares of its height) and where its light comes
   *  from, so the composer stands the product on the surface and casts the shadow away from the light. */
  surface?: [number, number] | null;
  light?: "left" | "right" | "top";
};

export interface SceneProvider {
  readonly name: "library" | "openai" | "fake";
  /** Paid providers are metered (the library is free and local). */
  readonly paid: boolean;
  estimateMicros(): number;
  /** One background scene for the brief at this size (a paid scene is made once and cropped to each ratio). */
  scene(brief: SceneBrief, size: { width: number; height: number }, opts?: { exclude?: string[]; signal?: AbortSignal; horizon?: number }): Promise<SceneResult>;
}

/* ---------- the library ---------- */

export type LibraryScene = SceneEntry & ({ draw: Omit<SceneDraw, "horizon"> & { horizon?: number } } | { file: string });

const W = (a: string, b: string): [string, string] => [a, b];

/** The procedural scenes. Seasons [] = every season; categories "*" = any business. Colours are neutral so the
 *  product and the brand stay the stars. */
export const PROCEDURAL_SCENES: LibraryScene[] = [
  { id: "studio-ivory", label: "ivory studio sweep", seasons: [], categories: ["*"], moods: ["calm", "warm"], draw: { kind: "sweep", wall: W("#f6f1ea", "#ece3d6"), floor: W("#e6dccd", "#d3c4ae"), light: { x: 0.25, y: 0.05, strength: 0.8 }, grain: 0.35 } },
  { id: "studio-grey", label: "soft grey studio sweep", seasons: [], categories: ["*", "electronics", "fitness"], moods: ["calm", "fresh"], draw: { kind: "sweep", wall: W("#eef0f2", "#dfe3e7"), floor: W("#d7dce1", "#bfc6cd"), light: { x: 0.3, y: 0.05, strength: 0.75 }, grain: 0.3 } },
  { id: "studio-blush", label: "blush studio sweep", seasons: ["spring", "summer"], categories: ["beauty", "fashion", "*"], moods: ["warm", "calm"], draw: { kind: "sweep", wall: W("#f8ece9", "#f0dcd7"), floor: W("#ebd2cc", "#dcbab2"), light: { x: 0.22, y: 0.08, strength: 0.8 }, grain: 0.3 } },
  { id: "studio-sage", label: "sage studio sweep", seasons: ["spring", "summer"], categories: ["beauty", "food", "*"], moods: ["fresh", "calm"], draw: { kind: "sweep", wall: W("#eef3ec", "#dde8d9"), floor: W("#d4e1cf", "#bccdb5"), light: { x: 0.28, y: 0.06, strength: 0.75 }, grain: 0.3 } },
  { id: "studio-sky", label: "pale sky studio sweep", seasons: ["summer", "spring"], categories: ["*", "fitness", "electronics"], moods: ["fresh"], draw: { kind: "sweep", wall: W("#eaf2f8", "#d6e6f2"), floor: W("#cfdfeb", "#b4c9d9"), light: { x: 0.7, y: 0.05, strength: 0.85 }, grain: 0.25 } },
  { id: "studio-charcoal", label: "charcoal studio with a spotlight", seasons: [], categories: ["electronics", "fashion", "*"], moods: ["bold"], draw: { kind: "spot", wall: W("#3a3d42", "#2a2c30"), floor: W("#34373c", "#1f2124"), light: { x: 0.5, y: 0.25, strength: 0.6 }, grain: 0.4 } },
  { id: "table-oak", label: "light oak table by a wall", seasons: [], categories: ["food", "other", "*"], moods: ["warm", "calm"], draw: { kind: "surface", wall: W("#f3ede4", "#e8dfd2"), floor: W("#d9b98f", "#b98f5f"), light: { x: 0.2, y: 0.1, strength: 0.7 }, grain: 0.5 } },
  { id: "table-walnut-autumn", label: "walnut table in warm low light", seasons: ["autumn", "winter"], categories: ["food", "fashion", "other", "*"], moods: ["warm", "bold"], draw: { kind: "surface", wall: W("#efe0cc", "#dcc4a5"), floor: W("#9a6b45", "#6e4a2f"), light: { x: 0.15, y: 0.2, strength: 0.7 }, grain: 0.5 } },
  { id: "stone-slab", label: "pale stone slab", seasons: [], categories: ["beauty", "electronics", "*"], moods: ["calm", "fresh"], draw: { kind: "surface", wall: W("#f1f1ef", "#e4e3df"), floor: W("#d9d7d1", "#c3c0b8"), light: { x: 0.3, y: 0.08, strength: 0.7 }, grain: 0.6 } },
  { id: "winter-frost", label: "frosty winter light", seasons: ["winter"], categories: ["*", "fashion"], moods: ["fresh", "calm"], draw: { kind: "sweep", wall: W("#eef3f8", "#dbe5ef"), floor: W("#e3ebf3", "#c8d6e4"), light: { x: 0.75, y: 0.05, strength: 0.9 }, grain: 0.35 } },
  { id: "winter-warm-glow", label: "warm winter glow", seasons: ["winter"], categories: ["*", "food", "beauty", "fashion"], moods: ["warm", "bold"], draw: { kind: "spot", wall: W("#f3e3cf", "#e2c8a8"), floor: W("#dcc0a0", "#bf9d77"), light: { x: 0.5, y: 0.3, strength: 0.75 }, grain: 0.45 } },
  { id: "autumn-terracotta", label: "terracotta autumn sweep", seasons: ["autumn"], categories: ["*", "fashion", "food"], moods: ["warm", "bold"], draw: { kind: "sweep", wall: W("#f2e1d5", "#e4c4ae"), floor: W("#d9ac8f", "#c08a69"), light: { x: 0.2, y: 0.12, strength: 0.75 }, grain: 0.4 } },
  { id: "spring-mint", label: "mint spring morning", seasons: ["spring"], categories: ["*", "beauty", "food"], moods: ["fresh", "calm"], draw: { kind: "gradient", wall: W("#f4faf6", "#d7ede0"), floor: W("#d7ede0", "#c2e2cf"), light: { x: 0.3, y: 0.1, strength: 0.8 }, grain: 0.2 } },
  { id: "summer-sand", label: "sunny sand tones", seasons: ["summer"], categories: ["*", "fashion", "fitness", "beauty"], moods: ["warm", "fresh", "bold"], draw: { kind: "surface", wall: W("#fbf3e3", "#f3e2c0"), floor: W("#ecd3a6", "#d9b77f"), light: { x: 0.8, y: 0.05, strength: 0.9 }, grain: 0.45 } },
  { id: "gradient-dusk", label: "soft dusk gradient", seasons: [], categories: ["*"], moods: ["bold", "warm"], draw: { kind: "gradient", wall: W("#f3e6ee", "#d9c6dd"), floor: W("#d9c6dd", "#c3b0cb"), light: { x: 0.25, y: 0.1, strength: 0.6 }, grain: 0.25 } },
  { id: "gradient-paper", label: "plain paper gradient", seasons: [], categories: ["*"], moods: ["calm"], draw: { kind: "gradient", wall: W("#fafaf8", "#eeeeea"), floor: W("#eeeeea", "#e2e2dc"), light: { x: 0.3, y: 0.1, strength: 0.6 }, grain: 0.2 } },
];

type FileEntry = SceneEntry & { file: string };

const SEASONS = new Set(["winter", "spring", "summer", "autumn"]);
const MOODS = new Set(["calm", "warm", "fresh", "bold"]);
const band = (v: unknown): [number, number] | null => (Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === "number" && n >= 0 && n <= 1) && v[0] < v[1] ? [v[0], v[1]] : null);

/** Reads `<dir>/scenes.json` (an array of { id, label, seasons, categories, moods, ratios?, surface?, light?, file }).
 *  Bad entries and missing files are skipped: a broken drop never breaks image making. Files are photographed scenes
 *  (`photo: true`): when any fits a brief, the drawn scenes stand back. */
export function loadSceneFiles(dir: string | undefined): FileEntry[] {
  if (!dir) return [];
  const index = join(dir, "scenes.json");
  if (!existsSync(index)) return [];
  try {
    const list = JSON.parse(readFileSync(index, "utf8")) as unknown;
    if (!Array.isArray(list)) return [];
    const root = resolve(dir);
    return list.flatMap((e): FileEntry[] => {
      const x = e as Partial<FileEntry>;
      if (typeof x.id !== "string" || typeof x.file !== "string" || !/^[\w.-]+\.(png|jpe?g|webp)$/i.test(x.file)) return [];
      const file = resolve(root, x.file);
      if (!file.startsWith(root) || !existsSync(file)) return [];
      const light = x.light === "left" || x.light === "right" || x.light === "top" ? x.light : undefined;
      return [{
        id: `file:${x.id}`, label: typeof x.label === "string" ? x.label : x.id, photo: true,
        seasons: Array.isArray(x.seasons) ? x.seasons.filter((v) => SEASONS.has(v)) : [],
        categories: Array.isArray(x.categories) && x.categories.length ? x.categories.filter((c) => typeof c === "string") : ["*"],
        moods: Array.isArray(x.moods) ? x.moods.filter((m) => MOODS.has(m)) : [],
        ...(Array.isArray(x.ratios) ? { ratios: x.ratios } : {}),
        surface: band(x.surface),
        ...(light ? { light } : {}),
        file,
      }];
    });
  } catch {
    return [];
  }
}

export class LibraryScenes implements SceneProvider {
  readonly name = "library" as const;
  readonly paid = false;
  readonly entries: LibraryScene[];
  constructor(o: { dir?: string; entries?: LibraryScene[] } = {}) {
    this.entries = [...(o.entries ?? PROCEDURAL_SCENES), ...loadSceneFiles(o.dir)];
  }

  estimateMicros() {
    return 0;
  }

  /** The scene a brief gets (and the next one for "Another image"). */
  pick(brief: SceneBrief, exclude: string[] = []): LibraryScene {
    return pickScene(this.entries, brief, exclude);
  }

  /** Photographed scenes in the library (files from SCENE_LIBRARY_DIR). */
  get photos(): number {
    return this.entries.filter((e) => e.photo).length;
  }

  /** `same`: (A8 re-test) this scene again when the library still has it (a re-render keeps the video's scenes). */
  async scene(brief: SceneBrief, size: { width: number; height: number }, opts: { exclude?: string[]; horizon?: number; same?: string | null } = {}): Promise<SceneResult> {
    const e = (opts.same ? this.entries.find((x) => x.id === opts.same) : undefined) ?? this.pick(brief, opts.exclude);
    if ("draw" in e) {
      const draw = { horizon: opts.horizon ?? 0.66, ...e.draw };
      const brand = brief.colors.find((c) => /^#?[0-9a-f]{6}$/i.test(c.trim()));
      // (A7 browser test) a drawn scene takes a faint tint of the brand's main colour, so two brands don't share one look
      const png = await drawScene(brand ? { ...draw, wall: [tint(draw.wall[0], brand), tint(draw.wall[1], brand)], floor: [tint(draw.floor[0], brand), tint(draw.floor[1], brand)] } : draw, size.width, size.height);
      return { png, provider: "library", id: e.id, label: e.label, costMicros: 0, model: "library", surface: null, light: draw.light.x < 0.4 ? "left" : draw.light.x > 0.6 ? "right" : "top" };
    }
    return { png: readFileSync(e.file), provider: "library", id: e.id, label: e.label, costMicros: 0, model: "library", surface: e.surface ?? null, ...(e.light ? { light: e.light } : {}) };
  }
}

/** A colour moved 10% toward the brand's colour (hex in, hex out). */
export function tint(colour: string, brand: string, share = 0.1): string {
  const rgb = (h: string) => { const n = parseInt(h.replace("#", ""), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const a = rgb(colour), b = rgb(brand);
  return `#${a.map((v, i) => Math.round(v + (b[i] - v) * share).toString(16).padStart(2, "0")).join("")}`;
}

/* ---------- OpenAI images (production) ---------- */

export type OpenAiScenesOptions = { apiKey: string; model: string; quality: "low" | "medium" | "high"; priceMicros: number; fetch?: typeof fetch; baseURL?: string; timeoutMs?: number };

/** The standard sizes every GPT image model takes: square, portrait, landscape. */
export function openAiSize(ratio: string): "1024x1024" | "1024x1536" | "1536x1024" {
  const v = ratioValue(ratio);
  return v > 1.2 ? "1536x1024" : v < 0.85 ? "1024x1536" : "1024x1024";
}

type ImagesAnswer = { data?: { b64_json?: string }[]; usage?: { input_tokens?: number; output_tokens?: number }; error?: { message?: string; code?: string } };

export class OpenAiScenes implements SceneProvider {
  readonly name = "openai" as const;
  readonly paid = true;
  readonly prompts: string[] = [];
  constructor(private readonly o: OpenAiScenesOptions) {}

  estimateMicros() {
    return this.o.priceMicros;
  }

  async scene(brief: SceneBrief, _size: { width: number; height: number }, opts: { signal?: AbortSignal } = {}): Promise<SceneResult> {
    const prompt = scenePrompt(brief) + (brief.attempt ? ` Variation ${brief.attempt + 1}: a different arrangement of the same kind of setting.` : "");
    this.prompts.push(prompt);
    const f = this.o.fetch ?? fetch;
    const timeout = AbortSignal.timeout(this.o.timeoutMs ?? 120_000);
    let res: Response;
    try {
      res = await f(`${this.o.baseURL ?? "https://api.openai.com"}/v1/images/generations`, {
        method: "POST",
        headers: { authorization: `Bearer ${this.o.apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ model: this.o.model, prompt, n: 1, size: openAiSize(brief.ratio), quality: this.o.quality, output_format: "png", moderation: "auto" }),
        signal: opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout,
      });
    } catch {
      throw new AiError("unavailable", "The AI scene service didn't answer.", { model: this.o.model });
    }
    const j = (await res.json().catch(() => ({}))) as ImagesAnswer;
    if (!res.ok) {
      const msg = String(j.error?.message ?? "").slice(0, 200);
      if (res.status === 429 || res.status >= 500) throw new AiError("unavailable", "The AI scene service is busy.", { model: this.o.model, detail: msg });
      if (res.status === 400 && /safety|moderation/i.test(`${j.error?.code ?? ""} ${msg}`)) throw new AiError("refused", "The AI scene service declined this scene.", { model: this.o.model, detail: msg });
      throw new AiError("invalid", "The AI scene service refused the request.", { model: this.o.model, retryable: false, detail: msg });
    }
    const b64 = j.data?.[0]?.b64_json;
    if (!b64) throw new AiError("schema", "The AI scene service sent no image.", { model: this.o.model });
    const png = Buffer.from(b64, "base64");
    // a short id of the generation (no prompt text or key in it)
    const id = `openai:${png.subarray(0, 4096).reduce((h, b) => (Math.imul(h ^ b, 16777619) >>> 0), 2166136261).toString(36)}`;
    return { png, provider: "openai", id, label: "an AI-made background", costMicros: this.o.priceMicros, model: this.o.model };
  }
}

/* ---------- the fake ---------- */

export type FakeSceneFailure = "unavailable" | "invalid" | "refused";

export class FakeScenes implements SceneProvider {
  readonly name = "fake" as const;
  readonly calls: SceneBrief[] = [];
  private failures: FakeSceneFailure[] = [];
  constructor(readonly paid = true, private readonly priceMicros = 40_000) {}

  estimateMicros() {
    return this.priceMicros;
  }

  failNext(...f: FakeSceneFailure[]): this {
    this.failures.push(...f);
    return this;
  }

  async scene(brief: SceneBrief, size: { width: number; height: number }): Promise<SceneResult> {
    this.calls.push(brief);
    const fail = this.failures.shift();
    if (fail === "unavailable") throw new AiError("unavailable", "The AI scene service didn't answer.", { model: "fake-scene" });
    if (fail === "invalid") throw new AiError("invalid", "The AI scene service refused the request.", { model: "fake-scene", retryable: false });
    if (fail === "refused") throw new AiError("refused", "The AI scene service declined this scene.", { model: "fake-scene" });
    const png = await drawScene({ kind: "gradient", wall: ["#e9eef5", "#cfd8e3"], floor: ["#cfd8e3", "#b7c3d1"], light: { x: 0.3, y: 0.1, strength: 0.5 }, horizon: 0.66, grain: 0 }, size.width, size.height);
    return { png, provider: "fake", id: `fake:${brief.attempt}`, label: "a test background", costMicros: this.priceMicros, model: "fake-scene" };
  }
}
