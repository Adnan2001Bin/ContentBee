/* The business brain block (specs/ai/architecture.md §1, §4, §6): what the AI knows about one business, rendered
   deterministically (sorted, no timestamps, no ids) so a provider's prompt cache hits while the brain version stays
   the same. Built inside withWorkspace, so it only ever holds that workspace's data, and only what tasks need:
   no member names or emails, tokens or payment data. Prices are written by code with Intl in the workspace currency;
   a price the owner never typed is marked as unknown so the AI never states one. */
import { aiRepo, productsRepo, workspacesRepo, type ScopedTx } from "@contentbee/db";
import { languages } from "@contentbee/shared/markets/languages";
import { isSoftware } from "@contentbee/shared/rules/business-kind";
import { formatMoney } from "@contentbee/shared/rules/format";
import { hoursText } from "@contentbee/shared/rules/brand-kit";
import type { BillingPeriod, LinkKind, OpeningHours } from "@contentbee/shared/types";
import { linkOpens, softwareInvite } from "./prompts/software";

/** `stock`: null = the owner hasn't said (may be promoted), 0 = out of stock, above 0 = in stock. (BT1) `billingPeriod`,
 *  `linkKind`, `url`: a software business's plan or feature (how its price is billed, what its link opens, the link). */
export type BrainProduct = { name: string; category: string; price: number | null; stock: number | null; sizes: string; tags: string[]; description: string; promote: boolean; billingPeriod?: BillingPeriod | null; linkKind?: LinkKind | null; url?: string };
export type BrainData = {
  name: string;
  category: string;
  about: string;
  audience: string;
  city: string;
  country: string;
  /** How customers buy, as the owner set it in the business brain (e.g. delivery options, store pickup). */
  delivery: string[];
  ordersByInbox: boolean;
  website: string;
  /** Opening hours as one line ("" when none are set). */
  hours: string;
  currency: string;
  locale: string;
  captionLanguages: string[];
  defaultLanguage: string;
  tone: string;
  hashtags: string[];
  ctas: string[];
  banned: string[];
  products: BrainProduct[];
};

const langName = (code: string) => (languages.has(code) ? `${languages.get(code).name} (${languages.get(code).native}, ${code})` : code);
const line = (label: string, v: string) => (v.trim() ? `${label}: ${v.trim()}` : "");

/** (BT1) The brain block of a business that sells software: its plans and features with their prices (and how they are
 *  billed) and what their links open, and how people start; nothing a shop has (stock, sizes, a visit, delivery). */
function renderSoftwareBrain(d: BrainData): string {
  const money = (n: number) => formatMoney(n, { currency: d.currency, locale: d.locale });
  const plans = [...d.products]
    .sort((a, b) => a.name.localeCompare(b.name, "en") || a.category.localeCompare(b.category, "en"))
    .map((p) => {
      const facts = [
        p.category && `type ${p.category}`,
        p.price == null ? "no price of its own (never mention a price)" : p.price === 0 ? "free" : `price ${money(p.price)}${p.billingPeriod ? ` per ${p.billingPeriod}` : ""}`,
        p.linkKind && `its link opens ${linkOpens({ link: p.url ?? "", linkKind: p.linkKind })}`,
        p.tags.length && `tags ${[...p.tags].sort().join(", ")}`,
      ].filter(Boolean);
      return `- ${p.name}: ${facts.join("; ")}${p.description ? `. ${p.description.trim()}` : ""}`;
    });
  const starts = [...new Set(d.products.map((p) => p.linkKind).filter((k): k is LinkKind => !!k))].sort().map((k) => softwareInvite({ linkKind: k }).replace("invite people to ", ""));
  return [
    "<business_brain>",
    line("Business", d.name),
    "Sells: software (an app or an online service): plans and features, online only",
    line("About", d.about),
    line("Customers", d.audience),
    line("Location", [d.city, d.country].filter(Boolean).join(", ")),
    line("Website", d.website),
    line("Support hours", d.hours),
    line("How people start", `online: ${starts.length ? starts.join(", or ") : "sign up"} (never claim a shop, a visit, stock, delivery or a pickup)`),
    line("Currency", d.currency),
    line("Caption languages", d.captionLanguages.map(langName).join("; ")),
    line("Default language", langName(d.defaultLanguage)),
    line("Tone of voice", d.tone),
    line("Brand hashtags", [...d.hashtags].sort().join(" ")),
    line("Calls to action", [...d.ctas].sort().join(" | ")),
    line("Never say", [...d.banned].sort().join(", ")),
    plans.length ? `Plans and features (the only facts about them; prices and trials come only from here):\n${plans.join("\n")}` : "Plans and features: none yet",
    "</business_brain>",
  ]
    .filter(Boolean)
    .join("\n");
}

/** The text of the brain block. Same data → same text, byte for byte. */
export function renderBrain(d: BrainData): string {
  if (isSoftware(d.category)) return renderSoftwareBrain(d);
  const money = (n: number) => formatMoney(n, { currency: d.currency, locale: d.locale });
  const products = [...d.products]
    .sort((a, b) => a.name.localeCompare(b.name, "en") || a.category.localeCompare(b.category, "en"))
    .map((p) => {
      const facts = [
        p.category && `category ${p.category}`,
        p.price == null ? "price not set (never mention a price)" : `price ${money(p.price)}`,
        p.stock == null ? "stock not given (may be promoted; never mention a quantity)" : p.stock > 0 ? "in stock" : "out of stock (do not promote)",
        p.sizes && `sizes ${p.sizes}`,
        p.tags.length && `tags ${[...p.tags].sort().join(", ")}`,
      ].filter(Boolean);
      return `- ${p.name}: ${facts.join("; ")}${p.description ? `. ${p.description.trim()}` : ""}`;
    });
  return [
    "<business_brain>",
    line("Business", d.name),
    line("Sells", d.category),
    line("About", d.about),
    line("Customers", d.audience),
    line("Location", [d.city, d.country].filter(Boolean).join(", ")),
    line("Website", d.website),
    line("Opening hours", d.hours),
    // How customers can buy: only what the owner set. Without it the AI must not claim a shop, a visit or a pickup.
    d.delivery.length || d.ordersByInbox
      ? line("How customers buy", [...d.delivery].sort().concat(d.ordersByInbox ? ["orders by message"] : []).join(", "))
      : "How customers buy: not given (never claim a physical shop, a visit, trying on in person or a pickup)",
    line("Currency", d.currency),
    line("Caption languages", d.captionLanguages.map(langName).join("; ")),
    line("Default language", langName(d.defaultLanguage)),
    line("Tone of voice", d.tone),
    line("Brand hashtags", [...d.hashtags].sort().join(" ")),
    line("Calls to action", [...d.ctas].sort().join(" | ")),
    line("Never say", [...d.banned].sort().join(", ")),
    products.length ? `Products (the only facts about products; prices, sizes and stock come only from here):\n${products.join("\n")}` : "Products: none yet",
    "</business_brain>",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Reads the brain of the current workspace. */
export async function loadBrain(s: ScopedTx): Promise<{ data: BrainData; text: string; version: number }> {
  const w = await workspacesRepo.getCurrent(s);
  const kit = await workspacesRepo.brandKit(s);
  const rows = await productsRepo.list(s);
  const data: BrainData = {
    name: w?.name ?? "",
    category: w?.category ?? "",
    about: w?.about ?? "",
    audience: w?.audience ?? "",
    city: w?.city ?? "",
    country: w?.regionCountry ?? "",
    delivery: w?.delivery ?? [],
    ordersByInbox: w?.ordersByInbox ?? false,
    website: w?.website ?? "",
    hours: hoursText(Array.isArray(w?.openingHours) ? (w.openingHours as OpeningHours[]) : []),
    currency: w?.currency ?? "USD",
    locale: w?.locale ?? "en-US",
    captionLanguages: w?.captionLanguages ?? [],
    defaultLanguage: w?.defaultLanguage ?? w?.captionLanguages?.[0] ?? "en",
    tone: kit?.tone ?? "",
    hashtags: kit?.hashtags ?? [],
    ctas: kit?.ctas ?? [],
    banned: kit?.banned ?? [],
    products: rows.map((p) => ({ name: p.name, category: p.category, price: p.priceKnown && p.price != null ? Number(p.price) : null, stock: p.stock, sizes: p.sizes, tags: p.tags, description: p.description, promote: p.promote, billingPeriod: p.billingPeriod as BillingPeriod | null, linkKind: p.linkKind as LinkKind | null, url: p.url })),
  };
  return { data, text: renderBrain(data), version: await aiRepo.brainVersion(s) };
}
