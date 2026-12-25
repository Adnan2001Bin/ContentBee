/* Content studio rules shared by the editor and the mock API: the default version per platform, the AI rewrite
   chips (a stand-in for the real model), and the video scene plan. Pure functions, no fixtures. */
import type { PlatformManifest, PlatformId } from "../platforms/types";
import { takesFormat } from "../platforms/formats";
import type { Captions, ContentItem, PostVersion, VideoScene } from "../types";
import { sceneTimes, templateOf, TRANSITION_LABEL } from "./video";
import { findPrices } from "./quality";

export type RewriteKind = "shorter" | "price" | "pro" | "emoji" | "translate";
export const REWRITES: { kind: RewriteKind; label: string }[] = [
  { kind: "shorter", label: "Shorter" },
  { kind: "price", label: "Add price" },
  { kind: "pro", label: "More professional" },
  { kind: "translate", label: "Translate" },
  { kind: "emoji", label: "More emoji" },
];

/** The ratio a new version uses: 4:5 when the platform takes it (best for feeds), else its first image ratio. */
export function defaultRatio(m: PlatformManifest): string {
  const r = m.media.image?.ratios ?? ["1:1"];
  return r.includes("4:5") ? "4:5" : r[0];
}

/** (A8 browser test) The ratio of a video on this platform: the registry's video ratio that matches the video's shape,
 *  else the platform's first video ratio (null: the platform takes no video). */
export function videoRatio(m: PlatformManifest, size?: { width?: number; height?: number } | null): string | null {
  const r = m.media.video?.ratios ?? [];
  if (!r.length) return null;
  if (size?.width && size.height) {
    const hit = r.find((x) => {
      const [a, b] = x.split(":").map(Number);
      return a > 0 && b > 0 && Math.abs(size.width! / size.height! - a / b) < 0.01;
    });
    if (hit) return hit;
  }
  return r[0];
}

/** The version the editor starts from for one platform: the saved one, or the post's captions with brand hashtags.
 *  (A8 browser test) A post whose media is its video takes the video's ratio from the registry, not an image ratio. */
export function versionFor(post: Pick<ContentItem, "captions" | "versions"> & Partial<Pick<ContentItem, "media" | "video">>, m: PlatformManifest, brandTags: string[]): PostVersion {
  const vid = post.video && post.media?.some((x) => x.id === post.video!.mediaId) ? post.video : null;
  const vr = vid ? videoRatio(m, vid) : null;
  const saved = post.versions?.[m.id];
  if (saved) return { captions: { ...saved.captions }, hashtags: [...saved.hashtags], ratio: vr && !(m.media.video?.ratios ?? []).includes(saved.ratio) ? vr : saved.ratio };
  const advised = m.text.hashtagsAdvised ?? 3;
  return { captions: { ...post.captions }, hashtags: brandTags.slice(0, Math.max(0, advised - 1)), ratio: vr ?? defaultRatio(m) };
}

const EMOJI = /\p{Extended_Pictographic}️?/gu;
const sentences = (t: string) => t.split(/(?<=[.!?…])\s+/).filter(Boolean);

const paragraphsOf = (t: string) => t.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);

/** "Shorter" keeps the caption's paragraph breaks (A3 fix after the A2 browser test): when the original had paragraphs
 *  and the shorter text came back as one block, its sentences are spread over as many paragraphs (at most the
 *  original's), the last sentence (usually the call to action) on its own. A text that kept breaks is left alone. */
export function keepParagraphs(original: string, shorter: string): string {
  const want = paragraphsOf(original).length;
  const t = shorter.trim();
  if (want < 2 || /\n\s*\n/.test(t)) return t;
  const lines = t.split(/\n+/).map((x) => x.trim()).filter(Boolean);
  const s = lines.length > 1 ? lines : sentences(t);
  if (s.length < 2) return t;
  const n = Math.min(want, s.length);
  const head = s.slice(0, s.length - 1);
  const groups: string[][] = [];
  const per = Math.ceil(head.length / (n - 1));
  for (let i = 0; i < head.length; i += per) groups.push(head.slice(i, i + per));
  groups.push([s[s.length - 1]]);
  return groups.map((g) => g.join(" ")).join("\n\n");
}

/** An emoji run (with skin tones, joiners, variation selectors) that ends a sentence: before a line break, the end of
 *  the text, or a next sentence starting with a capital letter. */
const EMOJI_END = /([\p{L}\p{N})"'”’])([ \t]*)((?:(?:\p{Extended_Pictographic}|[\u{1F3FB}-\u{1F3FF}]|\u200d|\uFE0F)[ \t]*)+)(?=\n|$|\p{Lu})/gu;

/** (A3 re-test) Where an emoji ended a sentence without punctuation, removing it would merge two sentences
 *  ("…season 🌸 Available in…"), so a period takes its place. */
export function endSentences(text: string): string {
  return text.replace(EMOJI_END, (_m, last: string, _sp: string, run: string) => `${last}.${/\s$/.test(run) ? " " : ""}`);
}

/** "More professional" by code: no emoji, no exclamation marks; paragraph breaks kept (A3 fix: the AI's rewrite runs
 *  through this too, because the model sometimes kept the emoji). */
export function calmer(text: string): string {
  return text
    .split(/\n\s*\n/)
    .map((p) => endSentences(p).replace(EMOJI, "").replace(/[\u{1F3FB}-\u{1F3FF}]/gu, "").replace(/\u200d/g, "").replace(/\uFE0F/g, "").replace(/¡/g, "").replace(/!+/g, ".").replace(/\.{2,}/g, ".").replace(/[ \t]{2,}/g, " ").replace(/\s+([.,])/g, "$1").trim())
    .filter(Boolean)
    .join("\n\n");
}

/** Mock AI rewrites: deterministic, so tests and demos repeat. `source` is the default-language caption (for Translate). */
export function rewrite(text: string, kind: RewriteKind, ctx: { price: string | null; region: { currency: string; locale: string }; source?: string }): string {
  const t = text.trim();
  switch (kind) {
    case "shorter": {
      const s = sentences(t);
      const withPrice = s.find((x, i) => i > 0 && findPrices(x, ctx.region).length);
      return keepParagraphs(t, [s[0], withPrice].filter(Boolean).join(" "));
    }
    case "price":
      if (!ctx.price || findPrices(t, ctx.region).length) return t;
      return `${t.replace(/\s*$/, "")} ${ctx.price}.`.replace(/([.!?])\s+(\S+)\.$/, "$1 $2.");
    case "pro":
      return calmer(t);
    case "emoji":
      return t.replace(/([.!?])(\s|$)/, "$1 ✨$2").replace(/\s*$/, " 💛");
    case "translate":
      return ctx.source?.trim() || t;
  }
}

/** (A8) The simple storyboard moved to `rules/video.ts` (with the templates, the timeline and the camera). */
export { planScenes } from "./video";

/** (A8 browser test) A post without a product: its video is made from its own words only (the title, then up to two
 *  short sentences of its caption, on brand-colour cards: no product, so `productId` is ""), never from other
 *  products. Hashtags and links are left out. Empty when the post has no words at all. */
export function planWordScenes(template: string, title: string, caption: string, lengthSec: number): VideoScene[] {
  const t = templateOf(template);
  const clean = (x: string) => x.replace(/https?:\/\/\S+/g, "").replace(/(^|\s)#[\p{L}\p{N}_]+/gu, " ").replace(/\s+/g, " ").trim();
  const short = (x: string, max = 60) => {
    if (x.length <= max) return x;
    const cut = x.slice(0, max);
    return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 20)).replace(/[\s,;:–—-]+$/u, "")}…`;
  };
  const lines: string[] = [];
  const head = clean(title);
  if (head) lines.push(short(head, 48));
  for (const sentence of clean(caption).split(/(?<=[.!?…])\s+/)) {
    const x = short(sentence.trim());
    if (x.replace(/[\p{P}\p{S}\s]/gu, "").length >= 3 && !lines.some((l) => l.toLowerCase() === x.toLowerCase())) lines.push(x);
    if (lines.length >= 3) break;
  }
  if (!lines.length) return [];
  const times = sceneTimes(lines.map((_, i) => (i === 0 ? 1.2 : 1)), lengthSec);
  return lines.map((text, i) => ({ n: i + 1, ...times[i], productId: "", text, transition: TRANSITION_LABEL[i === 0 ? "fade" : t.transition], motion: t.motions[i % t.motions.length] }));
}

/** Platforms that can take the post's media, so the version tabs can show + Add only where it fits. */
export function canCarry(m: PlatformManifest, format: ContentItem["format"]): boolean {
  return takesFormat(m, format);
}

export type { Captions, PlatformId };
