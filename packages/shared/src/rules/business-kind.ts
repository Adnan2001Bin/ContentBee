/* What a business sells, by its business type (BT1): the one place the web, the API, the mock and the AI layer ask. The
   type names its kind in its own data (fixtures/onboarding.ts `productKind`, missing = goods) and everything that
   follows from the kind (words, product details, campaign types, planner ideas) is data too (fixtures/business-kinds.ts).
   Pure functions; nothing here names a business type. */
import { businessKinds, type BusinessKind } from "../fixtures/business-kinds";
import { onboarding } from "../fixtures/onboarding";
import type { BillingPeriod, LinkKind, Product, ProductKind } from "../types";
import { languages } from "../markets/languages";
import type { CampaignType } from "./campaign-plan";
import { formatMoney } from "./format";

export type { BusinessKind, KindWords } from "../fixtures/business-kinds";

/** What a business type sells; an unknown or missing type sells goods. */
export const productKindOf = (businessType: string | null | undefined): ProductKind => onboarding.starters.find((s) => s.id === businessType)?.productKind ?? "goods";

/** Everything that follows from a kind, and from what a business type sells. */
export const kindData = (kind: ProductKind): BusinessKind => businessKinds[kind];
export const businessKind = (businessType: string | null | undefined): BusinessKind => kindData(productKindOf(businessType));

/** Whether the business type sells software (plans and features instead of goods). */
export const isSoftware = (businessType: string | null | undefined): boolean => productKindOf(businessType) === "software";

/* ---------- campaign types ---------- */

/** The campaign types a business type can start, the default first. */
export const campaignTypesFor = (businessType: string | null | undefined): readonly CampaignType[] => businessKind(businessType).campaigns.types;

/** Why a campaign type can't be started by this business type, or null. Campaigns made before stay as they are. */
export function campaignTypeProblem(type: CampaignType, businessType: string | null | undefined): string | null {
  const types = campaignTypesFor(businessType);
  return types.includes(type) ? null : `“${type}” isn't a campaign type for your kind of business. Pick one of: ${types.join(", ")}.`;
}

/** A title from the data's template with the product's name. */
export const withProduct = (template: string, product: string) => template.replaceAll("{product}", product);

/** The rule planner's title for a week's post of a pillar about a product. */
export function pillarTitle(businessType: string | null | undefined, pillar: string, product: string): string {
  const t = businessKind(businessType).planner.titles[pillar];
  return t ? withProduct(t, product) : `${product}: ${pillar.toLowerCase()} post`;
}

/* ---------- plans and features ---------- */

/** How a price's billing period is shown next to it, in the interface language. */
export const BILLING_LABEL: Record<BillingPeriod, string> = { month: "Every month", year: "Every year" };
const PER: Record<BillingPeriod, string> = { month: "month", year: "year" };
/** What a plan's link opens, as the picker shows it, and the button people press there. */
export const LINK_LABEL: Record<LinkKind, string> = { signup: "Sign-up page", trial: "Free trial", demo: "Demo booking" };

/** A product's price as people read it: "$54", "$12 / month", "Free" (a plan that costs nothing), or "" when it has no
 *  price of its own. Goods read as before. */
export function priceText(p: Pick<Product, "price"> & Partial<Pick<Product, "priceKnown" | "billingPeriod">>, region: { currency: string; locale: string }, kind: ProductKind = "goods"): string {
  if (p.priceKnown === false) return "";
  if (kind === "software" && p.price === 0) return "Free";
  const money = formatMoney(p.price, region);
  return p.billingPeriod ? `${money} / ${PER[p.billingPeriod]}` : money;
}

/** The price a list, a card or a preview shows: where a price is optional, "" when there is none; else always the amount. */
export const shownPrice = (p: Parameters<typeof priceText>[0], region: { currency: string; locale: string }, kind: ProductKind): string => priceText(kindData(kind).product.price === "optional" ? p : { price: p.price }, region, kind);

/** The amount a software business's caption may write for a plan ("$12"; the billing period is said after it), or null
 *  when it has no price of its own or costs nothing. */
export const planMoney = (p: { price?: number | null; priceKnown?: boolean }, region: { currency: string; locale: string }): string | null => (p.price != null && p.price > 0 && p.priceKnown !== false ? formatMoney(p.price, region) : null);

/** The price a caption may write for a product, by what the business sells: a plan's with its billing period in the
 *  caption's language ("$12 per month"); a plan that is free or has no price of its own has none. Null: write no price. */
export function captionPrice(p: { price?: number | null; priceKnown?: boolean; billingPeriod?: BillingPeriod | null }, region: { currency: string; locale: string }, businessType: string | null | undefined, lang: string): string | null {
  if (!isSoftware(businessType)) return p.price != null && p.priceKnown !== false ? formatMoney(p.price, region) : null;
  const money = planMoney(p, region);
  const per = p.billingPeriod ? languages.facts(lang)?.software?.per[p.billingPeriod] : "";
  return money && per ? `${money} ${per}` : money;
}

/** A link as it is stored: "https://" added when the owner left it out; null when it isn't a web address. */
export function normalizeLink(raw: string): string | null {
  const t = raw.trim();
  if (!t || /\s/.test(t)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(t) && !/^[^/:]+\.[^/:]+:\d/.test(t) ? t : `https://${t}`;
  try {
    const u = new URL(withScheme);
    return (u.protocol === "https:" || u.protocol === "http:") && /^[^.\s]+(\.[^.\s]+)+$/.test(u.hostname) ? withScheme : null;
  } catch {
    return null;
  }
}

/** Why a link can't be saved, or null (an empty one is fine). */
export const linkProblem = (raw: string | null | undefined): string | null => (raw?.trim() && !normalizeLink(raw) ? "The link must be a web address, like https://yourapp.com/signup." : null);

/** What stops a product (or a change to one) from being saved, with its field, or null: a name, a price of 0 or more, and
 *  the fields of what the business sells. A shop's product has no billing period or sign-up link; a plan's or feature's
 *  link is a web address. The API and the mock use the same check. */
export function productSaveProblem(p: Partial<Pick<Product, "name" | "price" | "url" | "billingPeriod" | "linkKind">>, kind: ProductKind): { field: string; code: string; message: string } | null {
  const { words, product: item } = businessKinds[kind];
  if (p.name !== undefined && !p.name.trim()) return { field: "name", code: "required", message: words.item.nameError };
  if (p.price !== undefined && !(p.price >= 0)) return { field: "price", code: "min", message: "The price must be 0 or more." };
  if (!item.billing.length && p.billingPeriod) return { field: "billingPeriod", code: "kind", message: "A billing period is only for the plans of a software business." };
  if (!item.links.length && p.linkKind) return { field: "linkKind", code: "kind", message: "A sign-up, trial or demo link is only for the plans and features of a software business." };
  const link = item.links.length ? linkProblem(p.url) : null;
  return link ? { field: "url", code: "invalid", message: link } : null;
}

/** The fields a product is stored with, by what the business sells. A shop's come back as they were sent; a plan or
 *  feature keeps no stock, sizes or code, its link is a full web address, a typed price is a known one, and a billing
 *  period stays only with a price. `before`: the product being changed (its price and link decide what the change
 *  means). */
export function productFields<T extends Partial<Omit<Product, "images">>>(p: T, kind: ProductKind, before: Partial<Product> = {}): T {
  if (kind !== "software") return p;
  const known = p.price !== undefined && p.priceKnown === undefined ? { priceKnown: true } : {};
  return { ...p, ...known, sizes: "", stock: null, sku: "", ...(p.url !== undefined ? { url: normalizeLink(p.url) ?? "" } : {}), ...kindFields({ ...before, ...p, ...known }, kind) };
}

/** A plan's or feature's own fields as they are stored: a billing period only with a price above 0, a link kind only for
 *  software, and nothing a shop has (sizes, stock). Goods come back without any of them. */
export function kindFields(p: Partial<Pick<Product, "price" | "priceKnown" | "billingPeriod" | "linkKind">>, kind: ProductKind): { billingPeriod: BillingPeriod | null; linkKind: LinkKind | null } {
  if (kind !== "software") return { billingPeriod: null, linkKind: null };
  const priced = p.priceKnown !== false && (p.price ?? 0) > 0;
  return { billingPeriod: priced ? (p.billingPeriod ?? null) : null, linkKind: p.linkKind ?? null };
}
