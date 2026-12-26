/* The quality gate for one platform version of a post. Limits come from the platform manifest, prices are read
   in the workspace currency and locale, banned words come from the brand kit. Pure, so the editor, the mock API
   and later the backend agree. */
import type { PlatformManifest } from "../platforms/types";
import type { BillingPeriod, CheckStatus, QualityCheck } from "../types";
import { formatMoney } from "./format";
import { priceText } from "./business-kind";
import { factChecks, pushyIn, type FactContext } from "./facts";
import { imageGateCheck, type PostImage } from "./images";
import { videoGateChecks, type VideoOutput } from "./video";
import { isVideoFormat, NO_VIDEO_CHECK, ownVideoChecks, type OwnVideoFacts } from "./own-video";
import { carouselMin, ownPhotoChecks, type OwnPhotoFacts } from "./own-photo";
import type { Format } from "../platforms/types";
import { captionHasWords, WORDLESS_FORMATS } from "../platforms/validate";
import { BRAND } from "../brand";

/** `media` (I1): the post needs the owner's photo or video. It never blocks "Send for approval" (the approver adds the
 *  photo or approves without one), but a post can't be approved, scheduled or published with it. `shop` (BT1): a
 *  sentence with a shop-only word in a software business's post goes. `cta` (BT1 fix): its call to action becomes the
 *  one that fits what the post's link opens (`fitCta`). */
export type Fix = "price" | "addprice" | "banned" | "tags" | "trim" | "ratio" | "offer" | "size" | "shop" | "cta" | "media";
export type GateCheck = QualityCheck & { fix?: Fix; fixLabel?: string };

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Characters as the platforms count them (code points), caption plus hashtags on their own line. */
export function captionLength(caption: string, hashtags: string[] = []): number {
  return [...(caption + (hashtags.length ? `\n\n${hashtags.join(" ")}` : ""))].length;
}

/** Amounts written in the workspace currency ("$54", "54 $", "1.234,50 €"). */
function priceRegex(region: { currency: string; locale: string }) {
  const nf = new Intl.NumberFormat(region.locale, { style: "currency", currency: region.currency });
  const parts = nf.formatToParts(1234.5);
  const cur = parts.find((p) => p.type === "currency")?.value ?? region.currency;
  const grp = parts.find((p) => p.type === "group")?.value ?? ",";
  const dec = parts.find((p) => p.type === "decimal")?.value ?? ".";
  const num = `(\\d+(?:[${esc(grp + dec)}]\\d+)*)`;
  return { re: new RegExp(`${esc(cur)}\\s?${num}|${num}\\s?${esc(cur)}`, "g"), grp, dec };
}

/** Amounts written in the workspace currency ("$54", "54 $", "1.234,50 €"). */
export function findPrices(text: string, region: { currency: string; locale: string }): number[] {
  const { re, grp, dec } = priceRegex(region);
  return [...text.matchAll(re)].map((m) => Number((m[1] ?? m[2]).split(grp).join("").replace(dec, ".")));
}

/** The first banned phrase in the text (words of a phrase may have one word between them). */
export function bannedHit(text: string, banned: string[]): { phrase: string; text: string } | null {
  for (const b of banned) {
    const words = b.trim().split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${words.map(esc).join("(?:\\s+\\S+)?\\s+")}(?![\\p{L}\\p{N}])`, "iu");
    const m = text.match(re);
    if (m) return { phrase: b, text: m[0] };
  }
  return null;
}

export type GateInput = {
  manifest: PlatformManifest;
  /** Caption per caption language for this version. */
  captions: Record<string, string>;
  hashtags: string[];
  ratio: string;
  /** The uploaded photo's pixels, when known: its real shape must fit the platform too. */
  photo?: { width: number; height: number } | null;
  /** `priceKnown`, `billingPeriod` (BT1): read for a software business's plan or feature (its price is optional). */
  product: { price: number; priceKnown?: boolean; billingPeriod?: BillingPeriod | null } | null;
  region: { currency: string; locale: string };
  banned: string[];
  tone: string;
  /** (A3) What backs offers, sizes and colours (product and campaign): with it the fact rules run too. (BT1) Its
   *  `software` part makes this the gate of a software business: no shop words, and a price only when the plan has one. */
  facts?: FactContext;
  /** (A7) The image the engine made: its product-pixel check decides the "unchanged" line (not a claim any more). */
  image?: Pick<PostImage, "kind" | "check" | "fallback"> | null;
  /** (A8) The engine's video, when the post uses it: its frame check is the "unchanged" line and each platform's
   *  length, shape and size replace the image ratio line. */
  video?: (Pick<VideoOutput, "kind" | "check" | "seconds" | "width" | "height" | "bytes"> & Partial<Pick<VideoOutput, "designs">>) | null;
  /** (V1) The owner's own uploaded video: each platform's rules for the post's format replace the image lines. */
  ownVideo?: OwnVideoFacts | null;
  /** (V1) The post's format: a Reel or video post without a video fails "Your video is uploaded". */
  format?: Format;
  /** (I1, own images) The image engine is off: a photo post uses the owner's own photos as uploaded. Their checks per
   *  platform (shape, file size, file type, width; from the manifest) replace the ratio line, and a photo post with
   *  none fails "Your photo is added" (fix `media`). Missing: the engine's rules (A7). */
  ownImages?: boolean;
  /** (I1) The owner's photos on the post (videos left out), in order. */
  photos?: OwnPhotoFacts[] | null;
  /** (A9) The AI reviewer's tone verdict for this version while its review is fresh (`aiToneFor`): one tone line,
   *  code deciding (`toneCheck`). */
  aiTone?: { status: CheckStatus; note: string } | null;
  /** (A9) The brand's own calls to action: never pushy (they are the owner's words). */
  ctas?: string[];
};

/** (A9 follow-up: the code said "Sounds pushy" while the AI said the tone matched) The one tone line, code deciding:
 *  a pushy phrase code finds (registry `pushy`, "!!", words in capitals) is a tip whatever the AI says; otherwise the
 *  AI reviewer's tip (while its review is fresh) shows here, under the same line; otherwise it passes. Never a failure.
 *  A banned word is its own line ("No banned words"), not a tone problem. */
export function toneCheck(tone: string, text: string, o: { ctas?: string[]; ai?: { status: CheckStatus; note: string } | null } = {}): GateCheck {
  const label = `Tone: ${tone.toLowerCase()}`;
  const push = pushyIn(text, (o.ctas ?? []).join("\n"));
  if (push) return { label, status: "warn", note: `Sounds pushy: “${push}”` };
  if (o.ai && o.ai.status !== "pass") return { label, status: "warn", note: `The AI reviewer: ${o.ai.note || "the tone may not match your brand."}` };
  return { label, status: "pass" };
}

const ratioValue = (r: string) => {
  const [a, b] = r.split(":").map(Number);
  return b ? a / b : NaN;
};

/** Whether a width/height shape is inside the range of the listed ratios (e.g. anything from 4:5 to 1.91:1). */
export function shapeFits(width: number, height: number, ratios: string[]): boolean {
  const vals = ratios.map(ratioValue).filter((v) => !Number.isNaN(v));
  if (!vals.length || !width || !height) return true;
  const v = width / height;
  return v >= Math.min(...vals) - 0.01 && v <= Math.max(...vals) + 0.01;
}

export function qualityChecks(i: GateInput): GateCheck[] {
  const out: GateCheck[] = [];
  const all = Object.values(i.captions).join("\n");
  const money = (n: number) => formatMoney(n, i.region);
  const videoLines = i.video ? videoGateChecks(i.video, i.manifest.id) : null;
  // (V1) the owner's own video: its platform checks for the post's format (a Reel unless the post says otherwise)
  const own = !videoLines && i.ownVideo ? ownVideoChecks(i.manifest, i.format && isVideoFormat(i.format) ? i.format : i.format === "story" ? "story" : "reel", i.ownVideo) : null;
  const waiting = !videoLines && !own && isVideoFormat(i.format);
  const software = !!i.facts?.software;
  if (i.product) {
    const amounts = findPrices(all, i.region);
    const wrong = amounts.find((a) => a !== i.product!.price);
    const label = `Price matches the product (${money(i.product.price)})`;
    out.push(
      software ? planPriceLine(i.product, amounts, i.region)
        : wrong != null ? { label, status: "fail", note: `The caption says ${money(wrong)}`, fix: "price", fixLabel: `Use ${money(i.product.price)}` }
          : amounts.length ? { label, status: "pass" }
            : { label, status: "warn", note: "No price in the caption", fix: "addprice", fixLabel: "Add price" },
    );
    // (A7) With an engine image, the code's check says it (per design kind: rules/images.ts imageGateCheck); a photo
    // the person picked is their own photo as uploaded. (A7.5 browser test) No image made yet: no line (nothing was
    // checked, so nothing passes).
    const img = videoLines?.[0] ?? (own ? { label: "Your own video", status: "pass" as const, note: `Posted as you uploaded it: ${BRAND.name} doesn't change it` } : waiting ? null : imageGateCheck(i.image));
    const line = img ?? (i.photo && !own && !waiting ? { label: software ? "Your picture is unchanged" : "Product photo is unchanged", status: "pass" as const, note: `Your own ${software ? "picture" : "photo"}, as you uploaded it` } : null);
    if (line) out.push(line);
  }
  // (A7 re-test) a post without a product says its card has no product photo
  else if (videoLines && i.video?.kind === "card") out.push(videoLines[0]);
  else if (!videoLines && !own && !waiting && i.image?.kind === "card") out.push(imageGateCheck(i.image)!);
  const ratios = i.manifest.media.image?.ratios ?? [];
  const ph = i.photo;
  // (A8) a video: each platform's own length, shape and size
  if (videoLines) out.push(...videoLines.slice(1));
  else if (own) out.push(...own);
  else if (waiting) out.push(NO_VIDEO_CHECK);
  // (I1) the owner's own photos: each platform's rules for each photo (never changed), or the ask for one
  else if (i.ownImages) out.push(...ownPhotoLines(i));
  else if (ph && ph.width && ph.height && !shapeFits(ph.width, ph.height, ratios))
    out.push({ label: `Your photo fits ${i.manifest.name}`, status: i.manifest.media.image?.crops ? "warn" : "fail", note: `It is ${ph.width}×${ph.height}; ${i.manifest.name} takes ${ratios.join(", ")}. Crop it and upload it again.` });
  else out.push(ratios.includes(i.ratio) ? { label: `Image ratio fits ${i.manifest.name} (${i.ratio})`, status: "pass" }
    : { label: `Image ratio fits ${i.manifest.name}`, status: "fail", note: `${i.manifest.name} takes ${ratios.join(", ")}`, fix: "ratio", fixLabel: `Use ${ratios[0]}` });
  // A version with no words (empty, or only hashtags) can't be sent (live 2026-12-22); a story needs none.
  if (!(i.format && WORDLESS_FORMATS.includes(i.format))) {
    const texts = Object.values(i.captions).filter((c) => c?.trim());
    if (!texts.some((c) => captionHasWords(c)))
      out.push({ label: "Caption has words", status: "fail", note: texts.length ? `The ${i.manifest.name} caption has only hashtags` : `The ${i.manifest.name} caption is empty` });
  }
  const max = i.manifest.text.maxCaption;
  const longest = Math.max(0, ...Object.values(i.captions).map((c) => captionLength(c, i.hashtags)));
  out.push(longest <= max ? { label: `Caption length ${longest.toLocaleString(i.region.locale)} / ${max.toLocaleString(i.region.locale)}`, status: "pass" }
    : { label: `Caption length ${longest.toLocaleString(i.region.locale)} / ${max.toLocaleString(i.region.locale)}`, status: "fail", note: `Too long for ${i.manifest.name}`, fix: "trim", fixLabel: "Make it shorter" });
  if (i.facts) out.push(...factChecks(i.captions, i.facts));
  const hit = bannedHit(all, i.banned);
  out.push(hit ? { label: "No banned words", status: "fail", note: `“${hit.text}” is on your banned list`, fix: "banned", fixLabel: "Remove it" } : { label: "No banned words", status: "pass" });
  out.push(toneCheck(i.tone, all, { ...(i.ctas ? { ctas: i.ctas } : {}), ai: i.aiTone ?? null }));
  const adv = i.manifest.text.hashtagsAdvised ?? 3;
  const maxTags = i.manifest.text.maxHashtags;
  const n = i.hashtags.length;
  out.push(
    maxTags != null && n > maxTags ? { label: `Hashtags: ${n} (max ${maxTags})`, status: "fail", note: `${i.manifest.name} allows ${maxTags}` }
      : n < adv ? { label: `Hashtags: ${n} (${adv} advised)`, status: "warn", note: `Add ${adv - n} more for better reach`, fix: "tags", fixLabel: `Add ${adv - n}` }
        : n > adv * 2 ? { label: `Hashtags: ${n} (${adv} advised)`, status: "warn", note: "Too many can look like spam" }
          : { label: `Hashtags: ${n} (${adv} advised)`, status: "pass" },
  );
  return out;
}

/** (BT1) The price line of a software business's plan or feature: its price is optional, so a caption without one is
 *  fine; an amount that isn't the plan's fails (with nothing to put in its place when the plan has none). */
function planPriceLine(p: NonNullable<GateInput["product"]>, amounts: number[], region: GateInput["region"]): GateCheck {
  const say = (n: number) => formatMoney(n, region);
  if (p.priceKnown === false) {
    const label = "Only prices you set";
    return amounts.length ? { label, status: "fail", note: `The caption says ${say(amounts[0])}, but this plan or feature has no price. Remove it, or type the price in the plan.` } : { label, status: "pass" };
  }
  const label = `Price matches the plan (${priceText(p, region, "software")})`;
  const wrong = amounts.find((a) => a !== p.price);
  if (wrong == null) return { label, status: "pass" };
  return { label, status: "fail", note: `The caption says ${say(wrong)}`, ...(p.price > 0 ? { fix: "price" as const, fixLabel: `Use ${say(p.price)}` } : {}) };
}

/** (I1) The photo lines of a post that uses the owner's own photos: nothing for a text post; "Your photo is added"
 *  (fix `media`) when a photo post has none; else every photo's checks for this platform and, for a carousel, the count. */
function ownPhotoLines(i: GateInput): GateCheck[] {
  const format = i.format ?? "image";
  if (format === "text") return [];
  const photos = i.photos ?? [];
  const name = i.manifest.name;
  if (!photos.length) {
    const what = format === "story" ? "Your photo or video is added" : format === "carousel" ? "Your photos are added" : "Your photo is added";
    const why = i.manifest.text.textOnlyPosts && i.manifest.formats.includes("text") ? "Add your photo, or approve the post without one: it then goes to " + name + " as a text post." : `${name} needs a photo or video. Add your photo, or take ${name} off this post.`;
    return [{ label: what, status: "fail", note: why, fix: "media" }];
  }
  const out: GateCheck[] = [];
  // a photo a platform refuses never stops "Send for approval" (fix `media`): the approver sees the warning and replaces
  // the photo or takes the platform off; it fails that platform's check before publishing
  photos.forEach((p, n) => out.push(...ownPhotoChecks(i.manifest, format, p, { n: n + 1, of: photos.length }).map((c): GateCheck => (c.status === "fail" ? { ...c, fix: "media" } : c))));
  if (format === "carousel") {
    const min = Math.max(carouselMin([i.manifest]), i.manifest.media.carousel?.min ?? 2);
    const max = i.manifest.media.carousel?.max ?? 10;
    if (photos.length < min) out.push({ label: `Carousel has ${min} photos or more`, status: "fail", note: `A carousel on ${name} needs ${min}–${max} photos; this one has ${photos.length}. Add more photos, or post it as one photo.`, fix: "media" });
    else if (photos.length > max) out.push({ label: `Carousel has ${max} photos or fewer`, status: "fail", note: `A carousel on ${name} takes up to ${max} photos; this one has ${photos.length}.` });
  }
  return out;
}

export function qualityScore(checks: QualityCheck[]): number {
  const fails = checks.filter((c) => c.status === "fail").length;
  const warns = checks.filter((c) => c.status === "warn").length;
  return Math.max(40, Math.min(99, 100 - 7 * fails - 4 * warns - 4));
}

/** Removes the banned phrase that was found, tidying the spaces around it. */
export function removeBanned(text: string, hit: string): string {
  return text.replace(hit, "").replace(/\s{2,}/g, " ").replace(/\s+([,.!?])/g, "$1").trim();
}

/** Puts `price` (already formatted) in place of every amount written in the workspace currency. */
export function replacePrices(text: string, region: { currency: string; locale: string }, price: string): string {
  return text.replace(priceRegex(region).re, price);
}
