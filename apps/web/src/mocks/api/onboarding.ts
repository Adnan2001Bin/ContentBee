/* Mock onboarding: business-type starters, AI tone samples, the accounts each platform's official login returns,
   save-and-finish-later, the first plan and finishing setup. */
import { aboutText, audienceText, initialsOf } from "@contentbee/shared/rules/onboarding";
import { primaryOf, type ColorRole } from "@contentbee/shared/rules/brand-colors";
import { colorName, describe, materialGuess, productType } from "@contentbee/shared/rules/product-ai";
import { formatMoney } from "@contentbee/shared/rules/format";
import { createMockAdapter } from "@contentbee/shared/platforms/mock/adapter";
import { registry } from "@contentbee/shared/platforms/registry";
import type { ConnectedAccount, Format, PlatformAdapter, PlatformId } from "@contentbee/shared/platforms/types";
import * as F from "@contentbee/shared/fixtures";
import { addAudit, commit, getDb, nowWall } from "../state";
import type { BusinessStarter, Captions, DraftLogo, OnboardingDraft, PlanItem, StarterProduct } from "@contentbee/shared/types";
import { ApiError, authWrite, read, write } from "./core";

export type Starter = Omit<BusinessStarter, "productIds" | "products"> & {
  products: StarterProduct[];
  /** Example products come from this workspace's own catalogue (the demo business). */
  fromCatalogue: boolean;
  name: string;
  colors: string[];
  about: string;
  audience: string;
};
export type ToneSample = { key: string; samples: Captions };
export type OAuthAccount = ConnectedAccount & { note?: string };

/** Starters with their example products resolved (the demo business uses its real catalogue). */
function starters(): Starter[] {
  const db = getDb();
  return db.onboarding.starters.map((s) => {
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

const starter = (id: string) => {
  const s = starters().find((x) => x.id === id);
  if (!s) throw new ApiError("That business type isn't available.", "invalid");
  return s;
};

/* Sample captions per tone. The demo business has hand-written ones; other types fill a template with their product. */
const TONE_TEMPLATES: Record<string, (k: Starter, name: string, price: string) => Captions> = {
  Friendly: (k, n, pr) => ({ en: `${k.emoji} New ${n} is here! ${k.hook?.en}. Only ${pr}!`, es: `${k.emoji} ¡Ya llegó ${n}! ${k.hook?.es}. ¡Solo ${pr}!`, bn: `${k.emoji} নতুন ${n} এসে গেছে! ${k.hook?.bn ?? k.hook?.en}। মাত্র ${pr}!` }),
  Elegant: (k, n, pr) => ({ en: `Introducing ${n}. ${k.hook?.en}. ${pr}.`, es: `Presentamos ${n}. ${k.hook?.es}. ${pr}.`, bn: `পরিচয় করিয়ে দিচ্ছি ${n}। ${k.hook?.bn ?? k.hook?.en}। ${pr}।` }),
  Playful: (k, n, pr) => ({ en: `Guess what’s new? ${n} ${k.emoji} ${k.hook?.en}. ${pr}!`, es: `¿Adivina qué hay de nuevo? ${n} ${k.emoji} ${k.hook?.es}. ¡${pr}!`, bn: `বলো তো নতুন কী? ${n} ${k.emoji} ${k.hook?.bn ?? k.hook?.en}। ${pr}!` }),
  Professional: (k, n, pr) => ({ en: `${n}. ${k.facts?.en}. ${pr}.`, es: `${n}. ${k.facts?.es}. ${pr}.`, bn: `${n}। ${k.facts?.bn ?? k.facts?.en}। ${pr}।` }),
};

function toneSamples(starterId: string, country: string): ToneSample[] {
  const k = starter(starterId);
  const region = F.regionOptions.find((r) => r.country === country) ?? getDb().workspace.region;
  const p = k.products.find((x) => x.id === k.sample) ?? k.products[0];
  const price = p ? formatMoney(p.price, region) : "";
  const tones = getDb().onboarding.tones;
  if (!k.hook) return tones.map((t) => ({ key: t.key, samples: Object.fromEntries(Object.entries(t.samples).map(([l, s]) => [l, s.replace("{price}", price)])) }));
  return tones.map((t) => ({ key: t.key, samples: (TONE_TEMPLATES[t.key] ?? TONE_TEMPLATES.Friendly)(k, p?.name ?? k.label, price) }));
}

/* ---------- official login (mock): the Pages / accounts a platform returns for this business ---------- */
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

function oauthAccounts(platform: PlatformId): OAuthAccount[] {
  const db = getDb();
  const m = registry.manifest(platform);
  const name = db.workspace.name;
  const pages =
    name === F.workspace.name
      ? db.onboarding.pages
      : [
          { name, type: "", followers: 2400, linkedHandle: `@${slug(name) || "myshop"}` },
          { name: `${name} (old page)`, type: "", followers: 310, linkedHandle: null },
        ];
  const token = { state: "ok" as const, expiresAt: new Date(db.nowMs + 60 * 864e5).toISOString() };
  const known = F.accounts.find((a) => a.platform === platform);
  // Account types that are their own page are listed by page; the others hang off a page (e.g. a professional account linked to it).
  if (m.accountTypes[0] === "page")
    return pages.map((p, i) => ({ id: `${platform}-acc-${i + 1}`, platform, name: p.name, handle: `@${slug(p.name)}`, accountType: "page", followers: p.followers, token }));
  return pages
    .filter((p) => p.linkedHandle)
    .map((p, i) => ({
      id: `${platform}-acc-${i + 1}`,
      platform,
      name: p.linkedHandle as string,
      handle: p.linkedHandle as string,
      accountType: m.accountTypes[0],
      followers: known && name === F.workspace.name ? known.followers : Math.round(p.followers * 0.6),
      token,
      note: `Linked to ${p.name}`,
    }));
}

const wired = new WeakSet<PlatformAdapter>();
/** The adapter for a platform, with its official login returning this business's Pages and accounts. */
export function oauthAdapter(platform: PlatformId): PlatformAdapter {
  const current = registry.get(platform);
  if (wired.has(current)) return current;
  const a = createMockAdapter(registry.manifest(platform), { accounts: () => oauthAccounts(platform) });
  registry.register(a);
  wired.add(a);
  return a;
}

/* ---------- first plan ---------- */
const PLAN_TIMES = ["09:00", "12:30", "19:00", "20:30"];
const PLAN_FORMATS: Format[] = ["image", "carousel", "reel", "image", "story"];

function addDays(date: string, n: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
}

function firstPlan(d: OnboardingDraft): PlanItem[] {
  const db = getDb();
  const first = nowWall().slice(0, 10);
  const days = Array.from({ length: 7 }, (_, i) => addDays(first, i));
  const enabled = registry.enabled().map((p) => p.id);
  const picked = enabled.filter((id) => d.accounts[id]);
  const platforms = picked.length ? picked : enabled;
  const k = starter(d.starterId);
  const untouched = d.starterId === "fashion" && d.products.every((p) => p.catalogueId);
  if (untouched) {
    return db.posts
      .filter((p) => days.includes(p.scheduledAt.slice(0, 10)))
      .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))
      .map((p) => {
        const pr = db.products.find((x) => x.id === p.productId);
        return { id: p.id, title: p.title, platforms: p.platforms.filter((x) => platforms.includes(x)).length ? p.platforms.filter((x) => platforms.includes(x)) : p.platforms, format: p.format, scheduledAt: p.scheduledAt, product: pr ? { name: pr.name, color: pr.color, shape: pr.shape } : null };
      });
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
    })
  );
}

/* ---------- finish ---------- */
function finish(d: OnboardingDraft) {
  const db = getDb();
  const ws = db.workspace;
  const region = F.regionOptions.find((r) => r.country === d.country);
  const name = d.name.trim() || ws.name;
  Object.assign(ws, {
    name,
    category: d.starterId,
    initials: initialsOf(name),
    city: d.city.trim(),
    about: aboutText(d),
    audience: audienceText(d, db.onboarding.ages),
    color: primaryOf(d.palette)?.hex ?? ws.color,
  });
  if (region) ws.region = { ...region };
  if (d.captions.length) ws.languages = { ...ws.languages, captions: [...d.captions], default: d.captions[0] };
  // The brand kit keeps colours by position: main, background, text, then the rest.
  const order: ColorRole[] = ["primary", "background", "text", "secondary", "accent"];
  const kit = [...d.palette].sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role)).map((c) => c.hex);
  ws.brand = { ...ws.brand, tone: d.tone || ws.brand.tone, colors: kit.length ? kit.slice(0, 6) : ws.brand.colors };
  ws.logoOnPosts = d.logoAuto ? (ws.logoOnPosts === "never" ? "corner" : ws.logoOnPosts) : "never";
  for (const [pid, mode] of Object.entries(d.modes)) if (mode) ws.modes[pid as PlatformId] = mode;
  const owner = db.members.find((m) => m.role === "owner") ?? db.members[0];
  if (d.telegram) owner.telegramLinked = true;
  for (const p of d.products) {
    if (p.catalogueId || !p.name.trim()) continue;
    db.products.unshift({
      id: `p-${p.key}`, name: p.name.trim(), category: p.category, price: p.price ?? 0, sizes: p.sizes.trim(),
      // stock counts are never guessed: "in stock" without a number is kept as available
      stock: p.availability === "out" ? 0 : p.availability === "low" ? 3 : p.availability ? 10 : 0,
      color: p.color, shape: p.shape ?? "box", tags: p.tags, confirmedTags: p.confirmed,
      description: p.description.trim(), images: p.images.map((im) => im.src).filter((s): s is string => !!s),
      url: p.url.trim(), sku: p.sku.trim(), priceKnown: p.price != null,
    });
  }
  db.onboardingDraft = null;
  addAudit(owner.name, "web", "Finished setting up the workspace");
  return { next: "/app" as const };
}

export const onboardingApi = {
  /** Steps, tones, starters (with example products), the saved draft if any. */
  get: () => read("page", () => ({ ...getDb().onboarding, starters: starters(), draft: getDb().onboardingDraft }), () => ({ ...getDb().onboarding, starters: starters(), draft: null })),
  /** Sample captions for each tone, written for this business type (AI, mock). */
  toneSamples: (starterId: string, country: string) => read("page", () => toneSamples(starterId, country), () => toneSamples(starterId, country)),
  /** Reads product photos and fills in name, category and tags (AI, mock). Prices are never guessed. */
  analysePhotos: (starterId: string) =>
    authWrite(() => {
      const k = starter(starterId);
      return k.products.map((p) => ({ ...p, price: null as number | null })); // a photo never tells the price
    }, "We couldn't read the photos right now. Please try again."),
  /** Uploads one product photo (mock: the small copy stays in the draft). */
  uploadPhoto: (meta: { name: string; bytes: number }) => authWrite(() => ({ name: meta.name, uploaded: true }), "This photo didn't upload. Check your connection and retry."),
  /** Reads uploaded product photos (AI vision, mock): name, category, type, colour, a likely material, a description and tags.
   *  Never a price, stock, size or SKU. The mock picks this business type's example products in turn and uses the photo's real colour. */
  recognisePhotos: (starterId: string, groups: { key: string; color: string | null }[], offset: number) =>
    authWrite(() => {
      const k = starter(starterId);
      if (!k.products.length) throw new ApiError("We couldn't read the photos right now. Please try again.");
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
    }, "We couldn't read the photos right now. Please try again."),
  /** "Save and finish later". */
  saveDraft: (d: OnboardingDraft) =>
    write(() => {
      getDb().onboardingDraft = structuredClone(d);
      return { saved: true };
    }),
  /** Keeps the draft after every change (no toast, no delay), so a refresh or leaving the page loses nothing. */
  autosave: async (d: OnboardingDraft) => {
    getDb().onboardingDraft = structuredClone(d);
    commit();
    return { saved: true };
  },
  /** Stores an uploaded logo (mock: the file stays in the draft as a data URL). */
  uploadLogo: (logo: DraftLogo) =>
    authWrite(() => {
      if (logo.bytes > 2 * 1024 * 1024) throw new ApiError("That file is over 2 MB. Please pick a smaller one.", "invalid");
      return logo;
    }, "We couldn't upload your logo right now. Please try again."),
  /** Makes the first week of posts (AI, mock). */
  firstPlan: (d: OnboardingDraft) => authWrite(() => firstPlan(d), "ContentBee couldn't make your plan right now. Your answers are saved. Please try again."),
  finish: (d: OnboardingDraft) => write(() => finish(d)),
};
