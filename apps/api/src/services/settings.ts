/* Settings (api.md §2.2, B4): the member's own alerts and quiet hours, the workspace country, the export and the
   request to delete the workspace. Workspace fields themselves save through workspace.update (PATCH /v1/workspace). */
import { auditRepo, membersRepo, prefsRepo, productsRepo, systemRepo, withSystem, withWorkspace, workspacesRepo } from "@contentbee/db";
import { DEFAULT_QUIET, NOTIFY_KEYS, mergeNotify, type NotifyChannel, type NotifyPrefs, type QuietHours } from "@contentbee/shared/rules/notify";
import { regionOffered } from "@contentbee/shared/rules/system-settings";
import type { Workspace } from "@contentbee/shared/types";
import { HttpError } from "../errors";
import type { WorkspaceCtx } from "../plugins/contract";
import { toAudit } from "./activity";
import { audit, type ServiceDeps } from "./common";
import { toProduct } from "./products";
import { toMember, tzOf } from "./views";
import { view } from "./workspace";

/** Days between "delete this workspace" and the hard delete (security.md §7); B12 runs the delete. */
export const DELETE_GRACE_DAYS = 14;

type Settings = { notify: NotifyPrefs; quietHours: QuietHours };

function toSettings(row: prefsRepo.PrefsRow | null): Settings {
  if (!row) return { notify: mergeNotify(null), quietHours: { ...DEFAULT_QUIET } };
  return {
    notify: mergeNotify(row.notify as Parameters<typeof mergeNotify>[0]),
    quietHours: { on: row.quietOn, from: row.quietFrom ?? DEFAULT_QUIET.from, to: row.quietTo ?? DEFAULT_QUIET.to },
  };
}

export function get(deps: ServiceDeps, ctx: WorkspaceCtx): Promise<Settings> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => toSettings(await prefsRepo.get(s, ctx.member.id)));
}

export function setNotify(deps: ServiceDeps, ctx: WorkspaceCtx, key: string, channel: NotifyChannel, on: boolean): Promise<NotifyPrefs> {
  if (!NOTIFY_KEYS.includes(key)) throw new HttpError("invalid", "Unknown alert.", { key: "unknown" });
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const cur = toSettings(await prefsRepo.get(s, ctx.member.id));
    const notify = { ...cur.notify, [key]: { ...cur.notify[key], [channel]: on } };
    // A first change also stores today's quiet hours, so the row is complete.
    await prefsRepo.upsert(s, ctx.member.id, { notify, quietOn: cur.quietHours.on, quietFrom: cur.quietHours.from, quietTo: cur.quietHours.to });
    return notify;
  });
}

export function setQuietHours(deps: ServiceDeps, ctx: WorkspaceCtx, q: QuietHours): Promise<QuietHours> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const cur = toSettings(await prefsRepo.get(s, ctx.member.id));
    await prefsRepo.upsert(s, ctx.member.id, { notify: cur.notify, quietOn: q.on, quietFrom: q.from, quietTo: q.to });
    await audit(s, ctx, "settings.quiet_hours", q.on ? `Set quiet hours ${q.from}–${q.to}` : "Turned quiet hours off");
    return q;
  });
}

/** Picks a country: currency, time zone and formats follow it (market packs). Posts keep their instants. */
export async function setCountry(deps: ServiceDeps, ctx: WorkspaceCtx, country: string): Promise<Workspace> {
  const offered = await deps.settings.get();
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const w = await workspacesRepo.getCurrent(s);
    if (!w) throw new HttpError("not_found", "That workspace no longer exists.");
    // (AD2) a market pack staff switched off: only the workspaces already in it can pick its countries
    const r = regionOffered(offered, country, w.regionMarket);
    if (!r) throw new HttpError("invalid", "That country isn't available yet.", { country: "unknown" });
    await workspacesRepo.update(s, {
      regionMarket: w.regionMarket ?? r.market,
      regionCountry: r.country,
      timezone: r.timezone,
      currency: r.currency,
      locale: r.locale,
      timeFormat: r.timeFormat,
      weekStart: r.weekStart,
    });
    await audit(s, ctx, "workspace.region_changed", `Set the region to ${r.country} · ${r.currency}`, { type: "workspace", id: ctx.workspaceId });
    return view(s, deps.clock.now());
  });
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "workspace";

/** Everything in this workspace as one JSON file. Posts and campaigns join when their areas are real (B6);
 *  B12 replaces this with a job that emails a ZIP link. */
export function exportAll(deps: ServiceDeps, ctx: WorkspaceCtx): Promise<{ filename: string; data: Record<string, unknown> }> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const ws = await view(s, deps.clock.now());
    const w = await workspacesRepo.getCurrent(s);
    const tz = w ? tzOf(w) : "UTC";
    const people = (await membersRepo.views(s)).map((m, i) => toMember(m, tz, i));
    const products = (await productsRepo.list(s)).map((r) => toProduct(r));
    const log = (await auditRepo.list(s, 10_000)).map((a) => toAudit(a, tz));
    await audit(s, ctx, "workspace.exported", "Exported all data");
    return {
      filename: `${slug(ws.name)}-export.json`,
      data: { workspace: ws, members: people.map((m) => ({ name: m.name, role: m.role })), products, audit: log },
    };
  });
}

/** Marks the workspace for deletion after the owner typed its exact name; everyone loses access at once and the
 *  person moves to another of their workspaces. The data is deleted after the grace period (B12). */
export async function deleteWorkspace(deps: ServiceDeps, ctx: WorkspaceCtx, confirmName: string): Promise<{ deleted: string; now: string; nowId: string }> {
  const others = (await withSystem(deps.db, (s) => systemRepo.membershipsForUser(s, ctx.user.id))).filter((m) => m.workspaceId !== ctx.workspaceId);
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const w = await workspacesRepo.getCurrent(s);
    if (!w) throw new HttpError("not_found", "That workspace no longer exists.");
    if (confirmName.trim() !== w.name) throw new HttpError("invalid", `Type ${w.name} to confirm.`, { confirmName: "mismatch" });
    const next = others[0];
    if (!next) throw new HttpError("conflict", "This is your only workspace. Cancel your plan instead.");
    const now = deps.clock.now();
    await workspacesRepo.update(s, { status: "deletion_pending", deletionAt: new Date(now.getTime() + DELETE_GRACE_DAYS * 864e5) });
    await audit(s, ctx, "workspace.deletion_requested", `Asked to delete the workspace (in ${DELETE_GRACE_DAYS} days)`, { type: "workspace", id: ctx.workspaceId });
    return { deleted: w.name, now: next.name, nowId: next.workspaceId };
  });
}
