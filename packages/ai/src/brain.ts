/* The business brain block (specs/ai/architecture.md §1, §4, §6): what the AI knows about one business, rendered
   deterministically (sorted, no timestamps, no ids) so a provider's prompt cache hits while the brain version stays
   the same. Built inside withWorkspace, so it only ever holds that workspace's data, and only what tasks need:
   no member names or emails, tokens or payment data. Prices are written by code with Intl in the workspace currency;
   a price the owner never typed is marked as unknown so the AI never states one. */
import { aiRepo, productsRepo, workspacesRepo, type ScopedTx } from "@contentbee/db";
import { languages } from "@contentbee/shared/markets/languages";
import { formatMoney } from "@contentbee/shared/rules/format";

export type BrainProduct = { name: string; category: string; price: number | null; stock: number; sizes: string; tags: string[]; description: string; promote: boolean };
export type BrainData = {
  name: string;
  category: string;
  about: string;
  audience: string;
  city: string;
  country: string;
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

/** The text of the brain block. Same data → same text, byte for byte. */
export function renderBrain(d: BrainData): string {
  const money = (n: number) => formatMoney(n, { currency: d.currency, locale: d.locale });
  const products = [...d.products]
    .sort((a, b) => a.name.localeCompare(b.name, "en") || a.category.localeCompare(b.category, "en"))
    .map((p) => {
      const facts = [
        p.category && `category ${p.category}`,
        p.price == null ? "price not set (never mention a price)" : `price ${money(p.price)}`,
        p.stock > 0 ? "in stock" : "out of stock (do not promote)",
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
    currency: w?.currency ?? "USD",
    locale: w?.locale ?? "en-US",
    captionLanguages: w?.captionLanguages ?? [],
    defaultLanguage: w?.defaultLanguage ?? w?.captionLanguages?.[0] ?? "en",
    tone: kit?.tone ?? "",
    hashtags: kit?.hashtags ?? [],
    ctas: kit?.ctas ?? [],
    banned: kit?.banned ?? [],
    products: rows.map((p) => ({ name: p.name, category: p.category, price: p.priceKnown && p.price != null ? Number(p.price) : null, stock: p.stock, sizes: p.sizes, tags: p.tags, description: p.description, promote: p.promote })),
  };
  return { data, text: renderBrain(data), version: await aiRepo.brainVersion(s) };
}
