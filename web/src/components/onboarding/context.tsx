"use client";
/* Onboarding state: one draft of everything the owner tells us, shared by the steps and the live preview. */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { Starter } from "@/lib/api";
import { regionFmt, type RegionFmt } from "@/lib/region";
import type { WorkspaceRegion } from "@/markets/types";
import type { DraftProduct, Member, OnboardingData, OnboardingDraft, Workspace } from "@/mocks/types";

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
    price: withPrices || k.fromCatalogue ? p.price : null,
    detail: p.detail,
    color: p.color,
    shape: p.shape,
    tags: p.tags,
    confirmed: withPrices ? [...p.tags] : [],
  }));
}

export function newDraft(data: ObData, ws: Workspace): OnboardingDraft {
  const k = data.starters[0];
  return {
    step: 1,
    starterId: k.id,
    name: k.name,
    city: ws.city,
    country: ws.region.country,
    captions: [...ws.languages.captions],
    ...defaultPicks(k, data),
    colors: [],
    mainColor: 0,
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
  if (step >= 2 && !out.colors.length) Object.assign(out, { colors: [...k.colors], mainColor: 0, tone: out.tone || "Friendly" });
  if (step >= 4 && !out.products.length) out.products = productsFrom(k, true);
  return out;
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
