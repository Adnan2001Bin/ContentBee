"use client";
/* Onboarding state: one draft of everything the owner tells us, shared by the steps and the live preview. */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { Starter } from "@/lib/api";
import { assignRoles, primaryOf } from "@contentbee/shared/rules/brand-colors";
import { businessKind } from "@contentbee/shared/rules/business-kind";
import { colorName, describe, materialGuess, productType } from "@contentbee/shared/rules/product-ai";
import { regionFmt, type RegionFmt } from "@contentbee/shared/rules/region";
import type { WorkspaceRegion } from "@contentbee/shared/markets/types";
import type { DraftProduct, Member, OnboardingData, OnboardingDraft, Workspace } from "@contentbee/shared/types";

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
  const { look } = businessKind(k.id).product;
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
    // (BT1) a screen has no colour or material worth naming
    ai: look ? aiFor(p.name, p.color, p.tags) : { type: p.category, colorName: "", material: null, fields: AI_FIELDS },
    description: p.description ?? describe(p.name, colorName(p.color), materialGuess(p.name, p.tags)),
    sizes: "",
    colors: "",
    availability: "" as const,
    url: "",
    sku: "",
    // (BT1) how an example plan is billed and what its link opens come with its price: the owner says both
    ...(withPrices && p.billingPeriod ? { billingPeriod: p.billingPeriod } : {}),
    ...(withPrices && p.linkKind ? { linkKind: p.linkKind } : {}),
  }));
}

const AI_FIELDS = ["name", "category", "description", "tags"];
/** What the AI says it saw in a photo (shown for review, every value editable). */
export function aiFor(name: string, color: string, tags: string[]) {
  return { type: productType(name), colorName: colorName(color), material: materialGuess(name, tags), fields: AI_FIELDS };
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
    logoAuto: ws.logoOnPosts !== "never", // not asked here: finishing keeps the workspace's own setting
    tone: "",
    products: [],
    accounts: {},
    telegram: false,
    modes: {},
  };
}

/** What earlier steps would have filled when someone opens a later step directly (a link with ?step=).
 *  Setup doesn't ask for colours (owner 2026-12-24), so it only gives a workspace without any its business type's (the
 *  initials tile needs one). Colours it already has, such as the one an agency picked for a client, are never replaced. */
export function fillUpTo(d: OnboardingDraft, step: number, k: Starter, ws: Pick<Workspace, "brand">): OnboardingDraft {
  const out = { ...d };
  if (step >= 2 && !out.tone) out.tone = "Friendly";
  if (step >= 2 && !out.palette.length && !ws.brand.colors.length) out.palette = assignRoles(k.colors);
  if (step >= 4 && !out.products.length) out.products = productsFrom(k, true);
  return out;
}

/** The colour of the initials tile, as finishing setup leaves it. */
export function tileColor(d: OnboardingDraft, k: Starter, ws: Pick<Workspace, "brand" | "color">): string {
  return primaryOf(d.palette)?.hex ?? ((ws.brand.colors.length && ws.color) || k.colors[0]);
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
