/* The facts the text engine and the quality gate read about one post (A2/A3): the post, its product and campaign, the
   brain block; and how an AI failure maps to the simple version's reason. Read inside withWorkspace. */
import { campaignsRepo, postsRepo, productsRepo, workspacesRepo, type ScopedTx } from "@contentbee/db";
import { markets } from "@contentbee/shared/markets/registry";
import { dayKey } from "@contentbee/shared/rules/format";
import { regionOfStored } from "@contentbee/shared/rules/region-guess";
import { offSeasonWords } from "@contentbee/shared/rules/research";
import { registry } from "@contentbee/shared/platforms/registry";
import type { Format, PlatformId } from "@contentbee/shared/platforms/types";
import { otherProductWords, type AiFallback } from "@contentbee/shared/rules/captions";
import type { CapScope } from "@contentbee/shared/rules/ai";
import type { Giveaway, PostStatus } from "@contentbee/shared/types";
import { giveawaySet } from "@contentbee/shared/rules/facts";
import { tagInSeason, type PostFacts, type TextProduct } from "./agents/text";
import { loadBrain } from "./brain";
import { AiError } from "./types";

export class PostTextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PostTextError";
  }
}

const enabledIds = () => new Set(registry.enabled().map((m) => m.id));

export const toTextProduct = (p: productsRepo.ProductRow): TextProduct => ({
  name: p.name,
  names: (p.names ?? {}) as Record<string, string>,
  category: p.category,
  price: p.priceKnown && p.price != null ? Number(p.price) : null,
  sizes: p.sizes,
  color: p.colorName?.trim() || (p.color && !p.color.startsWith("#") ? p.color : ""),
  tags: p.tags,
  description: p.description,
  stock: p.stock,
});

/** The post's facts and the brain block, read inside the workspace. */
export async function loadPostFacts(s: ScopedTx, postId: string): Promise<{ facts: PostFacts; brain: string; status: PostStatus; version: number }> {
  const r = await postsRepo.get(s, postId);
  if (!r) throw new PostTextError("That post no longer exists.");
  const brain = await loadBrain(s);
  const d = brain.data;
  const product = r.productId ? await productsRepo.get(s, r.productId) : null;
  const campaign = r.campaignId ? await campaignsRepo.get(s, r.campaignId) : null;
  const langs = [...new Set([d.defaultLanguage, ...d.captionLanguages].filter(Boolean))];
  const enabled = enabledIds();
  // (A5 fix) The post's season: brand hashtags about another season (or only out-of-season products) are left out.
  const w = await workspacesRepo.getCurrent(s);
  const region = w ? regionOfStored(w, markets.regions()) : null;
  const seasons = region ? markets.seasonsFor(region.country) : null;
  const date = region ? dayKey(r.scheduledAt ?? new Date(), region.timezone) : null;
  const all = await productsRepo.list(s);
  const season = date && seasons ? { date, seasons, offWords: [...offSeasonWords(all.map((p) => ({ name: p.name, tags: p.tags, category: p.category })), date, seasons)] } : null;
  // (A6 fix) Hashtags must fit the post's own product.
  const others = product ? otherProductWords({ name: product.name, tags: product.tags, category: product.category, description: product.description, color: product.colorName ?? "" }, all.filter((p) => p.id !== product.id), r.title) : [];
  const fits = tagInSeason({ season });
  return {
    facts: {
      title: r.title,
      format: r.format as Format,
      pillar: r.pillar,
      brief: "",
      campaign: campaign ? { name: campaign.name, goal: campaign.goal, step: r.step } : null,
      product: product ? toTextProduct(product) : null,
      region: { currency: d.currency, locale: d.locale },
      banned: d.banned,
      brandHashtags: d.hashtags.filter(fits),
      season,
      otherProductWords: others,
      cta: d.ctas[0] ?? "",
      ctas: d.ctas,
      audience: d.audience,
      giveaway: giveawaySet(r.giveaway as Giveaway | null) ? (r.giveaway as Giveaway) : null,
      languages: langs,
      platforms: r.versions.map((v) => v.platform as PlatformId).filter((p) => enabled.has(p)),
    },
    brain: brain.text,
    status: r.status as PostStatus,
    version: r.version,
  };
}

/** With a reached cap: which one (the meter puts the scope in the error's detail). */
export function capScopeOf(e: unknown): CapScope | null {
  return e instanceof AiError && e.kind === "cap" && (e.opts.detail === "day" || e.opts.detail === "month" || e.opts.detail === "global") ? e.opts.detail : null;
}

/** Which failures fall back to the simple version (the job still ends "done" with the reason shown). */
export function fallbackFor(e: unknown): AiFallback | null {
  if (!(e instanceof AiError)) return null;
  if (e.kind === "cap") return "cap";
  if (e.kind === "refused") return "refused";
  if (e.kind === "unavailable") return "unavailable";
  if (e.kind === "schema" || e.kind === "truncated") return "failed";
  return null;
}

