"use client";
/* Onboarding state: one draft of everything the owner tells us, shared by the steps and the live preview. */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { Starter } from "@/lib/api";
import { assignRoles } from "@contentbee/shared/rules/brand-colors";
import { colorName, describe, materialGuess, productType } from "@contentbee/shared/rules/product-ai";
import { regionFmt, type RegionFmt } from "@contentbee/shared/rules/region";
import type { WorkspaceRegion } from "@contentbee/shared/markets/types";
import type { DraftLogo, DraftProduct, Member, OnboardingData, OnboardingDraft, Workspace } from "@contentbee/shared/types";

export type ObData = Omit<OnboardingData, "starters"> & { starters: Starter[]; draft: OnboardingDraft | null };

export const STEP_COUNT = 7;

/** The options picked by default for a business type. */
export function defaultPicks(k: Starter, data: Pick<ObData, "ages">) {
  return {
    special: k.pick.special.map((i) => k.special[i]).filter(Boolean),
    who: k.pick.who,
    ages: k.pick.ages.map((i) => data.ages[i]).filter(Boolean),
    buyers: k.pick.buyers.map((i) => k.buyers[i]).filter(Boolean),
  };
}

export function productsFrom(k: Starter, withPrices: boolean): DraftProduct[] {
  return k.products.map((p) => ({
    key: `${k.id}-${p.id}`,
    catalogueId: k.fromCatalogue ? p.id : undefined,
    name: p.name,
    category: p.category,
    price: withPrices ? p.price : null, // prices are typed by the owner, never filled from photos
    detail: p.detail,
    color: p.color,
    shape: p.shape,
    tags: p.tags,
    confirmed: withPrices ? [...p.tags] : [],
    images: [{ id: `${k.id}-${p.id}-1`, src: null, name: `${p.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.jpg` }],
    source: "ai" as const,
    ai: aiFor(p.name, p.color, p.tags),
    description: describe(p.name, colorName(p.color), materialGuess(p.name, p.tags)),
    sizes: "",
    colors: "",
    availability: "" as const,
    url: "",
    sku: "",
  }));
}

/** What the AI says it saw in a photo (shown for review, every value editable). */
export function aiFor(name: string, color: string, tags: string[]) {
  return { type: productType(name), colorName: colorName(color), material: materialGuess(name, tags), fields: ["name", "category", "description", "tags"] };
}

/** An empty product the owner fills in by hand. */
export function manualProduct(key: string, category: string, color: string): DraftProduct {
  return { key, name: "", category, price: null, detail: "", color, shape: null, tags: [], confirmed: [], images: [], source: "manual", ai: null, description: "", sizes: "", colors: "", availability: "", url: "", sku: "" };
}

export function newDraft(data: ObData, ws: Workspace): OnboardingDraft {
  const k = data.starters[0];
  return {
    step: 1,
    starterId: k.id,
    name: k.name,
    city: ws.city,
    country: ws.region.country,
    captions: ws.languages.captions.slice(0, 1),
    ...defaultPicks(k, data),
    palette: [],
    suggested: [],
    logoAuto: true,
    tone: "",
    products: [],
    accounts: {},
    telegram: false,
    modes: {},
  };
}

/** What earlier steps would have filled when someone opens a later step directly (a link with ?step=). */
export function fillUpTo(d: OnboardingDraft, step: number, k: Starter): OnboardingDraft {
  const out = { ...d };
  if (step >= 2 && !out.palette.length) Object.assign(out, { palette: assignRoles(k.colors), tone: out.tone || "Friendly" });
  if (step >= 2 && out.logo === undefined) out.logo = demoLogo(out.name);
  if (step >= 4 && !out.products.length) out.products = productsFrom(k, true);
  return out;
}

/** The example logo of the demo business: drawn from the initials in the primary colour. */
export function demoLogo(name: string): DraftLogo {
  return { name: `${name.toLowerCase().replace(/[^a-z0-9]+/g, "") || "shop"}-logo.png`, type: "PNG", width: 512, height: 512, bytes: 48 * 1024, src: null, transparent: false };
}

/** Drafts saved before brand colours had roles. */
export function upgradeDraft(d: OnboardingDraft): OnboardingDraft {
  const old = d as OnboardingDraft & { colors?: string[]; mainColor?: number };
  const blank: Partial<DraftProduct> = { images: [], source: "ai", description: "", sizes: "", colors: "", availability: "", url: "", sku: "" };
  const products = (d.products ?? []).map((p) => ({ ...blank, ...p, analyzing: false }) as DraftProduct);
  if (Array.isArray(d.palette)) return { ...d, products, suggested: d.suggested ?? [], logoAuto: d.logoAuto ?? true };
  const colors = old.colors ?? [];
  const main = colors[old.mainColor ?? 0];
  const { colors: _c, mainColor: _m, ...rest } = old;
  void _c;
  void _m;
  return { ...rest, products, palette: assignRoles(main ? [main, ...colors.filter((c) => c !== main)] : colors), suggested: [], logoAuto: true };
}

type Ctx = {
  data: ObData;
  workspace: Workspace;
  owner: Member | undefined;
  regions: WorkspaceRegion[];
  region: WorkspaceRegion;
  fmt: RegionFmt;
  starter: Starter;
  draft: OnboardingDraft;
  set: (patch: Partial<OnboardingDraft> | ((d: OnboardingDraft) => Partial<OnboardingDraft>)) => void;
  /** Photos have been read at least once (step 3). */
  analysed: boolean;
  setAnalysed: (v: boolean) => void;
};

const ObContext = createContext<Ctx | null>(null);

export function OnboardingProvider({
  data, workspace, owner, regions, nowWall, initial, children,
}: { data: ObData; workspace: Workspace; owner: Member | undefined; regions: WorkspaceRegion[]; nowWall: string; initial: OnboardingDraft; children: ReactNode }) {
  const [draft, setDraft] = useState(initial);
  const [analysed, setAnalysed] = useState(initial.products.length > 0);
  const set = useCallback<Ctx["set"]>((patch) => setDraft((d) => ({ ...d, ...(typeof patch === "function" ? patch(d) : patch) })), []);
  const value = useMemo<Ctx>(() => {
    const region = regions.find((r) => r.country === draft.country) ?? workspace.region;
    const starter = data.starters.find((s) => s.id === draft.starterId) ?? data.starters[0];
    return { data, workspace, owner, regions, region, fmt: regionFmt(region, nowWall), starter, draft, set, analysed, setAnalysed };
  }, [data, workspace, owner, regions, nowWall, draft, set, analysed]);
  return <ObContext.Provider value={value}>{children}</ObContext.Provider>;
}

export function useOb(): Ctx {
  const c = useContext(ObContext);
  if (!c) throw new Error("useOb must be used inside OnboardingProvider");
  return c;
}
