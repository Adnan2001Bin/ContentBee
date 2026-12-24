/* Product rules for onboarding: what the AI may suggest from a photo, the review status of each product,
   and the structured record the content and image agents read. Pure functions, shared by the step and its tests. */
import { businessKinds } from "../fixtures/business-kinds";
import type { ProductKind } from "../types";
import { distance, normalizeHex } from "./brand-colors";
import { linkProblem } from "./business-kind";
import { MEDIA_RULES, mediaError } from "./media";

export type ProductStatus = "analyzing" | "ready" | "attention" | "manual";
export const STATUS_LABEL: Record<ProductStatus, string> = { analyzing: "Analysing", ready: "Ready for review", attention: "Needs attention", manual: "Manual entry" };
export type Availability = "" | "in" | "low" | "out" | "made";
export const AVAILABILITY: { value: Availability; label: string }[] = [
  { value: "", label: "Not set" },
  { value: "in", label: "In stock" },
  { value: "low", label: "Low stock" },
  { value: "out", label: "Out of stock" },
  { value: "made", label: "Made to order" },
];

export const MAX_BATCH = 10;
export const MAX_IMAGES = 8;
export const PHOTO_TYPES: Record<string, string> = { "image/jpeg": "JPG", "image/png": "PNG", "image/webp": "WebP" };
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

/** Why a photo can't be used, or null. */
export function photoError(file: { type: string; size: number }): string | null {
  if (!PHOTO_TYPES[file.type]) return "Use a JPG, PNG or WebP photo.";
  if (file.size > MAX_PHOTO_BYTES) return "This photo is over 10 MB.";
  return null;
}

/** (BT1) The files that may show a product of this kind: photos, and a short video where the kind takes one. */
export const fileTypes = (kind: ProductKind = "goods"): string[] => [...Object.keys(PHOTO_TYPES), ...(businessKinds[kind].product.video ? MEDIA_RULES.video.mimes : [])];
export const isVideoFile = (file: { type: string }) => file.type.startsWith("video/");

/** (BT1) Why a file can't show a product of this kind, or null. */
export function fileError(file: { type: string; size: number }, kind: ProductKind = "goods"): string | null {
  if (!businessKinds[kind].product.video) return photoError(file);
  if (isVideoFile(file)) return mediaError("video", file);
  return PHOTO_TYPES[file.type] ? photoError(file)?.replace("photo", "picture") ?? null : "Use a JPG, PNG or WebP picture, or an MP4, MOV or WebM video.";
}

/** What the AI suggested from the photos. Prices, stock, sizes and SKUs are never in here. */
export type ProductAi = { type: string; colorName: string; material: string | null; fields: string[] };

/** The fields the AI actually filled from a photo: only the ones it returned a value for, and (when merging into a
 *  product the owner is filling in) only the ones the owner hadn't filled already. The "AI" badge shows on these. */
export function aiFilledFields(found: { name: string; category: string; description: string; tags: string[] }, had?: { name: string; category: string; description: string; tags: string[] }): string[] {
  const filled = (v: string | string[]) => (Array.isArray(v) ? v.length > 0 : !!v.trim());
  return (["name", "category", "description", "tags"] as const).filter((k) => filled(found[k]) && !(had && filled(had[k])));
}

type StatusInput = { name: string; price: number | null; url?: string; analyzing?: boolean; source?: "ai" | "manual"; ai?: ProductAi | null };
/** (BT1) A software plan or feature needs no price of its own; its link, when it has one, must be a web address. */
const needsPrice = (kind: ProductKind) => businessKinds[kind].product.price === "required";
const badLink = (p: StatusInput, kind: ProductKind) => businessKinds[kind].product.links.length > 0 && !!linkProblem(p.url);

export function productStatus(p: StatusInput, kind: ProductKind = "goods"): ProductStatus {
  if (p.analyzing) return "analyzing";
  if (!p.name.trim() || (p.price == null && needsPrice(kind)) || badLink(p, kind)) return "attention";
  return p.source === "manual" && !p.ai ? "manual" : "ready";
}

/** What still needs the owner, in plain words ("" when nothing). */
export function missingText(p: StatusInput, kind: ProductKind = "goods"): string {
  const miss = [!p.name.trim() && "a name", p.price == null && needsPrice(kind) && "a price"].filter(Boolean);
  return miss.length ? `Add ${miss.join(" and ")}` : badLink(p, kind) ? "Check the link" : "";
}

const NAMED: [string, string][] = [
  ["Black", "#1C1C1E"], ["Charcoal", "#3A3A40"], ["Grey", "#8E8E93"], ["White", "#F7F7F5"], ["Cream", "#F3E9D2"], ["Beige", "#D8C3A5"],
  ["Brown", "#7B4B2A"], ["Red", "#C62828"], ["Coral", "#F2795B"], ["Orange", "#F28C28"], ["Yellow", "#F2C230"], ["Gold", "#D4A72C"],
  ["Olive", "#7A7A35"], ["Green", "#3E9B4F"], ["Mint", "#9ED9C4"], ["Teal", "#13827B"], ["Turquoise", "#3CC4C9"], ["Light blue", "#9CC7EB"],
  ["Blue", "#2F6FD0"], ["Navy", "#1D2F57"], ["Purple", "#7A4FD0"], ["Lilac", "#C3A8E6"], ["Pink", "#E98BB0"], ["Rose", "#C2477A"], ["Burgundy", "#7A1F3D"],
];

/** The nearest everyday colour name for a HEX value. */
export function colorName(hex: string): string {
  const h = normalizeHex(hex);
  if (!h) return "";
  return NAMED.reduce((best, cur) => (distance(h, cur[1]) < distance(h, best[1]) ? cur : best))[0];
}

const MATERIALS = ["cotton", "linen", "silk", "wool", "denim", "leather", "knit", "ceramic", "wood", "glass", "steel"];

/** A material only when the name or tags make it likely, always marked as uncertain. */
export function materialGuess(name: string, tags: string[]): string | null {
  const words = `${name} ${tags.join(" ")}`.toLowerCase();
  const m = MATERIALS.find((x) => words.includes(x));
  return m ? `Possibly ${m}` : null;
}

/** "Breezy Cotton Tunic" → "Tunic". */
export const productType = (name: string) => name.trim().split(/\s+/).pop() ?? "";

/** A short, honest description: only what can be seen in the photo. */
export function describe(name: string, colour: string, material: string | null): string {
  const type = productType(name).toLowerCase();
  const what = [colour.toLowerCase(), type].filter(Boolean).join(" ");
  return `${what.charAt(0).toUpperCase()}${what.slice(1)}${material ? `, ${material.toLowerCase()}` : ""}. Check the details and add anything the photo can't show.`;
}

/** The main colour of a product photo: the most common colour that isn't the white or grey backdrop. */
export function productColor(colors: string[]): string | null {
  const backdrop = (h: string) => distance(h, "#FFFFFF") < 8 || distance(h, "#F2F2F2") < 6;
  return colors.find((c) => !backdrop(c)) ?? colors[0] ?? null;
}

/** The record the content agent and image agent read (images are the references to keep the product's real look). */
export type ProductRecord = {
  name: string; category: string; description: string; price: number | null; currency: string;
  sizes: string[]; colors: string[]; availability: Availability; url: string; sku: string; tags: string[]; images: string[];
};
export const splitList = (s: string) => s.split(/[,;/]/).map((x) => x.trim()).filter(Boolean);
