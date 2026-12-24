"use client";
/* The fixed tone samples for the saved workspace, about its own product (with its price only when the owner typed one).
   The Brand kit tab and the "What the AI knows about you" card ask the same thing, so it is one request. */
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useProducts } from "@/lib/api/hooks";
import { isOutOfStock } from "@contentbee/shared/rules/brand-kit";
import type { Workspace } from "@contentbee/shared/types";

export function useWorkspaceToneSamples(ws: Workspace | undefined) {
  const products = useProducts();
  const sample = products.data?.find((p) => !isOutOfStock(p)) ?? products.data?.[0];
  const about = sample ? { name: sample.name, price: sample.priceKnown === false ? null : sample.price } : null;
  const tones = useQuery({
    queryKey: ["onboarding", "tones", ws?.category, ws?.region.country, about?.name ?? "", about?.price ?? null],
    queryFn: () => api.onboarding.toneSamples(ws!.category, ws!.region.country, about),
    // (a workspace that hasn't said what it sells yet has no samples to ask for)
    enabled: !!ws?.category && !products.isPending,
  });
  return { sample, tones };
}
