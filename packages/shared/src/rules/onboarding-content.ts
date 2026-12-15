/* Onboarding content and stand-in AI, shared by the mock and the API (B4) so both give the same answers:
   business-type starters with their example products, tone samples, photo reading (never a price, stock, size or SKU),
   the first week's plan and what "finish" writes into the workspace. Pure: no I/O, the caller passes the data. */
import * as F from "../fixtures";
import type { WorkspaceRegion } from "../markets/types";
import type { Format, PlatformId } from "../platforms/types";
import { registry } from "../platforms/registry";
import { primaryOf, type ColorRole } from "./brand-colors";
import { formatMoney } from "./format";
import { aboutText, audienceText, initialsOf } from "./onboarding";
import { colorName, describe, materialGuess, productType, type ProductAi } from "./product-ai";
import type { BusinessStarter, Captions, OnboardingData, OnboardingDraft, PlanItem, Product, PublishMode, StarterProduct, Workspace } from "../types";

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

/* Sample captions per tone. The demo business has hand-written ones; other types fill a template with their product. */
const TONE_TEMPLATES: Record<string, (k: Starter, name: string, price: string) => Captions> = {
  Friendly: (k, n, pr) => ({ en: `${k.emoji} New ${n} is here! ${k.hook?.en}. Only ${pr}!`, es: `${k.emoji} ¡Ya llegó ${n}! ${k.hook?.es}. ¡Solo ${pr}!`, bn: `${k.emoji} নতুন ${n} এসে গেছে! ${k.hook?.bn ?? k.hook?.en}। মাত্র ${pr}!` }),
  Elegant: (k, n, pr) => ({ en: `Introducing ${n}. ${k.hook?.en}. ${pr}.`, es: `Presentamos ${n}. ${k.hook?.es}. ${pr}.`, bn: `পরিচয় করিয়ে দিচ্ছি ${n}। ${k.hook?.bn ?? k.hook?.en}। ${pr}।` }),
  Playful: (k, n, pr) => ({ en: `Guess what’s new? ${n} ${k.emoji} ${k.hook?.en}. ${pr}!`, es: `¿Adivina qué hay de nuevo? ${n} ${k.emoji} ${k.hook?.es}. ¡${pr}!`, bn: `বলো তো নতুন কী? ${n} ${k.emoji} ${k.hook?.bn ?? k.hook?.en}। ${pr}!` }),
  Professional: (k, n, pr) => ({ en: `${n}. ${k.facts?.en}. ${pr}.`, es: `${n}. ${k.facts?.es}. ${pr}.`, bn: `${n}। ${k.facts?.bn ?? k.facts?.en}। ${pr}।` }),
};

/** Sample captions for each tone, written for a business type, with prices in the region's currency (AI stand-in). */
export function toneSamplesFor(k: Starter, tones: OnboardingData["tones"], region: Pick<WorkspaceRegion, "currency" | "locale">): ToneSample[] {
  const p = k.products.find((x) => x.id === k.sample) ?? k.products[0];
  const price = p ? formatMoney(p.price, region) : "";
  if (!k.hook) return tones.map((t) => ({ key: t.key, samples: Object.fromEntries(Object.entries(t.samples).map(([l, s]) => [l, s.replace("{price}", price)])) }));
  return tones.map((t) => ({ key: t.key, samples: (TONE_TEMPLATES[t.key] ?? TONE_TEMPLATES.Friendly)(k, p?.name ?? k.label, price) }));
}

/** "Read" product photos for a business type (AI stand-in): the example products, with no price (a photo never tells it). */
export const analyseStarterPhotos = (k: Starter) => k.products.map((p) => ({ ...p, price: null as number | null }));

/** Photos grouped by product. `mediaIds` (A1): the uploaded photos the real API's AI reads; the stand-in ignores them. */
export type PhotoGroup = { key: string; color: string | null; mediaIds?: string[] };
export type RecognisedProduct = { key: string; name: string; category: string; shape: string; color: string; tags: string[]; ai: ProductAi; description: string };

/** Reads uploaded product photos (AI vision stand-in): name, category, type, colour, a likely material, a description and tags.
 *  Never a price, stock, size or SKU. Picks the business type's example products in turn and keeps the photo's real colour. */
export function recognisePhotoGroups(k: Starter, groups: PhotoGroup[], offset: number): RecognisedProduct[] {
  return groups.map((g, i) => {
    const t = k.products[(offset + i) % k.products.length];
    const color = g.color ?? t.color;
    const tags = [...t.tags.slice(0, 2), colorName(color).toLowerCase()].filter((x, j, a) => a.indexOf(x) === j);
    const material = materialGuess(t.name, t.tags);
    return {
      key: g.key, name: t.name, category: t.category, shape: t.shape, color, tags,
      ai: { type: productType(t.name), colorName: colorName(color), material, fields: ["name", "category", "description", "tags"] },
      description: describe(t.name, colorName(color), material),
    };
  });
}

/* ---------- first plan ---------- */
const PLAN_TIMES = ["09:00", "12:30", "19:00", "20:30"];
const PLAN_FORMATS: Format[] = ["image", "carousel", "reel", "image", "story"];
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/** What the planner may reuse from the workspace: its scheduled posts and products (the demo business's own week). */
export type PlanCatalogue = {
  posts: { id: string; title: string; platforms: PlatformId[]; format: Format; scheduledAt: string; productId: string | null }[];
  products: Pick<Product, "id" | "name" | "color" | "shape">[];
};

/** The first week of posts (rule-based stand-in for the planner). `today` is the workspace date. */
export function firstPlanFor(d: OnboardingDraft, k: Starter, today: string, catalogue: PlanCatalogue): PlanItem[] {
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i));
  const enabled = registry.enabled().map((p) => p.id);
  const picked = enabled.filter((id) => d.accounts[id]);
  const platforms = picked.length ? picked : enabled;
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
  const prods = d.products.filter((p) => p.name.trim());
  const ideas = k.posts ?? ["New in", "Customer favourite", "Behind the scenes", "Weekend offer", "How to use it", "Order online", "Thank you"];
  return days.flatMap((day, i) =>
    (i % 3 === 1 ? [0, 1] : [0]).map((j) => {
      const n = i * 2 + j;
      const pr = prods.length ? prods[n % prods.length] : null;
      let format = PLAN_FORMATS[n % PLAN_FORMATS.length];
      let on = platforms.filter((id, xi) => (n + xi) % 3 !== 2 && registry.manifest(id).formats.includes(format));
      if (!on.length) {
        format = "image";
        on = platforms.filter((id) => registry.manifest(id).formats.includes(format));
      }
      return {
        id: `plan-${n}`,
        title: ideas[n % ideas.length] + (pr && n % 2 === 0 ? `: ${pr.name}` : ""),
        platforms: on,
        format,
        scheduledAt: `${day}T${PLAN_TIMES[(n + j) % PLAN_TIMES.length]}`,
        product: pr && pr.shape ? { name: pr.name, color: pr.color, shape: pr.shape } : null,
      };
    }),
  );
}

/* ---------- finish ---------- */
export type FinishResult = {
  /** Workspace fields to write (region is null when the draft names no available country). */
  workspace: Pick<Workspace, "name" | "category" | "initials" | "city" | "about" | "audience" | "color" | "logoOnPosts">;
  region: WorkspaceRegion | null;
  captions: string[];
  brand: { tone: string; colors: string[] };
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
  return {
    workspace: {
      name,
      category: d.starterId,
      initials: initialsOf(name),
      city: d.city.trim(),
      about: aboutText(d),
      audience: audienceText(d, opts.ages),
      color: primaryOf(d.palette)?.hex ?? current.color,
      logoOnPosts: d.logoAuto ? (current.logoOnPosts === "never" ? "corner" : current.logoOnPosts) : "never",
    },
    region: opts.regionFor(d.country),
    captions: [...d.captions],
    brand: { tone: d.tone || current.brand.tone, colors: kit.length ? kit.slice(0, 6) : current.brand.colors },
    modes,
    products: d.products
      .filter((p) => (opts.includeCatalogue || !p.catalogueId) && p.name.trim())
      .map((p) => ({
        key: p.key,
        availability: p.availability,
        name: p.name.trim(),
        category: p.category,
        price: p.price ?? 0,
        sizes: p.sizes.trim(),
        stock: p.availability === "out" ? 0 : p.availability === "low" ? 3 : p.availability ? 10 : 0,
        color: p.color,
        shape: (p.shape ?? "box") as Product["shape"],
        tags: p.tags,
        confirmedTags: p.confirmed,
        description: p.description.trim(),
        images: p.images.filter((im) => !!im.src),
        url: p.url.trim(),
        sku: p.sku.trim(),
        priceKnown: p.price != null,
      })),
  };
}
