/* The workspace (api.md §2.2, core): read it, change it (autosave), posting mode per platform, pause and resume. */
import { withWorkspace, workspacesRepo, type ScopedTx } from "@contentbee/db";
import { languages } from "@contentbee/shared/markets/languages";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import type { BrandColor, ColorRole } from "@contentbee/shared/rules/brand-colors";
import { wallTimeToInstant } from "@contentbee/shared/rules/format";
import { initialsOf } from "@contentbee/shared/rules/initials";
import type { BrandKit, OpeningHours, PublishMode, Workspace } from "@contentbee/shared/types";
import { HttpError } from "../errors";
import type { WorkspaceCtx } from "../plugins/contract";
import { audit, type ServiceDeps } from "./common";
import { toWorkspace, tzOf } from "./views";

/** The brand kit page keeps a positional colour list; stored colours keep their role (the seed's order for new positions). */
const ROLE_ORDER: ColorRole[] = ["primary", "secondary", "background", "text", "accent"];

export async function view(s: ScopedTx, now: Date): Promise<Workspace> {
  const w = await workspacesRepo.getCurrent(s);
  if (!w) throw new HttpError("not_found", "That workspace no longer exists.");
  return toWorkspace(w, await workspacesRepo.modes(s), await workspacesRepo.brandKit(s), now);
}

export function get(deps: ServiceDeps, ctx: WorkspaceCtx): Promise<Workspace> {
  return withWorkspace(deps.db, ctx.workspaceId, (s) => view(s, deps.clock.now()));
}

export type WorkspacePatch = Partial<
  Pick<Workspace, "name" | "category" | "color" | "city" | "about" | "audience" | "hours" | "openingHours" | "delivery" | "ordersByInbox" | "logoOnPosts" | "website" | "phone" | "languages" | "features">
> & { brand?: Partial<BrandKit> };

const LABEL: Record<string, string> = { openingHours: "opening hours", ordersByInbox: "orders by message", logoOnPosts: "logo on posts", brand: "brand kit", languages: "languages", features: "platforms shown" };

export async function update(deps: ServiceDeps, ctx: WorkspaceCtx, patch: WorkspacePatch): Promise<Workspace> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const row: workspacesRepo.WorkspacePatch = {};
    if (patch.name !== undefined) {
      const name = patch.name.trim();
      if (!name) throw new HttpError("invalid", "The workspace needs a name.", { name: "required" });
      row.name = name;
      row.initials = initialsOf(name);
    }
    for (const k of ["category", "color", "city", "about", "audience", "website", "phone", "delivery", "ordersByInbox", "logoOnPosts"] as const) {
      if (patch[k] !== undefined) (row as Record<string, unknown>)[k] = typeof patch[k] === "string" ? (patch[k] as string).trim() : patch[k];
    }
    if (patch.openingHours) row.openingHours = patch.openingHours satisfies OpeningHours[];
    if (patch.languages) {
      const allowed = new Set(languages.captionLanguages().map((l) => l.code));
      const captions = [...new Set(patch.languages.captions)];
      if (!captions.length) throw new HttpError("invalid", "Keep at least one caption language.", { languages: "required" });
      const unknown = captions.find((c) => !allowed.has(c));
      if (unknown) throw new HttpError("invalid", `Captions in “${unknown}” aren't available.`, { languages: "unknown" });
      row.captionLanguages = captions;
      row.defaultLanguage = captions.includes(patch.languages.default) ? patch.languages.default : captions[0];
      row.languagePerPlatform = patch.languages.perPlatform ?? {};
    }
    if (patch.features) row.featureSwitches = patch.features;
    if (Object.keys(row).length) await workspacesRepo.update(s, row);

    if (patch.brand) {
      const kit = await workspacesRepo.brandKit(s);
      const b = patch.brand;
      const old = (kit?.colors ?? []) as BrandColor[];
      await workspacesRepo.upsertBrandKit(s, {
        ...(b.tone !== undefined ? { tone: b.tone } : {}),
        ...(b.colors ? { colors: b.colors.map((hex, i): BrandColor => ({ ...old[i], hex, role: old[i]?.role ?? ROLE_ORDER[i] ?? "accent" })) } : {}),
        ...(b.banned ? { banned: b.banned } : {}),
        ...(b.hashtags ? { hashtags: b.hashtags } : {}),
        ...(b.ctas ? { ctas: b.ctas } : {}),
      });
    }

    const changed = Object.keys(patch).filter((k) => k !== "hours");
    if (changed.length) await audit(s, ctx, "workspace.updated", `Changed ${changed.map((k) => LABEL[k] ?? k).join(", ")}`, { type: "workspace", id: ctx.workspaceId });
    return view(s, deps.clock.now());
  });
}

export async function setMode(deps: ServiceDeps, ctx: WorkspaceCtx, platform: string, mode: PublishMode): Promise<Workspace> {
  const m = registry.list({ includeMock: true, statuses: ["enabled", "beta", "coming_soon", "off"] }).find((x) => x.id === platform);
  if (!m) throw new HttpError("invalid", "That platform doesn't exist.");
  if (m.status !== "enabled" && m.status !== "beta") throw new HttpError("invalid", `${m.name} is coming soon.`);
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    await workspacesRepo.setMode(s, platform as PlatformId, mode);
    await audit(s, ctx, "workspace.mode_changed", `Set ${m.name} to ${mode === "autopilot" ? "Autopilot" : "Approval"}`, { type: "platform", id: platform });
    return view(s, deps.clock.now());
  });
}

export async function pause(deps: ServiceDeps, ctx: WorkspaceCtx, until: string): Promise<Workspace> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const w = await workspacesRepo.getCurrent(s);
    if (!w) throw new HttpError("not_found", "That workspace no longer exists.");
    if (until === "forever") await workspacesRepo.update(s, { pausedForever: true, pausedUntil: null });
    else {
      // A time already past simply means "not paused" (same as the mock).
      await workspacesRepo.update(s, { pausedForever: false, pausedUntil: wallTimeToInstant(until, tzOf(w)) });
    }
    await audit(s, ctx, "workspace.paused", "Paused all posting", { type: "workspace", id: ctx.workspaceId });
    return view(s, deps.clock.now());
  });
}

export async function resume(deps: ServiceDeps, ctx: WorkspaceCtx): Promise<Workspace> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    await workspacesRepo.update(s, { pausedForever: false, pausedUntil: null });
    await audit(s, ctx, "workspace.resumed", "Resumed posting", { type: "workspace", id: ctx.workspaceId });
    return view(s, deps.clock.now());
  });
}
