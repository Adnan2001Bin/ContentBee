/* The storyboard agent (A8): one fast-model call writes the words, subtitles, lengths, moves and music mood for the
   scenes code planned from the template. Code then checks every line like a caption (no price, amount, discount or size
   the facts don't back, no banned words), keeps lengths inside the limits and the platforms' own, and falls back to
   the simple line of a scene when the AI's line can't be used. The AI off, its budget used up or failing → the whole
   simple storyboard, labelled honestly. */
import { LOOK_STYLES } from "@contentbee/shared/rules/looks";
import { isSoftware } from "@contentbee/shared/rules/business-kind";
import { checkCaption, softwareCta } from "@contentbee/shared/rules/captions";
import { channelsIn, photoWordIn, storyProblemText, unbackedStoryClaim, withoutPhotoWords, type StoryBacking } from "@contentbee/shared/rules/facts";
import type { OrderChannel } from "@contentbee/shared/markets/language-facts";
import { hashSeed } from "@contentbee/shared/rules/images";
import { headlineRule, motionFor, planScenes, shortHeadline, SCENE_SEC, sceneSlots, sceneTimes, templateOf, TRANSITION_LABEL, VIDEO_LENGTH, MOTIONS, MUSIC_MOODS, isMood, type MusicMood, type SceneSlot, type StoryboardInfo } from "@contentbee/shared/rules/video";
import type { LinkKind, VideoScene } from "@contentbee/shared/types";
import type { CallRef } from "../meter";
import { capScopeOf, fallbackFor } from "../post-facts";
import { STORYBOARD_PROMPT_VERSION, StoryboardAnswerSchema, storyboardInput, storyboardSystem, type StoryboardAnswer, type StoryboardFacts } from "../prompts/storyboard";
import { callLlm, type Runner } from "../run";
import type { LlmRequest } from "../types";

export type StoryItem = { productId: string; name: string; price: string | null; priceValue: number | null; description: string; tags: string[] };

export type StoryInput = {
  template: string;
  title: string;
  items: StoryItem[];
  /** The video's length (seconds), already inside the platforms' limits. */
  lengthSec: number;
  language: string;
  brain?: string;
  /** For the code checks. */
  region: { currency: string; locale: string };
  banned: string[];
  sizes: string;
  /** (A8 fix) What backs the words: the business's real ways to order, the owner's own calls to action, the facts
   *  (product words, the campaign). Missing: no way to order may be named and no purpose or occasion claimed. */
  backing?: StoryBacking;
  /** (A8 re-test 2) The music moods that fit the business and its brand voice (the mood registry), best first.
   *  Missing: every mood. */
  moods?: readonly MusicMood[];
  /** (A8.5) The visual styles the look may take (rules/looks.ts stylesFor), best first. Missing: no suggestion. */
  styles?: readonly string[];
};

const NO_BACKING: StoryBacking = { channels: new Set(), ownCtas: [], facts: "" };
const backingOf = (input: StoryInput): StoryBacking => input.backing ?? { ...NO_BACKING, facts: input.items.map((i) => [i.name, i.description, ...i.tags].join(" ")).join("\n") };

/** The calls to action a video may close with: the owner's own; (BT1 fix) for a software business the one that fits
 *  what its plan's link opens, like the caption's. */
export const videoCtas = (d: { category: string; ctas: readonly string[] }, opens: LinkKind | null | undefined, lang: string): readonly string[] =>
  isSoftware(d.category) ? [softwareCta(d.ctas, opens, lang)].filter(Boolean) : d.ctas;

export type Storyboard = { scenes: VideoScene[]; info: StoryboardInfo; fixes: string[] };

const PURPOSE: Record<SceneSlot["kind"], string> = {
  open: "opening line (catch the eye)",
  product: "show this product",
  detail: "a close-up detail of this product (a fact from its description; empty words are fine)",
  tip: "a numbered tip with this product",
  close: "closing line (invite to buy or visit)",
};

/** (A8 re-test 2) The moods a video may take: the registry's for the business and its voice (else every mood). */
const moodsOf = (input: StoryInput): readonly MusicMood[] => (input.moods?.length ? input.moods : MUSIC_MOODS);

/** (A8 re-test 2) A mood that fits without the AI: the template's own when it fits, else one of the fitting moods
 *  turned by the product (so a shop's products don't all get the same one). */
export function simpleMood(input: Pick<StoryInput, "template" | "moods" | "items">): MusicMood {
  const fit = moodsOf(input as StoryInput);
  const own = templateOf(input.template).mood;
  if (!input.moods?.length || fit.includes(own)) return own;
  return fit[hashSeed(input.items[0]?.productId ?? input.template) % fit.length];
}

/** (A8 re-test 2) Words on screen as one short line: the language's letters per line (registry), whole words, else the
 *  product's name. */
export function headlineOf(text: string, lang: string, name = ""): string {
  const r = headlineRule(lang);
  return shortHeadline(text, r.max, name, r.weak);
}

/** The simple storyboard (no AI): the template's lines, moves and a mood that fits the brand. */
export function simpleStoryboard(input: StoryInput, fallback: StoryboardInfo["fallback"] = null, capScope: StoryboardInfo["capScope"] = null): Storyboard {
  const scenes = planScenes(input.template, input.items, input.title, input.lengthSec);
  // (A8 fix) the title opens the video: it passes the same honesty checks as the AI's lines (else the product's name);
  // (A8 re-test 2) and no word about the photo
  const b = backingOf(input);
  const own = input.items.map((x) => [x.name, ...x.tags].join(" ")).join(" ");
  if (scenes[0] && (unbackedStoryClaim(scenes[0].text, b) || photoWordIn(scenes[0].text, own))) scenes[0] = { ...scenes[0], text: input.items[0]?.name ?? scenes[0].text };
  const named = (id: string) => input.items.find((x) => x.productId === id)?.name ?? "";
  const short = scenes.map((x) => ({ ...x, text: headlineOf(x.text, input.language, named(x.productId)) }));
  return { scenes: short, info: { by: "simple", mood: simpleMood(input), ...(fallback ? { fallback } : {}), ...(capScope ? { capScope } : {}) }, fixes: [] };
}

/** The AI's answer → scenes, checked by code. Exported for tests. */
export function toStoryboard(a: StoryboardAnswer, input: StoryInput, model: string): Storyboard {
  const simple = simpleStoryboard(input).scenes;
  const slots = sceneSlots(input.template, input.items, input.lengthSec);
  const fixes: string[] = [];
  const facts = { price: null, region: input.region, banned: input.banned, sizes: input.sizes, languages: [input.language] };
  const backing = backingOf(input);
  // (A8 re-test 2) the product's own words (its name, the owner's tags) may say "label" or "surface"; a line that
  // describes the photo instead (its backdrop, the surface, the light) never sells
  const ownWords = input.items.map((x) => [x.name, ...x.tags].join(" ")).join(" ");
  // (A8 fix) one way to order across the whole video: the first a line names; another one in a later line goes
  let channel: OrderChannel | null = null;
  const line = (raw: string, max: number) => {
    const clean = raw.replace(/#[\p{L}\p{N}_]+/gu, "").replace(/\p{Extended_Pictographic}/gu, "").replace(/\s+/g, " ").trim();
    if (!clean) return null;
    const r = checkCaption(clean, facts, { max });
    fixes.push(...r.fixes);
    const text = r.text?.replace(/\s+/g, " ").trim() || null;
    if (!text) return null;
    const problem = unbackedStoryClaim(text, backing);
    if (problem) {
      fixes.push(storyProblemText(problem));
      return null;
    }
    const photo = photoWordIn(text, ownWords);
    if (photo) {
      fixes.push(storyProblemText({ kind: "photo", hit: photo }));
      return null;
    }
    for (const c of channelsIn(text)) {
      if (channel && c.channel !== channel) {
        fixes.push(`Removed “${c.hit}”: the video already says one way to order.`);
        return null;
      }
      channel ??= c.channel;
    }
    return text;
  };
  const weights = slots.map((_, i) => {
    const s = a.scenes[i]?.seconds;
    return Number.isFinite(s) && s! > 0 ? Math.min(SCENE_SEC.max, Math.max(SCENE_SEC.min, s!)) : 1;
  });
  const times = sceneTimes(weights, input.lengthSec);
  const t = templateOf(input.template);
  const ownRaw = ownCloser(backing);
  // the owner's words still go through the caption checks (no offer, price or banned word)
  const own = ownRaw ? checkCaption(ownRaw, facts, { max: 60 }).text?.trim() || null : null;
  const scenes: VideoScene[] = slots.map((slot, i) => {
    const got = a.scenes[i];
    // the closing line when the AI's can't be used: the owner's own call to action, else the product's name (its price
    // has its own label)
    const closeName = input.items.find((x) => x.productId === slot.productId)?.name ?? simple[i].text;
    const fallbackText = slot.kind === "close" ? (own ?? closeName) : simple[i].text;
    // (A8 re-test 2) one short line (the language's letters per line), else the product's name
    const text = headlineOf((got && line(got.text, 60)) || fallbackText, input.language, closeName);
    const sub = got ? line(got.sub, 120) : null;
    return {
      n: i + 1,
      ...times[i],
      productId: slot.productId,
      text,
      transition: TRANSITION_LABEL[i === 0 ? "fade" : t.transition],
      motion: motionFor(input.template, i, got?.motion ?? simple[i].motion),
      ...(sub && sub !== text ? { sub } : {}),
      ...(simple[i].price ? { price: true } : {}),
    };
  });
  if (a.scenes.length !== slots.length) fixes.push("The AI's scene count didn't match; missing scenes use the simple line.");
  // (A8 re-test 2) only a mood that fits the business and its voice (the registry), else the simple one
  const mood: MusicMood = isMood(a.mood) && moodsOf(input).includes(a.mood) ? a.mood : simpleMood(input);
  // (A8.5) the AI's style is a suggestion, and only one of the allowed ones counts (code decides the look)
  const style = typeof a.style === "string" && input.styles?.includes(a.style) ? a.style : null;
  // (A8.5) a middle scene never repeats words an earlier scene said (the model likes to repeat the name); it becomes a
  // wordless close-up. The hook and the closing scene keep theirs.
  const said = new Set<string>();
  for (const [i, sc] of scenes.entries()) {
    const key = sc.text.trim().toLowerCase();
    if (!key) continue;
    if (said.has(key) && i > 0 && i < scenes.length - 1) {
      sc.text = "";
      fixes.push("Repeated words on a scene removed.");
    } else said.add(key);
  }
  return { scenes, info: { by: "ai", mood, model, ...(style ? { style } : {}) }, fixes: [...new Set(fixes)] };
}

/** The owner's own call to action for the closing scene (their words, so theirs to say): the first short one. */
function ownCloser(b: StoryBacking): string | null {
  for (const c of b.ownCtas) {
    const t = c.replace(/\s+/g, " ").trim();
    if (t && t.length <= 40) return t;
  }
  return null;
}

export function storyboardFacts(input: StoryInput): StoryboardFacts {
  const slots = sceneSlots(input.template, input.items, input.lengthSec);
  const b = backingOf(input);
  const name = (id: string) => input.items.find((x) => x.productId === id)?.name ?? "";
  const t = templateOf(input.template);
  return {
    language: input.language,
    title: input.title,
    template: { key: t.key, description: t.description },
    scenes: slots.map((s) => ({ purpose: s.kind === "tip" ? `${PURPOSE.tip} (tip ${s.tip})` : PURPOSE[s.kind], product: name(s.productId), price: s.price && !!input.items[0]?.price })),
    // (A8 re-test 2) descriptions read from a photo say what the photo shows ("on a light surface, soft backdrop"):
    // that goes, the product's facts stay
    products: input.items.map((p) => ({ name: p.name, description: withoutPhotoWords(p.description).slice(0, 300), tags: p.tags.slice(0, 6) })),
    lengthSec: input.lengthSec,
    sceneSec: SCENE_SEC,
    motions: MOTIONS,
    moods: moodsOf(input),
    ...(input.styles?.length ? { styles: input.styles } : {}),
    headlineMax: headlineRule(input.language).max,
    orderWays: [...b.channels].sort(),
    ownCtas: b.ownCtas.slice(0, 4),
  };
}

/** Writes the storyboard with the AI (null runner: the simple one). Never throws for an AI problem. */
export async function writeStoryboard(rt: Runner | null, ref: CallRef, input: StoryInput): Promise<Storyboard> {
  if (!input.items.length) return simpleStoryboard(input);
  if (!rt) return simpleStoryboard(input, "off");
  try {
    const res = await callLlm(rt, ref, {
      task: "video.storyboard",
      promptVersion: STORYBOARD_PROMPT_VERSION,
      model: "fast",
      effort: "low",
      system: storyboardSystem(),
      ...(input.brain ? { brain: input.brain } : {}),
      cache: "short",
      input: [{ text: storyboardInput(storyboardFacts(input)) }],
      schema: StoryboardAnswerSchema,
      maxOutputTokens: 1200,
    });
    return toStoryboard(res.value, input, res.model);
  } catch (e) {
    const f = fallbackFor(e);
    if (!f) throw e;
    return simpleStoryboard(input, f, capScopeOf(e));
  }
}

/** The fake's answer: short lines from the scene list, lengths that add up, the first mood. */
export function fakeStoryboardAnswer(req: LlmRequest<unknown>): StoryboardAnswer {
  const text = req.input.map((p) => ("text" in p ? p.text : "")).join("\n");
  const scenes = [...text.matchAll(/^\d+\. ([^:]+): (.*?)(?: \(code shows the price here\))?$/gm)];
  const total = Number(/about (\d+) seconds/.exec(text)?.[1] ?? VIDEO_LENGTH.target);
  const moods = /^Moods: (.*)$/m.exec(text)?.[1].split(" | ") ?? [...MUSIC_MOODS];
  const styles = /^Styles: (.*)$/m.exec(text)?.[1].split(" | ") ?? [LOOK_STYLES[0]];
  return {
    scenes: scenes.map(([, purpose, product], i) => ({
      text: purpose.startsWith("opening") ? "New this week" : purpose.startsWith("closing") ? "Shop it today" : purpose.startsWith("a close-up") ? "" : `${product}`.slice(0, 40) || "Up close",
      sub: purpose.startsWith("closing") ? "Order today and see it for yourself." : `A closer look at ${product || "our work"}.`,
      seconds: Math.round((total / Math.max(1, scenes.length)) * 2) / 2,
      motion: (["push_in", "pan_left", "zoom_in", "pan_right", "zoom_in", "zoom_out"] as const)[i % 6],
    })),
    mood: (moods[1] ?? moods[0]) as MusicMood,
    style: (styles[0] ?? LOOK_STYLES[0]) as StoryboardAnswer["style"],
  };
}
