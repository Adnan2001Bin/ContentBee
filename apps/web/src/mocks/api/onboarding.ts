/* Mock onboarding: business-type starters, AI tone samples, the accounts each platform's official login returns,
   save-and-finish-later, the first plan and finishing setup. */
import { readWebsiteMock } from "./ai";
import { BRAND } from "@contentbee/shared/brand";
import { createMockAdapter } from "@contentbee/shared/platforms/mock/adapter";
import { registry } from "@contentbee/shared/platforms/registry";
import type { ConnectedAccount, PlatformAdapter, PlatformId } from "@contentbee/shared/platforms/types";
import {
  analyseStarterPhotos, finishFromDraft, firstPlanFor, recognisePhotoGroups, resolveStarters, starterById, toneSamplesFor, type PhotoGroup, type SampleProduct,
} from "@contentbee/shared/rules/onboarding-content";
import { markets } from "@contentbee/shared/markets/registry";
import { captionCodes, regionOffered } from "@contentbee/shared/rules/system-settings";
import * as F from "@contentbee/shared/fixtures";
import { addAudit, commit, getDb, nowWall } from "../state";
import { mockSettings } from "../system";
import type { DraftLogo, OnboardingDraft, ProductImage } from "@contentbee/shared/types";
import { ApiError, authWrite, read, write } from "./core";

export type { Starter, ToneSample } from "@contentbee/shared/rules/onboarding-content";
/** An account the owner can pick after the login. `pendingId` (real API) names the saved login on the server; the
 *  mock keeps no saved login. */
export type OAuthAccount = ConnectedAccount & { note?: string; pendingId?: string };

const starters = () => resolveStarters(getDb().onboarding);
const starter = (id: string) => {
  const s = starterById(id, starters());
  if (!s) throw new ApiError("That business type isn't available.", "invalid");
  return s;
};

/** `product`: the business's own first product (and its typed price) for the fixed sample, or none (a placeholder). */
function toneSamples(starterId: string, country: string, product?: SampleProduct) {
  const region = markets.regionFor(country) ?? getDb().workspace.region;
  return toneSamplesFor(starter(starterId), getDb().onboarding.tones, region, product?.name.trim() ? product : null);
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
function firstPlan(d: OnboardingDraft) {
  const db = getDb();
  return firstPlanFor(d, starter(d.starterId), nowWall().slice(0, 10), { posts: db.posts, products: db.products }, nowWall());
}

/* ---------- finish ---------- */
function finish(d: OnboardingDraft) {
  const db = getDb();
  const ws = db.workspace;
  // (AD2) the countries and caption languages on offer now (and what this workspace already has)
  const offered = mockSettings();
  const allowed = captionCodes(offered, ws.languages.captions);
  const r = finishFromDraft(d, ws, { ages: db.onboarding.ages, regionFor: (country) => regionOffered(offered, country, ws.region.market) });
  r.captions = r.captions.filter((c) => allowed.includes(c));
  Object.assign(ws, r.workspace);
  // like the real API: the business's own site and what the owner kept from reading it (a software business's posts
  // link to it when a plan has no link of its own)
  if (d.website?.trim()) ws.website = d.website.trim();
  if (d.about?.trim()) ws.about = d.about.trim();
  if (r.region) ws.region = { ...r.region };
  if (r.captions.length) ws.languages = { ...ws.languages, captions: r.captions, default: r.captions[0] };
  ws.brand = { ...ws.brand, ...r.brand };
  Object.assign(ws.modes, r.modes);
  const owner = db.members.find((m) => m.role === "owner") ?? db.members[0];
  if (d.telegram) owner.telegramLinked = true;
  for (const { key, availability: _a, ...p } of r.products) db.products.unshift({ ...p, id: `p-${key}` });
  db.onboardingDraft = null;
  addAudit(owner.name, "web", "Finished setting up the workspace");
  return { next: "/app" as const };
}

let photoSeq = 0;

export const onboardingApi = {
  /** Steps, tones, starters (with example products), the saved draft if any. */
  get: () => read("page", () => ({ ...getDb().onboarding, starters: starters(), draft: getDb().onboardingDraft }), () => ({ ...getDb().onboarding, starters: starters(), draft: null })),
  /** Sample captions for each tone, written for this business type (AI, mock). */
  toneSamples: (starterId: string, country: string, product?: SampleProduct) => read("page", () => toneSamples(starterId, country, product), () => toneSamples(starterId, country, product)),
  /** Reads product photos and fills in name, category and tags (AI, mock). Prices are never guessed. */
  analysePhotos: (starterId: string) => authWrite(() => analyseStarterPhotos(starter(starterId)), "We couldn't read the photos right now. Please try again."),
  /** Uploads one product photo ((BT1) or a short video of a plan or feature). Returns it as the draft keeps it (real API:
   *  the media id and its address; mock: src null, so the page keeps its own small copy). */
  uploadPhoto: (file: File): Promise<ProductImage> =>
    authWrite(() => ({ id: `ph-${Date.now().toString(36)}-${++photoSeq}`, src: null, name: file.name, ...(file.type.startsWith("video/") ? { kind: "video" as const } : {}) }), `This ${file.type.startsWith("video/") ? "video" : "photo"} didn't upload. Check your connection and retry.`),
  /** Reads uploaded product photos (AI vision, mock): name, category, type, colour, a likely material, a description and tags.
   *  Never a price, stock, size or SKU. The mock picks this business type's example products in turn and uses the photo's real colour. */
  recognisePhotos: (starterId: string, groups: PhotoGroup[], offset: number) =>
    authWrite(() => {
      const k = starter(starterId);
      if (!k.products.length) throw new ApiError("We couldn't read the photos right now. Please try again.");
      return recognisePhotoGroups(k, groups, offset);
    }, "We couldn't read the photos right now. Please try again."),
  /** (A1) Reads the business's own web page: a job whose result is profile suggestions the owner confirms. */
  readWebsite: (url: string) => readWebsiteMock(url),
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
  /** Stores an uploaded logo (mock: the file stays in the draft as a data URL; real API: uploaded as media, src and
   *  mediaId are the stored file). `file` is the picked file. */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- same signature as the real API (the demo keeps the data URL)
  uploadLogo: (logo: DraftLogo, _file?: File) =>
    authWrite(() => {
      if (logo.bytes > 2 * 1024 * 1024) throw new ApiError("That file is over 2 MB. Please pick a smaller one.", "invalid");
      return logo;
    }, "We couldn't upload your logo right now. Please try again."),
  /** Makes the first week of posts (AI, mock). */
  firstPlan: (d: OnboardingDraft) => authWrite(() => firstPlan(d), `${BRAND.name} couldn't make your plan right now. Your answers are saved. Please try again.`),
  finish: (d: OnboardingDraft) => write(() => finish(d)),
};
