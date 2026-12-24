/* The facts the text engine and the quality gate read about one post (A2/A3): the post, its product and campaign, the
   brain block; and how an AI failure maps to the simple version's reason. Read inside withWorkspace. */
import { campaignsRepo, learningRepo, mediaRepo, postsRepo, productsRepo, trendsRepo, workspacesRepo, type ScopedTx } from "@contentbee/db";
import { hookCharsOf, localTags, localWords, tagStats } from "@contentbee/shared/rules/playbook";
import { captionLessons, hookExperiment } from "@contentbee/shared/rules/learning";
import type { PostPlan } from "@contentbee/shared/rules/strategy";
import { markets } from "@contentbee/shared/markets/registry";
import { dayKey } from "@contentbee/shared/rules/format";
import { regionOfStored } from "@contentbee/shared/rules/region-guess";
import { offSeasonWords } from "@contentbee/shared/rules/research";
import { registry } from "@contentbee/shared/platforms/registry";
import type { Format, PlatformId } from "@contentbee/shared/platforms/types";
import { otherProductWords, postLink, type AiFallback } from "@contentbee/shared/rules/captions";
import type { CapScope } from "@contentbee/shared/rules/ai";
import type { BillingPeriod, Giveaway, LinkKind, PostStatus } from "@contentbee/shared/types";
import { isSoftware } from "@contentbee/shared/rules/business-kind";
import { giveawaySet, type BusinessWords } from "@contentbee/shared/rules/facts";
import { tagInSeason, type PostFacts, type TextProduct } from "./agents/text";
import { loadBrain, type BrainData } from "./brain";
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
  ...(p.billingPeriod ? { billingPeriod: p.billingPeriod as BillingPeriod } : {}),
  ...(p.linkKind ? { linkKind: p.linkKind as LinkKind } : {}),
});

/** (BT1) The business as the software rules read it, or null for a business that sells goods (its posts stay as they
 *  were). */
export const softwareBusiness = (d: Pick<BrainData, "category" | "name" | "about" | "ctas" | "website">): BusinessWords | null => (isSoftware(d.category) ? { category: d.category, name: d.name, about: d.about, ctas: d.ctas, website: d.website } : null);

/** The post's facts and the brain block, read inside the workspace. */
export async function loadPostFacts(s: ScopedTx, postId: string, now: Date = new Date()): Promise<{ facts: PostFacts; brain: string; status: PostStatus; version: number; ownVideo: OwnVideoRef | null }> {
  const r = await postsRepo.get(s, postId);
  if (!r) throw new PostTextError("That post no longer exists.");
  const brain = await loadBrain(s);
  const d = brain.data;
  const product = r.productId ? await productsRepo.get(s, r.productId) : null;
  const campaign = r.campaignId ? await campaignsRepo.get(s, r.campaignId) : null;
  // (BT1) a business that sells software: its own words, its plan's link and the campaign's last day
  const business = softwareBusiness(d);
  const langs = [...new Set([d.defaultLanguage, ...d.captionLanguages].filter(Boolean))];
  const enabled = enabledIds();
  // (A5 fix) The post's season: brand hashtags about another season (or only out-of-season products) are left out.
  const w = await workspacesRepo.getCurrent(s);
  const region = w ? regionOfStored(w, markets.regions()) : null;
  const seasons = region ? markets.seasonsFor(region.country) : null;
  const date = region ? dayKey(r.scheduledAt ?? new Date(), region.timezone) : null;
  const all = await productsRepo.list(s);
  const season = date && seasons ? { date, seasons, offWords: [...offSeasonWords(all.map((p) => ({ name: p.name, tags: p.tags, category: p.category })), date, seasons)] } : null;
  // (A6 fix) Hashtags must fit the post's own product. (BT1) Not for software: a plan holds the other features too.
  const others = product && !business ? otherProductWords({ name: product.name, tags: product.tags, category: product.category, description: product.description, color: product.colorName ?? "" }, all.filter((p) => p.id !== product.id), r.title) : [];
  const fits = tagInSeason({ season });
  // (V1) the owner's own video on the post: its cover (the upload's thumbnail) for the writer to look at
  const clip = ((await postsRepo.media(s, [postId])).get(postId) ?? []).find((m) => m.kind === "video" && m.status === "ready");
  const cover = clip ? await mediaRepo.derived(s, clip.id, "thumb") : null;
  // (A9) active caption lessons (an undone one is never sent) and the week's hook experiment on this post
  const lessons = captionLessons((await learningRepo.listLessons(s)).map((l) => ({ undone: l.undone, area: l.area as "caption", text: l.text })));
  const experiment = hookExperiment((r.plan as PostPlan | null)?.experiment ?? null);
  // (R4) a post the reach playbook planned: the fold for its first line and the hashtag mix's inputs
  const platforms = r.versions.map((v) => v.platform as PlatformId).filter((p) => enabled.has(p));
  const playbook = (r.plan as PostPlan | null)?.playbook ? await playbookWriting(s, platforms, now, { city: d.city, country: region ? countryName(region.country, d.locale) : "", category: d.category, lang: d.defaultLanguage, online: !!business }) : null;
  return {
    facts: {
      title: r.title,
      format: r.format as Format,
      pillar: r.pillar,
      brief: "",
      campaign: campaign ? { name: campaign.name, goal: campaign.goal, step: r.step, ...(business ? { endsOn: campaign.endDate } : {}) } : null,
      product: product ? toTextProduct(product) : null,
      ...(business ? { business, link: postLink(product, d.website) } : {}),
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
      ...(lessons.length ? { lessons } : {}),
      ...(experiment ? { experiment } : {}),
      ...(playbook ? { playbook } : {}),
    },
    brain: brain.text,
    status: r.status as PostStatus,
    version: r.version,
    ownVideo: clip ? { seconds: clip.durationMs != null ? clip.durationMs / 1000 : null, coverKey: cover?.storageKey ?? null, coverMime: cover?.mime ?? null } : null,
  };
}

/** The country's name in the business's locale ("Portugal"), for local words (never a hard-coded list). */
const countryName = (code: string, locale: string) => {
  try {
    return new Intl.DisplayNames([locale || "en"], { type: "region" }).of(code) ?? "";
  } catch {
    return "";
  }
};

/** (R4) The playbook's writing inputs: the tightest fold of the post's platforms, the owner's niche hashtags, local tags
 *  from the workspace's city and kind of business, and what this week's platform signals say about each hashtag.
 *  `online` (BT1): software is used everywhere, so its city makes no hashtags. */
export async function playbookWriting(s: ScopedTx, platforms: PlatformId[], now: Date, o: { city: string; country: string; category: string; lang: string; online?: boolean }): Promise<NonNullable<PostFacts["playbook"]>> {
  const picks = (await trendsRepo.settings(s)).picks.hashtags;
  const week = await trendsRepo.weekSignals(s, now);
  const region = { city: o.city, country: o.country };
  return {
    hookChars: Math.min(...(platforms.length ? platforms : ["instagram" as PlatformId]).map(hookCharsOf)),
    picks,
    local: o.online ? [] : localTags(region, o.category),
    localWords: localWords(region),
    stats: [...tagStats(week.rows, week.groups)],
    signals: week.rows.length > 0,
    lang: o.lang,
  };
}

/** (V1) Where the post's own video's cover is stored (read by the caller with the object store). */
export type OwnVideoRef = { seconds: number | null; coverKey: string | null; coverMime: string | null };

/** The frames the writer sees for the owner's video: its cover (cheap: one small image). Missing store or file: none. */
export async function ownVideoFrames(ref: OwnVideoRef | null, store: { get(key: string): Promise<Buffer | null> } | null | undefined): Promise<PostFacts["ownVideo"]> {
  if (!ref) return null;
  const mime = ref.coverMime === "image/jpeg" || ref.coverMime === "image/png" || ref.coverMime === "image/webp" ? ref.coverMime : null;
  const data = ref.coverKey && mime && store ? await store.get(ref.coverKey).catch(() => null) : null;
  return { seconds: ref.seconds, frames: data && mime ? [{ mime, data }] : [] };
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

