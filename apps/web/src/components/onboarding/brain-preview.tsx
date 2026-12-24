"use client";
/* Onboarding's live "business brain" preview: the card (brand/brain-card.tsx) filled from the draft. Rows flash once when
   their step is first filled. */
import { useQuery } from "@tanstack/react-query";
import { BrainCard, BrainMark, type BrainCardData } from "@/components/brand/brain-card";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api";
import { percentOf, type BrainRowId } from "@/lib/brain";
import { productArt } from "@/lib/product-art";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { aboutText, audienceText, initialsOf } from "@contentbee/shared/rules/onboarding";
import type { OnboardingDraft } from "@contentbee/shared/types";
import { tileColor, useOb } from "./context";

/** The business's own first product (with the price the owner typed) for the fixed tone samples, or null. */
export function sampleProductOf(products: { name: string; price: number | null }[]) {
  const p = products.find((x) => x.name.trim());
  return p ? { name: p.name.trim(), price: p.price } : null;
}

export function useToneSamples() {
  const { draft } = useOb();
  const product = sampleProductOf(draft.products);
  return useQuery({
    queryKey: ["onboarding", "tones", draft.starterId, draft.country, product?.name ?? "", product?.price ?? null],
    queryFn: () => api.onboarding.toneSamples(draft.starterId, draft.country, product),
  });
}

/** The setup's progress: one part per step. */
export function brainProgress(d: OnboardingDraft) {
  const filled = {
    business: !!d.name.trim(),
    tone: !!d.tone,
    products: d.products.length > 0,
    accounts: Object.keys(d.accounts).length > 0,
    telegram: d.telegram,
    mode: Object.keys(d.modes).length > 0,
    plan: d.step >= 7,
  };
  return { filled, pct: percentOf(filled) };
}

/** The setup step that fills each row. */
const STEP_OF: Record<BrainRowId, number> = { tone: 2, products: 3, accounts: 4, telegram: 5 };

export function BrainPreview({ className }: { className?: string }) {
  const { draft: d, data, region, owner, starter, workspace } = useOb();
  const tones = useToneSamples();
  const { filled, pct } = brainProgress(d);
  const card: BrainCardData = {
    business: {
      name: d.name.trim(),
      initials: initialsOf(d.name),
      color: tileColor(d, starter, workspace),
      kind: data.starters.find((s) => s.id === d.starterId)?.label,
      city: d.city.trim(),
      country: region.country,
      about: aboutText(d) || <span className="text-muted-foreground">What makes your shop special…</span>,
      audience: audienceText(d, data.ages),
    },
    captions: d.captions,
    money: { currency: region.currency, locale: region.locale },
    tone: d.tone,
    samples: tones.data?.find((t) => t.key === d.tone)?.samples,
    products: d.products.map((p) => ({
      id: p.key,
      name: p.analyzing ? "Reading the photo…" : p.name.trim() || "Unnamed product",
      category: p.category,
      price: p.price,
      src: p.images[0]?.src ?? (p.shape ? productArt({ id: p.key, color: p.color, shape: p.shape, tags: p.tags }) : null),
    })),
    photos: d.products.reduce((n, p) => n + p.images.length, 0),
    accounts: (Object.keys(d.accounts) as PlatformId[]).map((pid) => ({ id: pid, platform: pid, name: d.accounts[pid]?.name ?? "", health: "connected" })),
    approver: owner?.name.split(" ")[0] ?? "",
    modes: d.modes,
    filled,
    pct,
  };
  return (
    <BrainCard
      data={card}
      label="Your business brain, live preview"
      live
      productsLabel="Products"
      missing={(r) => `Waiting for step ${STEP_OF[r.id]}`}
      className={className}
      header={
        <div className="flex items-center gap-2.5 px-5 py-4">
          <BrainMark />
          <div className="min-w-0 flex-1">
            <div className="type-card-title">Your business brain</div>
            <div className="type-micro text-muted-foreground">What the AI knows about you</div>
          </div>
          <Badge tone="ok"><span className="live-dot" aria-hidden />Live</Badge>
        </div>
      }
    />
  );
}
