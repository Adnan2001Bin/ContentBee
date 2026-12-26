/* eslint-disable @typescript-eslint/no-unused-vars -- every ART function takes the same (colour, dark, light) arguments, not all use each one */
/* Placeholder product art (generated SVG, never real product photos). Ported from the F2 wireframes (wf.js).
   Used wherever a product or post picture is shown until real uploads exist (Phase 3). */
import { BRAND } from "@contentbee/shared/brand";
import { INK, mix } from "./brand";

/** `images`: the product's own photos; the first one (its small copy) is shown instead of the drawn art. */
export type ArtProduct = { id: string; color: string; shape: string; tags: string[]; images?: Picture[] };
type Picture = { src: string | null; thumb?: string; kind?: "image" | "video" };
/** (BT1) The still that shows a product's file: a photo itself, a short video's cover (never the video file, which an
 *  <img> can't show), or null. */
export const stillOf = (im: Picture): string | null => (im.kind === "video" ? im.thumb || null : im.src);
type ArtPost = { id: string; title: string; productId: string | null };

export const SHAPES: Record<string, string> = {
  dress: 'M50 30 Q60 36 70 30 L75 46 Q71 50 73 54 L90 96 Q60 104 30 96 L47 54 Q49 50 45 46 Z',
  maxi: 'M50 30 Q60 36 70 30 L75 46 Q71 50 73 54 L92 108 Q60 115 28 108 L47 54 Q49 50 45 46 Z',
  tunic: 'M48 30 Q60 37 72 30 L86 38 L93 60 L83 62 L78 50 L80 104 Q60 108 40 104 L42 50 L37 62 L27 60 L34 38 Z',
  scarf: 'M28 32 Q60 20 92 32 L86 50 Q60 41 34 50 Z M38 47 L32 100 L45 100 L51 50 Z M82 47 L88 100 L75 100 L69 50 Z'
};
/* non-clothing products: simple flat illustrations, drawn from the product colour (c), a darker (k) and a lighter (l) tone */
export const ART: Record<string, (c: string, k: string, l: string) => string> = {
  burger: (c, k, l) => `<path d="M30 58 Q30 32 60 32 Q90 32 90 58 Z" fill="#E7A94B" stroke="#B9772A" stroke-width="1.2"/><circle cx="48" cy="44" r="1.6" fill="#FFF3D6"/><circle cx="62" cy="40" r="1.6" fill="#FFF3D6"/><circle cx="74" cy="46" r="1.6" fill="#FFF3D6"/>
    <path d="M27 60 q6 -5 11 0 t11 0 t11 0 t11 0 t11 0 t11 0 v4 H27 Z" fill="#7CB342"/><rect x="28" y="64" width="64" height="12" rx="6" fill="${c}" stroke="${k}" stroke-width="1.2"/><path d="M29 78 h62 l-4 7 h-54 z" fill="#F2C94C"/>
    <path d="M30 86 H90 Q90 98 60 98 Q30 98 30 86 Z" fill="#E7A94B" stroke="#B9772A" stroke-width="1.2"/>`,
  coffee: (c, k, l) => `<path d="M44 26 q-4 6 0 10 t0 10 M58 22 q-4 6 0 10 t0 10 M72 26 q-4 6 0 10 t0 10" fill="none" stroke="${k}" stroke-width="2" stroke-linecap="round" opacity=".45"/>
    <path d="M36 52 H84 L79 98 Q60 104 41 98 Z" fill="${l}" stroke="${k}" stroke-width="1.2"/><path d="M38 64 H82 L80 82 H40 Z" fill="${c}"/><path d="M34 48 H86 v6 H34 Z" fill="#fff" stroke="${k}" stroke-width="1.2"/><rect x="56" y="34" width="5" height="16" rx="2" fill="${k}" opacity=".7"/>`,
  pizza: (c, k, l) => `<path d="M60 102 L26 34 Q60 20 94 34 Z" fill="#F4C26B" stroke="#C98A2E" stroke-width="1.2"/><path d="M60 96 L31 38 Q60 27 89 38 Z" fill="${c}"/>
    <path d="M26 34 Q60 20 94 34 L91 41 Q60 29 29 41 Z" fill="#E2A24A"/><circle cx="52" cy="50" r="6" fill="${k}"/><circle cx="70" cy="56" r="6" fill="${k}"/><circle cx="60" cy="76" r="5" fill="${k}"/><path d="M44 62 l5 3 M74 42 l4 4 M56 62 l-2 5" stroke="#5E9E3A" stroke-width="3" stroke-linecap="round"/>`,
  cake: (c, k, l) => `<path d="M34 64 H86 L80 100 H40 Z" fill="${l}" stroke="${k}" stroke-width="1.2"/><path d="M40 64 v34 M50 64 v36 M60 64 v36 M70 64 v36 M80 64 v34" stroke="${k}" stroke-width="1" opacity=".35"/>
    <path d="M30 66 Q30 42 60 40 Q90 42 90 66 Z" fill="${c}" stroke="${k}" stroke-width="1.2"/><circle cx="60" cy="36" r="6" fill="#D64545"/><path d="M60 30 q3 -6 8 -6" stroke="#5E9E3A" stroke-width="2" fill="none"/>`,
  lipstick: (c, k, l) => `<rect x="44" y="64" width="32" height="40" rx="4" fill="#2B2A33"/><rect x="44" y="64" width="32" height="7" fill="#C9A24B"/><rect x="48" y="46" width="24" height="20" rx="2" fill="#D9B45A"/>
    <path d="M50 46 V30 Q50 20 70 16 V46 Z" fill="${c}" stroke="${k}" stroke-width="1.2"/><path d="M53 44 V32 Q53 26 58 24" stroke="#fff" stroke-width="2" opacity=".5" fill="none"/>`,
  serum: (c, k, l) => `<rect x="54" y="16" width="12" height="16" rx="6" fill="#2B2A33"/><rect x="52" y="30" width="16" height="10" rx="2" fill="#C9A24B"/>
    <path d="M44 44 Q44 40 50 40 H70 Q76 40 76 44 V98 Q76 104 70 104 H50 Q44 104 44 98 Z" fill="${c}" stroke="${k}" stroke-width="1.2" opacity=".92"/><rect x="48" y="62" width="24" height="22" rx="3" fill="#fff" opacity=".85"/><path d="M52 70 h16 M52 76 h10" stroke="${k}" stroke-width="2" stroke-linecap="round"/>`,
  jar: (c, k, l) => `<rect x="30" y="44" width="60" height="14" rx="4" fill="${k}"/><path d="M32 58 H88 V92 Q88 100 80 100 H40 Q32 100 32 92 Z" fill="${l}" stroke="${k}" stroke-width="1.2"/>
    <rect x="40" y="66" width="40" height="20" rx="3" fill="${c}"/><path d="M48 74 h24" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/><path d="M44 36 q16 -10 32 0" stroke="${k}" stroke-width="2" fill="none" opacity=".35"/>`,
  dumbbell: (c, k, l) => `<rect x="38" y="56" width="44" height="8" rx="3" fill="#9AA3AD"/><rect x="22" y="40" width="10" height="40" rx="3" fill="${c}" stroke="${k}" stroke-width="1.2"/><rect x="32" y="46" width="8" height="28" rx="3" fill="${c}" stroke="${k}" stroke-width="1.2"/>
    <rect x="88" y="40" width="10" height="40" rx="3" fill="${c}" stroke="${k}" stroke-width="1.2"/><rect x="80" y="46" width="8" height="28" rx="3" fill="${c}" stroke="${k}" stroke-width="1.2"/>`,
  shaker: (c, k, l) => `<rect x="44" y="18" width="32" height="14" rx="5" fill="${k}"/><rect x="56" y="12" width="8" height="8" rx="2" fill="${k}"/><path d="M42 32 H78 L74 102 Q60 106 46 102 Z" fill="${l}" stroke="${k}" stroke-width="1.2" opacity=".95"/>
    <path d="M44 62 H76 L74 100 Q60 104 46 100 Z" fill="${c}" opacity=".85"/><path d="M48 44 h8 M48 52 h6" stroke="${k}" stroke-width="2" stroke-linecap="round" opacity=".5"/>`,
  mat: (c, k, l) => `<rect x="26" y="46" width="68" height="34" rx="17" fill="${c}" stroke="${k}" stroke-width="1.2"/><ellipse cx="86" cy="63" rx="10" ry="17" fill="${l}" stroke="${k}" stroke-width="1.2"/>
    <ellipse cx="86" cy="63" rx="5" ry="9" fill="none" stroke="${k}" stroke-width="1.2"/><path d="M34 54 h40" stroke="#fff" stroke-width="2" opacity=".35" stroke-linecap="round"/><path d="M40 46 v-6 h34 v6" fill="none" stroke="${k}" stroke-width="2"/>`,
  headphones: (c, k, l) => `<path d="M32 70 V58 Q32 28 60 28 Q88 28 88 58 V70" fill="none" stroke="${c}" stroke-width="7" stroke-linecap="round"/>
    <rect x="24" y="64" width="18" height="32" rx="8" fill="${c}" stroke="${k}" stroke-width="1.2"/><rect x="78" y="64" width="18" height="32" rx="8" fill="${c}" stroke="${k}" stroke-width="1.2"/><rect x="38" y="68" width="6" height="24" rx="3" fill="${l}"/><rect x="76" y="68" width="6" height="24" rx="3" fill="${l}"/>`,
  phone: (c, k, l) => `<rect x="40" y="16" width="40" height="88" rx="9" fill="${c}" stroke="${k}" stroke-width="1.2"/><rect x="44" y="24" width="32" height="70" rx="4" fill="${l}"/>
    <rect x="54" y="19" width="12" height="3" rx="1.5" fill="${k}"/><path d="M48 34 h24 M48 42 h16" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".8"/><rect x="48" y="52" width="24" height="18" rx="3" fill="#fff" opacity=".6"/>`,
  watch: (c, k, l) => `<rect x="48" y="14" width="24" height="30" rx="5" fill="${k}" opacity=".85"/><rect x="48" y="76" width="24" height="30" rx="5" fill="${k}" opacity=".85"/>
    <rect x="38" y="38" width="44" height="44" rx="12" fill="#2B2A33"/><rect x="43" y="43" width="34" height="34" rx="8" fill="${c}"/><path d="M60 50 V60 L67 64" stroke="#fff" stroke-width="2.4" stroke-linecap="round" fill="none"/><rect x="82" y="54" width="4" height="10" rx="2" fill="${k}"/>`,
  candle: (c, k, l) => `<path d="M60 22 Q68 34 60 42 Q52 34 60 22 Z" fill="#F29E4C"/><path d="M60 30 Q63 36 60 40 Q57 36 60 30 Z" fill="#FFE08A"/><path d="M60 42 v8" stroke="#2B2A33" stroke-width="1.6"/>
    <rect x="36" y="50" width="48" height="52" rx="8" fill="${l}" stroke="${k}" stroke-width="1.2"/><rect x="36" y="66" width="48" height="20" fill="${c}"/><path d="M48 74 h24" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/>`,
  mug: (c, k, l) => `<path d="M48 30 q-4 6 0 10 M62 26 q-4 6 0 10" fill="none" stroke="${k}" stroke-width="2" stroke-linecap="round" opacity=".4"/>
    <path d="M82 56 Q98 56 98 70 Q98 84 80 84" fill="none" stroke="${c}" stroke-width="7"/><path d="M32 46 H84 V90 Q84 102 72 102 H44 Q32 102 32 90 Z" fill="${c}" stroke="${k}" stroke-width="1.2"/><path d="M40 56 v30" stroke="#fff" stroke-width="3" opacity=".35" stroke-linecap="round"/>`,
  plant: (c, k, l) => `<path d="M60 70 Q40 62 34 40 Q52 42 60 66 Z M60 70 Q80 60 88 36 Q68 40 60 66 Z M60 70 Q58 46 62 26 Q72 46 60 70 Z" fill="${c}" stroke="${k}" stroke-width="1.2"/>
    <path d="M40 72 H80 L74 104 H46 Z" fill="#C9774A" stroke="#9A5634" stroke-width="1.2"/><rect x="38" y="68" width="44" height="8" rx="3" fill="#B3653E"/>`,
  /* (BT1) software: a screen, a team and a calendar */
  app: (c, k, l) => `<rect x="22" y="30" width="76" height="62" rx="8" fill="#fff" stroke="${k}" stroke-width="1.2"/><path d="M22 46 V38 Q22 30 30 30 H90 Q98 30 98 38 V46 Z" fill="${c}"/>
    <circle cx="31" cy="38" r="2.2" fill="#fff" opacity=".9"/><circle cx="39" cy="38" r="2.2" fill="#fff" opacity=".9"/><circle cx="47" cy="38" r="2.2" fill="#fff" opacity=".9"/><rect x="30" y="54" width="16" height="30" rx="3" fill="${l}"/>
    <rect x="53" y="54" width="37" height="7" rx="3.5" fill="${c}"/><rect x="53" y="66" width="29" height="5" rx="2.5" fill="${l}"/><rect x="53" y="77" width="33" height="5" rx="2.5" fill="${l}"/>`,
  team: (c, k, l) => `<circle cx="36" cy="52" r="10" fill="${l}" stroke="${k}" stroke-width="1.2"/><circle cx="84" cy="52" r="10" fill="${l}" stroke="${k}" stroke-width="1.2"/><path d="M18 90 Q18 68 36 68 Q54 68 54 90 Z M66 90 Q66 68 84 68 Q102 68 102 90 Z" fill="${l}" stroke="${k}" stroke-width="1.2"/>
    <circle cx="60" cy="42" r="13" fill="${c}" stroke="${k}" stroke-width="1.2"/><path d="M36 98 Q36 62 60 62 Q84 62 84 98 Z" fill="${c}" stroke="${k}" stroke-width="1.2"/><path d="M51 80 l6 6 l12 -13" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>`,
  calendar: (c, k, l) => `<rect x="28" y="32" width="64" height="64" rx="8" fill="#fff" stroke="${k}" stroke-width="1.2"/><path d="M28 50 V40 Q28 32 36 32 H84 Q92 32 92 40 V50 Z" fill="${c}"/><path d="M44 26 v12 M76 26 v12" stroke="${k}" stroke-width="4" stroke-linecap="round"/>
    <rect x="36" y="57" width="12" height="9" rx="2" fill="${l}"/><rect x="54" y="57" width="12" height="9" rx="2" fill="${c}"/><rect x="72" y="57" width="12" height="9" rx="2" fill="${l}"/><rect x="36" y="71" width="12" height="9" rx="2" fill="${l}"/><rect x="54" y="71" width="12" height="9" rx="2" fill="${l}"/><rect x="72" y="71" width="12" height="9" rx="2" fill="${c}"/><rect x="36" y="85" width="30" height="5" rx="2.5" fill="${l}"/>`
};

const cache = new Map<string, string>();
const uri = (svg: string) => "data:image/svg+xml;utf8," + encodeURIComponent(svg);
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" })[c] as string);

/** A data-URI picture of a product, drawn from its colour and shape. `bg` swaps the background (variants). */
export function productArt(p: ArtProduct, opts: { bg?: string } = {}): string {
  const photo = p.images?.find(stillOf);
  if (photo) return photo.thumb ?? stillOf(photo)!;
  const key = p.id + p.shape + p.color + (opts.bg ?? "");
  const hit = cache.get(key);
  if (hit) return hit;
  const c = p.color, bg = opts.bg ?? mix(c, BRAND.colors.background, 0.8), dark = mix(c, INK, 0.3), light = mix(c, "#FFFFFF", 0.45);
  const grad = `<radialGradient id="g" cx=".3" cy=".2" r="1"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>`;
  let svg: string;
  if (ART[p.shape]) {
    svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs>${grad}</defs><rect width="120" height="120" fill="${bg}"/><rect width="120" height="120" fill="url(#g)"/><ellipse cx="60" cy="110" rx="34" ry="4" fill="#000" opacity=".07"/>${ART[p.shape](c, dark, light)}</svg>`;
  } else {
    const shape = SHAPES[p.shape] ?? SHAPES.dress;
    const patt = p.tags.some((t) => /floral|print|tie/.test(t));
    svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs>${grad}<pattern id="d" width="9" height="9" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="1.6" fill="${light}"/><circle cx="7.5" cy="7.5" r="1" fill="${dark}" opacity=".5"/></pattern></defs>
      <rect width="120" height="120" fill="${bg}"/><rect width="120" height="120" fill="url(#g)"/><ellipse cx="60" cy="112" rx="34" ry="4" fill="#000" opacity=".07"/>
      <path d="M60 20 q0-6 5-6 q5 0 5 5" fill="none" stroke="#8A7F6A" stroke-width="1.6" stroke-linecap="round"/><path d="M60 21 L40 31 H80 Z" fill="none" stroke="#8A7F6A" stroke-width="1.6" stroke-linejoin="round"/>
      <path d="${shape}" fill="${c}" stroke="${dark}" stroke-width="1.2" stroke-linejoin="round"/>${patt ? `<path d="${shape}" fill="url(#d)" opacity=".8"/>` : ""}<path d="${shape}" fill="url(#g)" opacity=".6"/></svg>`;
  }
  const out = uri(svg);
  cache.set(key, out);
  return out;
}

/** A gradient tile with a short text, for posts without a product. Colours are illustration colours, not UI tokens. */
export function graphicArt(text: string, a: string = BRAND.colors.primary, b = "#17A3A0"): string {
  return uri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><linearGradient id="l" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
    <rect width="120" height="120" fill="url(#l)"/><circle cx="60" cy="46" r="20" fill="#fff" opacity=".22"/>
    <text x="60" y="88" font-family="Bricolage Grotesque, sans-serif" font-weight="700" font-size="11" fill="#fff" text-anchor="middle">${esc(text)}</text></svg>`);
}

const GRAPHICS: Record<string, [string, string, string]> = {
  c10: ["Ships today", "#2F7FE0", "#7C5CFA"],
  c12: ["Packing orders", "#C2477A", "#F29E4C"],
  c19: ["Hello, spring", "#3FA7A0", "#F29E4C"],
  c25: ["Thank you 18K", "#C2477A", "#7C5CFA"],
};

/** The picture for a post: its product art, or a text tile. */
export function postArt(post: ArtPost, products: ArtProduct[]): string {
  const p = post.productId ? products.find((x) => x.id === post.productId) : undefined;
  if (p) return productArt(p);
  const [t, a, b] = GRAPHICS[post.id] ?? [post.title.slice(0, 18), BRAND.colors.primary, "#17A3A0"];
  return graphicArt(t, a, b);
}
