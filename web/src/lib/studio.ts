/* Content studio rules shared by the editor and the mock API: the default version per platform, the AI rewrite
   chips (a stand-in for the real model), and the video scene plan. Pure functions, no fixtures. */
import type { PlatformManifest, PlatformId } from "@/platforms/types";
import type { Captions, ContentItem, PostVersion, VideoScene } from "@/mocks/types";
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

/** Mock AI rewrites: deterministic, so tests and demos repeat. `source` is the default-language caption (for Translate). */
export function rewrite(text: string, kind: RewriteKind, ctx: { price: string | null; region: { currency: string; locale: string }; source?: string }): string {
  const t = text.trim();
  switch (kind) {
    case "shorter": {
      const s = sentences(t);
      const withPrice = s.find((x, i) => i > 0 && findPrices(x, ctx.region).length);
      return [s[0], withPrice].filter(Boolean).join(" ");
    }
    case "price":
      if (!ctx.price || findPrices(t, ctx.region).length) return t;
      return `${t.replace(/\s*$/, "")} ${ctx.price}.`.replace(/([.!?])\s+(\S+)\.$/, "$1 $2.");
    case "pro":
      return t.replace(EMOJI, "").replace(/!+/g, ".").replace(/\s{2,}/g, " ").replace(/\s+([.,])/g, "$1").trim();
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
