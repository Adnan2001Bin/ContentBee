/* Business brain rules: brand kit words and colours, product stock, opening hours text. Shared by the page and its tests. */
import { businessKinds } from "../fixtures/business-kinds";
import type { OpeningHours, Product, ProductKind } from "../types";
import { linkProblem } from "./business-kind";

export const MAX_COLORS = 6;
export const MAX_TAGS = 30;
export const COLOR_ROLES = ["Main", "Background", "Text", "Accent"] as const;

export type TagKind = "banned" | "hashtags";

/** A hashtag always starts with "#". */
export function normalizeTag(kind: TagKind, raw: string): string {
  const v = raw.trim().replace(/\s+/g, " ");
  if (kind === "hashtags") return v && !v.startsWith("#") ? `#${v}` : v;
  return v;
}

/** Why a word or hashtag can't be added, or null when it can. */
export function tagError(kind: TagKind, raw: string, list: string[]): string | null {
  const v = normalizeTag(kind, raw);
  if (!v || v === "#") return "Type something first.";
  if (v.length > 40) return "Keep it under 40 characters.";
  if (list.some((t) => t.toLowerCase() === v.toLowerCase())) return "That's already in the list.";
  if (list.length >= MAX_TAGS) return `Up to ${MAX_TAGS} in this list.`;
  if (kind === "hashtags" && !/^#[\p{L}\p{N}_]+$/u.test(v)) return "Hashtags are one word: letters, numbers and _ only.";
  return null;
}

export const isHexColor = (c: string) => /^#[0-9a-f]{6}$/i.test(c);

/** Why a colour list can't be saved, or null when it can. */
export function colorsError(colors: string[]): string | null {
  if (!colors.length) return "Keep at least one colour.";
  if (colors.length > MAX_COLORS) return `Up to ${MAX_COLORS} colours.`;
  if (!colors.every(isHexColor)) return "Colours must look like #A1B2C3.";
  if (new Set(colors.map((c) => c.toUpperCase())).size !== colors.length) return "That colour is already in your kit.";
  return null;
}

/** Stock has three states: null = unknown (the owner hasn't said), a number above 0 = in stock, 0 = out of stock. */
export type StockLevel = "out" | "low" | "in" | "unknown";
export const LOW_STOCK = 10;
export function stockLevel(p: Pick<Product, "stock">): StockLevel {
  if (p.stock == null) return "unknown";
  return p.stock <= 0 ? "out" : p.stock < LOW_STOCK ? "low" : "in";
}

/** Only an explicit 0 is out of stock; unknown stock counts as available (DECISIONS 2026-12-15). */
export const isOutOfStock = (p: Pick<Product, "stock">) => p.stock != null && p.stock <= 0;

/** The AI may plan and write posts about a product unless it is out of stock (an explicit 0) or not promoted. */
export const promotable = (p: Pick<Product, "stock" | "promote">) => !isOutOfStock(p) && p.promote !== false;

/** "Mon–Sat 10:00–19:00, Sun 12:00–17:00" (closed days left out). */
export function hoursText(rows: OpeningHours[]): string {
  return rows.filter((r) => r.isOpen).map((r) => `${r.label} ${r.open}–${r.close}`).join(", ");
}

/** Why a product can't be saved, or null. `kind` (BT1): what the business sells; a software plan or feature needs no
 *  price (`price` null = it has none), has no stock, and its link must be a web address. */
export function productError(p: { name: string; price: number | null; stock: number | null; url?: string | null }, kind: ProductKind = "goods"): string | null {
  const { words, product: item } = businessKinds[kind];
  if (!p.name.trim()) return words.item.nameError;
  if (item.price === "required" && (p.price == null || Number.isNaN(p.price))) return "Please type the price. We never guess it.";
  if (p.price != null && Number.isNaN(p.price)) return "The price must be a number (or empty).";
  if (p.price != null && p.price < 0) return "The price must be 0 or more.";
  if (item.stock && p.stock != null && (!Number.isInteger(p.stock) || p.stock < 0)) return "Stock must be a whole number, 0 or more (or empty when you don't count it).";
  return item.links.length ? linkProblem(p.url) : null;
}
