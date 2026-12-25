/* What the product offers everyone. Without sign-in: the countries a business can choose, the plan catalogue for the
   pricing page and (AD2) the settings customers' browsers may know. For a workspace: the announcement banners meant for
   it now. */
import { announcementsRepo, billingRepo, systemRepo, withSystem, withWorkspace } from "@contentbee/db";
import { billing } from "@contentbee/shared/fixtures";
import type { WorkspaceRegion } from "@contentbee/shared/markets/types";
import { announcementsFor, type AnnouncementRule } from "@contentbee/shared/rules/announcements";
import { captionCodes, publicSettings, regionsOn, type PublicSettings } from "@contentbee/shared/rules/system-settings";
import { toPlan } from "@contentbee/billing";
import type { WorkspaceCtx } from "../plugins/contract";
import type { ServiceDeps } from "./common";

/** The countries of the market packs that are on (a workspace in a switched-off pack keeps its own country). */
export async function regions(deps: ServiceDeps): Promise<WorkspaceRegion[]> {
  return regionsOn(await deps.settings.get());
}

/** Plans in ContentBee's billing currency (the catalogue's own; B11b may add the provider's currencies). */
export async function plans(deps: ServiceDeps) {
  const captions = captionCodes(await deps.settings.get());
  const rows = await withSystem(deps.db, (s) => systemRepo.planCatalogue(s));
  const { currency, locale, taxNote, localNote } = billing;
  return { plans: rows.map((r) => toPlan(r, currency, captions)), billing: { currency, locale, taxNote, localNote } };
}

/** (AD2) Languages and packs on offer, the free trial's offer and the switches: never a cost cap or a staff setting. */
export async function settings(deps: ServiceDeps): Promise<PublicSettings> {
  return publicSettings(await deps.settings.get(), deps.switchBounds);
}

/** (AD2) The banners this workspace sees now, the most urgent first. */
export async function announcements(deps: ServiceDeps, ctx: WorkspaceCtx): Promise<Pick<AnnouncementRule, "id" | "text" | "level">[]> {
  const now = deps.clock.now();
  const planId = await withWorkspace(deps.db, ctx.workspaceId, async (s) => (await billingRepo.state(s)).plan.id);
  const who = { workspaceId: ctx.workspaceId, planId };
  const rows = await withSystem(deps.db, (s) => announcementsRepo.liveFor(s, who, now));
  const rules = rows.map((r) => ({ id: r.id, text: r.text, level: r.level, audience: r.audience, audienceId: r.audienceId, startsAt: r.startsAt.toISOString(), endsAt: r.endsAt?.toISOString() ?? null }) as AnnouncementRule);
  return announcementsFor(rules, who, now).map(({ id, text, level }) => ({ id, text, level }));
}
