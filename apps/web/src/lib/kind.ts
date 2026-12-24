/* (BT1) What the workspace sells, for the screens: goods, or software (plans and features). The words, the details a
   product has and the campaign types are data (shared fixtures/business-kinds.ts), read by the workspace's business
   type; no screen names a business type. */
import { AppWindow, Shirt, type LucideIcon } from "lucide-react";
import { useWorkspace } from "@/lib/api/hooks";
import { businessKind, productKindOf, type BusinessKind } from "@contentbee/shared/rules/business-kind";
import type { ProductKind } from "@contentbee/shared/types";

export type Kind = BusinessKind & { id: ProductKind };

/** Everything that follows from a business type (an unknown or missing one sells goods). */
export const kindOf = (businessType: string | null | undefined): Kind => ({ id: productKindOf(businessType), ...businessKind(businessType) });

/** The current workspace's. While the workspace loads it isn't `known` yet: a title that differs per kind stays invisible
 *  meanwhile, so a software business never sees a shop's words flash by. */
export function useKind(): Kind & { known: boolean } {
  const { data, isPending } = useWorkspace();
  return { ...kindOf(data?.category), known: !isPending };
}

/** The picture of "a product" of this kind (tabs, badges). */
export const KIND_ICON: Record<ProductKind, LucideIcon> = { goods: Shirt, software: AppWindow };

/** "photo" → "Photo", at the start of a name or a sentence. */
export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
