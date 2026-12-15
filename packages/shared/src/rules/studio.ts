/* Content studio rules shared by the editor and the mock API: the default version per platform, the AI rewrite
   chips (a stand-in for the real model), and the video scene plan. Pure functions, no fixtures. */
import type { PlatformManifest, PlatformId } from "../platforms/types";
import type { Captions, ContentItem, PostVersion, VideoScene } from "../types";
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

/** The version the editor starts from for one platform: the saved one, or the post's captions with brand hashtags. */
export function versionFor(post: Pick<ContentItem, "captions" | "versions">, m: PlatformManifest, brandTags: string[]): PostVersion {
  const saved = post.versions?.[m.id];
  if (saved) return { captions: { ...saved.captions }, hashtags: [...saved.hashtags], ratio: saved.ratio };
  const advised = m.text.hashtagsAdvised ?? 3;
  return { captions: { ...post.captions }, hashtags: brandTags.slice(0, Math.max(0, advised - 1)), ratio: defaultRatio(m) };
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

/** Video scenes for a template: an opening line, one scene per product look, and a closing line with the price. */
export function planScenes(template: string, items: { productId: string; name: string; price: string | null }[], title: string, lengthSec = 15): VideoScene[] {
  if (!items.length) return [];
  const looks = template === "Showcase" ? [items[0], items[0]] : items.slice(0, 3);
  const lines = [
    { productId: items[0].productId, text: title, transition: "Zoom in" },
    ...looks.map((it, i) => ({
      productId: it.productId,
      text: template === "Tips" ? `Tip ${i + 1}: ${it.name}` : template === "Showcase" ? (i ? "Close-up" : it.name) : it.name,
      transition: "Slide",
    })),
  ];
  const last = lines[lines.length - 1];
  if (items[0].price) last.text = `${last.text} · ${items[0].price}`;
  last.transition = "Fade";
  const step = lengthSec / lines.length;
  return lines.map((l, i) => ({ n: i + 1, from: Math.round(i * step), to: Math.round((i + 1) * step), ...l }));
}

/** Platforms that can take the post's media, so the version tabs can show + Add only where it fits. */
export function canCarry(m: PlatformManifest, format: ContentItem["format"]): boolean {
  return m.formats.includes(format);
}

export type { Captions, PlatformId };
