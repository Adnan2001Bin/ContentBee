/* Onboarding content and stand-in AI, shared by the mock and the API (B4) so both give the same answers:
   business-type starters with their example products, tone samples, photo reading (never a price, stock, size or SKU),
   the first week's plan and what "finish" writes into the workspace. Pure: no I/O, the caller passes the data. */
import * as F from "../fixtures";
import type { WorkspaceRegion } from "../markets/types";
import type { Format, PlatformId } from "../platforms/types";
import { registry } from "../platforms/registry";
import { languages } from "../markets/languages";
import { primaryOf, type ColorRole } from "./brand-colors";
import { businessKind, kindFields, normalizeLink, pillarTitle, planMoney, productKindOf, withProduct } from "./business-kind";
import { softwareCtas } from "./captions";
import { formatMoney } from "./format";
import { aboutText, audienceText, initialsOf } from "./onboarding";
import { aiFilledFields, colorName, describe, materialGuess, productType, type ProductAi } from "./product-ai";
import { plannable, saysTrial, shopWordIn, softwareFacts } from "./facts";
import { markets } from "../markets/registry";
import { startingGrid, startingTimeNote } from "../markets/best-times";
import { offSeasonProduct } from "./research";
import { bestFreeHour } from "./posts";
import { weekWhy } from "./strategy";
import type { BillingPeriod, BusinessStarter, Captions, LinkKind, OnboardingData, OnboardingDraft, PlanItem, Product, ProductKind, PublishMode, StarterProduct, Workspace } from "../types";

export type Starter = Omit<BusinessStarter, "productIds" | "products"> & {
  products: StarterProduct[];
  /** Example products come from the demo business's own catalogue. */
  fromCatalogue: boolean;
  name: string;
  colors: string[];
  about: string;
  audience: string;
};
export type ToneSample = { key: string; samples: Captions };

/** Starters with their example products resolved (the demo business uses its real catalogue). */
export function resolveStarters(data: Pick<OnboardingData, "starters"> = F.onboarding): Starter[] {
  return data.starters.map((s) => {
    const { productIds, products, ...rest } = s;
    const resolved: StarterProduct[] = productIds
      ? productIds
          .map((id) => F.products.find((p) => p.id === id))
          .filter((p) => p != null)
          .map((p) => ({ id: p.id, name: p.name, category: p.category, price: p.price, detail: `Sizes ${p.sizes} · ${p.stock} in stock`, color: p.color, shape: p.shape, tags: p.tags }))
      : (products ?? []);
    return {
      ...rest,
      products: resolved,
      fromCatalogue: !!productIds,
      name: s.name ?? F.workspace.name,
      colors: s.colors ?? F.workspace.brand.colors,
      about: s.about ?? F.workspace.about,
      audience: s.audience ?? F.workspace.audience,
    };
  });
}

/** The starter for a business type, or null. */
export const starterById = (id: string, list: Starter[] = resolveStarters()) => list.find((x) => x.id === id) ?? null;

/* Sample captions per tone: a fixed example (not written by the AI) about the business's own first product, with its
   price only when the owner typed one. Without a product it uses a neutral placeholder and no price, so the sample never
   names a product or a price the business doesn't have. */
export type SampleProduct = { name: string; price: number | null; /** (BT1) */ billingPeriod?: BillingPeriod | null; linkKind?: LinkKind | null } | null;
const PLACEHOLDER: Record<ProductKind, Record<string, string>> = {
  goods: { en: "our newest product", es: "nuestro producto más nuevo", bn: "আমাদের নতুন পণ্য" },
  software: { en: "our newest feature", es: "nuestra función más nueva", bn: "আমাদের নতুন ফিচার" },
};
const upperFirst = (x: string) => x.charAt(0).toLocaleUpperCase() + x.slice(1);
/** `e`: the type's emoji, `n`: the product's name per language, `pr`: its price per language (null: none), `cta` (BT1):
 *  a software business's call to action per language. */
type ToneTemplate = (e: string, n: Record<string, string>, pr: Record<string, string> | null, cta: Record<string, string>) => Captions;
const TONE_TEMPLATES: Record<ProductKind, Record<string, ToneTemplate>> = {
  goods: {
    Friendly: (e, n, pr) => ({ en: `${e} ${upperFirst(n.en)} just landed!${pr ? ` Only ${pr.en}!` : " Take a look 💛"}`, es: `${e} ¡Ya llegó ${n.es}!${pr ? ` ¡Solo ${pr.es}!` : " Échale un vistazo 💛"}`, bn: `${e} ${n.bn} এসে গেছে!${pr ? ` মাত্র ${pr.bn}!` : " একবার দেখে নিন 💛"}` }),
    Elegant: (_e, n, pr) => ({ en: `Introducing ${n.en}.${pr ? ` ${pr.en}.` : ""}`, es: `Presentamos ${n.es}.${pr ? ` ${pr.es}.` : ""}`, bn: `পরিচয় করিয়ে দিচ্ছি ${n.bn}।${pr ? ` ${pr.bn}।` : ""}` }),
    Playful: (e, n, pr) => ({ en: `Guess what’s new? ${upperFirst(n.en)} ${e}${pr ? ` ${pr.en}!` : ""}`, es: `¿Adivina qué hay de nuevo? ${upperFirst(n.es)} ${e}${pr ? ` ¡${pr.es}!` : ""}`, bn: `বলো তো নতুন কী? ${n.bn} ${e}${pr ? ` ${pr.bn}!` : ""}` }),
    Professional: (_e, n, pr) => ({ en: `${upperFirst(n.en)}.${pr ? ` ${pr.en}.` : ""} Message us for details.`, es: `${upperFirst(n.es)}.${pr ? ` ${pr.es}.` : ""} Escríbenos para más detalles.`, bn: `${n.bn}।${pr ? ` ${pr.bn}।` : ""} বিস্তারিত জানতে মেসেজ করুন।` }),
  },
  software: {
    Friendly: (e, n, pr, cta) => ({ en: `${e} Say hello to ${n.en}!${pr ? ` ${upperFirst(pr.en)}.` : ""} ${cta.en} 💛`, es: `${e} ¡Te presentamos ${n.es}!${pr ? ` ${upperFirst(pr.es)}.` : ""} ${cta.es} 💛`, bn: `${e} দেখে নিন ${n.bn}!${pr ? ` ${pr.bn}।` : ""} ${cta.bn} 💛` }),
    Elegant: (_e, n, pr) => ({ en: `Introducing ${n.en}.${pr ? ` ${upperFirst(pr.en)}.` : ""}`, es: `Presentamos ${n.es}.${pr ? ` ${upperFirst(pr.es)}.` : ""}`, bn: `পরিচয় করিয়ে দিচ্ছি ${n.bn}।${pr ? ` ${pr.bn}।` : ""}` }),
    Playful: (e, n, pr) => ({ en: `Spreadsheet or ${n.en}? We know which one we’d pick ${e}${pr ? ` ${upperFirst(pr.en)}.` : ""}`, es: `¿Hoja de cálculo o ${n.es}? Nosotros lo tenemos claro ${e}${pr ? ` ${upperFirst(pr.es)}.` : ""}`, bn: `খাতা-কলম না ${n.bn}? আমরা তো জানি কোনটা ${e}${pr ? ` ${pr.bn}।` : ""}` }),
    Professional: (_e, n, pr, cta) => ({ en: `${upperFirst(n.en)}.${pr ? ` ${upperFirst(pr.en)}.` : ""} ${cta.en}`, es: `${upperFirst(n.es)}.${pr ? ` ${upperFirst(pr.es)}.` : ""} ${cta.es}`, bn: `${n.bn}।${pr ? ` ${pr.bn}।` : ""} ${cta.bn}` }),
  },
};
const SAMPLE_LANGUAGES = ["en", "es", "bn"] as const;

/** Sample captions for each tone (a fixed example, not the AI): the business's own product and its typed price in the
 *  region's currency, or a neutral placeholder with no price when it has no product yet. (BT1) A software business's
 *  samples name a plan or feature, its price with the billing period, and a sign-up, trial or demo call to action. */
export function toneSamplesFor(k: Starter, tones: OnboardingData["tones"], region: Pick<WorkspaceRegion, "currency" | "locale">, product: SampleProduct = null): ToneSample[] {
  const kind = k.productKind ?? "goods";
  const name = product?.name.trim();
  const names = name ? { en: name, es: name, bn: name } : PLACEHOLDER[kind];
  const perLanguage = (make: (lang: string) => string) => Object.fromEntries(SAMPLE_LANGUAGES.map((l) => [l, make(l)]));
  const facts = (l: string) => languages.facts(l)?.software;
  const money = !name || product?.price == null ? null : kind === "software" ? planMoney(product, region) : formatMoney(product.price, region);
  const price = money ? perLanguage((l) => [money, kind === "software" && product?.billingPeriod ? facts(l)?.per[product.billingPeriod] : ""].filter(Boolean).join(" ")) : null;
  const cta = perLanguage((l) => facts(l)?.cta[(name && product?.linkKind) || "signup"] ?? "");
  const templates = TONE_TEMPLATES[kind];
  return tones.map((t) => ({ key: t.key, samples: (templates[t.key] ?? templates.Friendly)(k.emoji ?? "✨", names, price, cta) }));
}

/** "Read" product photos for a business type (AI stand-in): the example products, with no price (a photo never tells it). */
export const analyseStarterPhotos = (k: Starter) => k.products.map((p) => ({ ...p, price: null as number | null }));

/** Photos grouped by product. `mediaIds` (A1): the uploaded photos the real API's AI reads; the stand-in ignores them. */
export type PhotoGroup = { key: string; color: string | null; mediaIds?: string[] };
export type RecognisedProduct = { key: string; name: string; category: string; shape: string; color: string; tags: string[]; ai: ProductAi; description: string };

/** Reads uploaded product photos (AI vision stand-in): name, category, type, colour, a likely material, a description and tags.
 *  Never a price, stock, size or SKU. Picks the business type's example products in turn and keeps the photo's real colour.
 *  (BT1) Screenshots of a software business: a plan's or feature's name, kind, what it does and tags; never a price, a
 *  trial or a link, and no colour or material (a screen has none worth naming). */
export function recognisePhotoGroups(k: Starter, groups: PhotoGroup[], offset: number): RecognisedProduct[] {
  const look = businessKind(k.id).product.look;
  return groups.map((g, i) => {
    const t = k.products[(offset + i) % k.products.length];
    const color = g.color ?? t.color;
    if (!look) {
      const description = t.description ?? "";
      return {
        key: g.key, name: t.name, category: t.category, shape: t.shape, color, tags: [...t.tags],
        ai: { type: t.category, colorName: "", material: null, fields: aiFilledFields({ name: t.name, category: t.category, description, tags: t.tags }) },
        description,
      };
    }
    const tags = [...t.tags.slice(0, 2), colorName(color).toLowerCase()].filter((x, j, a) => a.indexOf(x) === j);
    const material = materialGuess(t.name, t.tags);
    const description = describe(t.name, colorName(color), material);
    return {
      key: g.key, name: t.name, category: t.category, shape: t.shape, color, tags,
      ai: { type: productType(t.name), colorName: colorName(color), material, fields: aiFilledFields({ name: t.name, category: t.category, description, tags }) },
      description,
    };
  });
}

/** A sample reading of one picture on the products page (no AI): the goods' samples in turn, or (BT1) a software type's
 *  example plans and features. Never a price. */
export function samplePhotoReading(businessType: string | null | undefined, n: number): Omit<Product, "id" | "price" | "stock"> {
  const k = businessKind(businessType).product.look ? null : starterById(businessType ?? "");
  if (!k) return { ...F.photoSuggestions[n % F.photoSuggestions.length] };
  const [r] = recognisePhotoGroups(k, [{ key: "", color: null }], n);
  return { name: r.name, category: r.category, sizes: "", color: r.color, shape: r.shape as Product["shape"], tags: r.tags, description: r.description };
}

/* ---------- first plan ---------- */
/* What a business type's first week is made of is data of what it sells (fixtures/business-kinds.ts `planner`): general
   ideas (so a business with no products yet still gets a post a day), the pillars (one a day, so the week isn't all
   product posts, A5 re-test) and how a product post is titled in turn (no two titles alike). */
const PLAN_FORMATS: Format[] = ["image", "carousel", "reel", "image", "story", "carousel", "reel"];
/** The pillar of a business type's own post idea: the data's (BT1), else read from its words (the ideas are the
 *  registry's English text). */
const ideaPillar = (t: string, planner: ReturnType<typeof businessKind>["planner"]) =>
  planner.ideaPillars[t] ?? (/behind|kitchen|studio|making|how we/i.test(t) ? "Behind the scenes" : /tip|how to|guide|choose/i.test(t) ? "Tips" : /customer|review|favourite|thank/i.test(t) ? "Customer" : planner.pillars[0]);
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/** What the planner may reuse from the workspace: its scheduled posts and products (the demo business's own week). */
export type PlanCatalogue = {
  posts: { id: string; title: string; platforms: PlatformId[]; format: Format; scheduledAt: string; productId: string | null }[];
  products: Pick<Product, "id" | "name" | "color" | "shape">[];
};

/** The first week of posts (the rule planner; the real API asks the strategy agent first, A5 re-test). `today` is the
 *  workspace date; `now` (the workspace's wall time) leaves out slots already in the past, so the count the owner sees
 *  is the number of posts finishing makes. */
export function firstPlanFor(d: OnboardingDraft, k: Starter, today: string, catalogue: PlanCatalogue, now?: string): PlanItem[] {
  const all = weekPlan(d, k, today, catalogue, now);
  return now ? all.filter((i) => i.scheduledAt >= now) : all;
}

/** The platforms the first week posts on: the ones the owner connected, else every enabled one. */
export function firstPlanPlatforms(d: Pick<OnboardingDraft, "accounts">): PlatformId[] {
  const enabled = registry.enabled().map((p) => p.id);
  const picked = enabled.filter((id) => d.accounts[id]);
  return picked.length ? picked : enabled;
}

/** The draft's products the first week may show: named, not out of stock; (A5 re-test) out-of-season ones only when
 *  nothing else is (the market pack's seasons for the draft's country). */
export function firstPlanProducts(d: Pick<OnboardingDraft, "products" | "country">, today: string): OnboardingDraft["products"] {
  const named = d.products.filter((p) => p.name.trim() && p.availability !== "out");
  const seasons = markets.seasonsFor(d.country);
  const inSeason = named.filter((p) => !offSeasonProduct({ name: p.name, tags: p.tags, category: p.category }, today, seasons));
  return inSeason.length ? inSeason : named;
}

function weekPlan(d: OnboardingDraft, k: Starter, today: string, catalogue: PlanCatalogue, now?: string): PlanItem[] {
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i));
  const platforms = firstPlanPlatforms(d);
  const untouched = k.fromCatalogue && d.products.every((p) => p.catalogueId);
  if (untouched) {
    const week = catalogue.posts
      .filter((p) => days.includes(p.scheduledAt.slice(0, 10)))
      .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))
      .map((p) => {
        const pr = catalogue.products.find((x) => x.id === p.productId);
        const on = p.platforms.filter((x) => platforms.includes(x));
        return { id: p.id, title: p.title, platforms: on.length ? on : p.platforms, format: p.format, scheduledAt: p.scheduledAt, product: pr ? { name: pr.name, color: pr.color, shape: pr.shape } : null };
      });
    // A new workspace has no week of its own yet: make one from the example products below.
    if (week.length) return week;
  }
  // (A5 re-test) One post a day, varied pillars, the draft's products linked (in season, in turn), unique titles, at
  // the starting-guess best time for the business type and region (no own data yet), each with why it's there.
  const prods = firstPlanProducts(d, today);
  const { planner, product: item } = businessKind(k.id);
  const isProductPillar = (pillar: string) => planner.productPillars.includes(pillar);
  const software = softwareFacts({ category: k.id, name: d.name, about: aboutText(d) }, prods);
  // A3 fix: the first week has no campaign or offer yet, so ideas that announce an offer or a giveaway are left out
  // (DECISIONS 2026-12-16: the planner never plans an offer the owner didn't set).
  const fits = (t: string) => plannable(t, { offers: "", software });
  const fromKind = (k.posts ?? planner.ideas).filter(fits);
  const allIdeas = fromKind.length ? fromKind : planner.ideas.filter(fits);
  const ideas = allIdeas.filter((t) => !isProductPillar(ideaPillar(t, planner)));
  const grid = startingGrid(d.starterId, d.country);
  const note = startingTimeNote(d.starterId);
  const seen = new Set<string>();
  let p = 0;
  let idea = 0;
  const out: PlanItem[] = [];
  days.forEach((day, i) => {
    let pillar: string = planner.firstWeek[i % planner.firstWeek.length];
    let title: string;
    let pr: (typeof prods)[number] | null = null;
    if (!isProductPillar(pillar) && idea < ideas.length) {
      title = ideas[idea++];
      pillar = ideaPillar(title, planner);
    } else if (prods.length) {
      pr = prods[p % prods.length];
      if (!isProductPillar(pillar)) pillar = planner.productPillars[0];
      // A pillar with its own title ("How to get started with …"), else the general ones in turn.
      title = planner.titles[pillar] ? pillarTitle(k.id, pillar, pr.name.trim()) : withProduct(planner.productTitles[Math.floor(p / prods.length) % planner.productTitles.length], pr.name.trim());
      p++;
    } else {
      // No product to show: the business type's other ideas, then the general ones.
      const pool = [...allIdeas, ...planner.ideas, ...planner.spareIdeas];
      title = pool.find((t) => !seen.has(t.toLowerCase()) && !ideas.slice(idea).includes(t)) ?? pool.find((t) => !seen.has(t.toLowerCase())) ?? "";
      if (!title) return;
      pillar = ideaPillar(title, planner);
    }
    if (seen.has(title.toLowerCase())) return;
    seen.add(title.toLowerCase());
    let format = PLAN_FORMATS[i % PLAN_FORMATS.length];
    let on = platforms.filter((id) => registry.manifest(id).formats.includes(format));
    if (!on.length) {
      format = "image";
      on = platforms.filter((id) => registry.manifest(id).formats.includes(format));
    }
    const past = now && day === now.slice(0, 10) ? Array.from({ length: Number(now.slice(11, 13)) + 1 }, (_, h) => h) : [];
    const hour = bestFreeHour(grid, day, past);
    out.push({
      id: `plan-${i}`,
      title,
      platforms: on,
      format,
      scheduledAt: `${day}T${String(hour).padStart(2, "0")}:00`,
      product: pr ? { name: pr.name.trim(), color: pr.color, shape: pr.shape ?? item.art } : null,
      productKey: pr?.key ?? null,
      pillar,
      why: `${weekWhy(pillar, pr?.name.trim() ?? null)} ${note}`,
      by: "rules",
    });
  });
  return out;
}

/* ---------- finish ---------- */
export type FinishResult = {
  /** Workspace fields to write (region is null when the draft names no available country). */
  workspace: Pick<Workspace, "name" | "category" | "initials" | "city" | "about" | "audience" | "color" | "logoOnPosts">;
  region: WorkspaceRegion | null;
  captions: string[];
  /** `ctas` (BT1): only for a software business (its calls to action from what its plans' links open); missing = the
   *  workspace keeps its own. */
  brand: { tone: string; colors: string[]; ctas?: string[] };
  modes: Partial<Record<PlatformId, PublishMode>>;
  /** Products the owner added (the demo catalogue's own products are already there). Stock is never guessed. */
  products: (Omit<Product, "id"> & { key: string; availability: string })[];
};

/** What finishing onboarding writes, from the draft and the workspace as it is now. */
export function finishFromDraft(
  d: OnboardingDraft,
  current: Pick<Workspace, "name" | "color" | "logoOnPosts" | "brand">,
  opts: {
    ages: string[];
    regionFor: (country: string) => WorkspaceRegion | null;
    /** Also add the example products the owner kept (a real workspace doesn't have the demo catalogue). */
    includeCatalogue?: boolean;
  },
): FinishResult {
  const name = d.name.trim() || current.name;
  // The brand kit keeps colours by position: main, background, text, then the rest.
  const order: ColorRole[] = ["primary", "background", "text", "secondary", "accent"];
  const kit = [...d.palette].sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role)).map((c) => c.hex);
  const modes: Partial<Record<PlatformId, PublishMode>> = {};
  for (const [pid, mode] of Object.entries(d.modes)) if (mode) modes[pid as PlatformId] = mode;
  const kind = productKindOf(d.starterId);
  const { product: item } = businessKind(d.starterId);
  const about = aboutText(d);
  // (BT1) A software business starts with its own calls to action (a shop's, left from before, go).
  const kept = (current.brand.ctas ?? []).filter((c) => !shopWordIn(c, `${name} · ${about}`));
  const linkKinds = [...d.products.filter((p) => p.name.trim()).map((p) => p.linkKind), ...(saysTrial(about) ? (["trial"] as const) : [])];
  const ctas = kind === "software" ? { ctas: kept.length ? kept : softwareCtas(linkKinds, d.captions[0] ?? "") } : {};
  return {
    workspace: {
      name,
      category: d.starterId,
      initials: initialsOf(name),
      city: d.city.trim(),
      about,
      audience: audienceText(d, opts.ages),
      color: primaryOf(d.palette)?.hex ?? current.color,
      logoOnPosts: d.logoAuto ? (current.logoOnPosts === "never" ? "corner" : current.logoOnPosts) : "never",
    },
    region: opts.regionFor(d.country),
    captions: [...d.captions],
    brand: { tone: d.tone || current.brand.tone, colors: kit.length ? kit.slice(0, 6) : current.brand.colors, ...ctas },
    modes,
    products: d.products
      .filter((p) => (opts.includeCatalogue || !p.catalogueId) && p.name.trim())
      .map((p) => ({
        key: p.key,
        availability: p.availability,
        name: p.name.trim(),
        category: p.category,
        price: p.price ?? 0,
        // (BT1) A plan or feature has no sizes, stock or code, whatever an earlier business type left in the draft.
        sizes: item.sizes ? p.sizes.trim() : "",
        // Stock is never invented: only "Out of stock" is a number (0); anything else stays unknown (null).
        stock: item.stock && p.availability === "out" ? 0 : null,
        color: p.color,
        // A3: the colour in words the AI read (or the owner corrected) stays with the product.
        colorName: item.look ? (p.ai?.colorName?.trim() ?? "") : "",
        shape: (p.shape ?? item.art) as Product["shape"],
        tags: p.tags,
        confirmedTags: p.confirmed,
        description: p.description.trim(),
        images: p.images.filter((im) => !!im.src),
        url: item.links.length ? (normalizeLink(p.url) ?? "") : p.url.trim(),
        sku: item.sku ? p.sku.trim() : "",
        priceKnown: p.price != null,
        ...(kind === "software" ? kindFields({ price: p.price ?? 0, priceKnown: p.price != null, billingPeriod: p.billingPeriod, linkKind: p.linkKind }, kind) : {}),
      })),
  };
}
