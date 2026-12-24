/* Public, cacheable content (no sign-in): the countries a business can choose and the plan catalogue for the pricing page. */
import { systemRepo, withSystem } from "@contentbee/db";
import { billing } from "@contentbee/shared/fixtures";
import { markets } from "@contentbee/shared/markets/registry";
import type { WorkspaceRegion } from "@contentbee/shared/markets/types";
import { toPlan } from "@contentbee/billing";
import type { ServiceDeps } from "./common";

export function regions(): WorkspaceRegion[] {
  return markets.regions();
}

/** Plans in ContentBee's billing currency (the catalogue's own; B11b may add the provider's currencies). */
export async function plans(deps: ServiceDeps) {
  const rows = await withSystem(deps.db, (s) => systemRepo.planCatalogue(s));
  const { currency, locale, taxNote, localNote } = billing;
  return { plans: rows.map((r) => toPlan(r, currency)), billing: { currency, locale, taxNote, localNote } };
}
