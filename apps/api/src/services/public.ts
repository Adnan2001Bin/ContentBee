/* Public, cacheable content (no sign-in): the countries a business can choose and the plan catalogue for the pricing page. */
import { systemRepo, withSystem } from "@contentbee/db";
import { billing } from "@contentbee/shared/fixtures";
import { markets } from "@contentbee/shared/markets/registry";
import type { WorkspaceRegion } from "@contentbee/shared/markets/types";
import { fillRegistryText } from "@contentbee/shared/rules/registry-text";
import type { Plan, PlanId } from "@contentbee/shared/types";
import type { ServiceDeps } from "./common";

export function regions(): WorkspaceRegion[] {
  return markets.regions();
}

type Prices = Record<string, { month: number; year: number }>;
type Limits = { posts?: number; images?: number; video?: number; workspaces?: number; seats?: number };

/** Plans in ContentBee's billing currency (until B11 sets the provider's currencies, the catalogue's own). */
export async function plans(deps: ServiceDeps) {
  const rows = await withSystem(deps.db, (s) => systemRepo.planCatalogue(s));
  const { currency, locale, taxNote, localNote } = billing;
  return {
    plans: rows.map((r): Plan => {
      const prices = r.prices as Prices;
      const p = prices[currency] ?? Object.values(prices)[0] ?? { month: 0, year: 0 };
      const l = r.limits as Limits;
      return {
        id: r.id as PlanId,
        name: r.name,
        month: p.month,
        year: p.year,
        for: r.tagline,
        posts: l.posts ?? 0,
        images: l.images ?? 0,
        video: l.video ?? 0,
        workspaces: l.workspaces ?? 1,
        seats: l.seats ?? 1,
        ...(r.popular ? { popular: true } : {}),
        features: (r.features as string[]).map(fillRegistryText),
      };
    }),
    billing: { currency, locale, taxNote, localNote },
  };
}
