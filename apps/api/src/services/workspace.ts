/* The workspace (api.md §2.2, core): read it, change it (autosave), posting mode per platform, pause and resume. */
import { imageEngineOn } from "@contentbee/config";
import { mediaRepo, withWorkspace, workspacesRepo, type ScopedTx } from "@contentbee/db";
import { languages } from "@contentbee/shared/markets/languages";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import type { BrandColor, ColorRole } from "@contentbee/shared/rules/brand-colors";
import { wallTimeToInstant } from "@contentbee/shared/rules/format";
import { initialsOf } from "@contentbee/shared/rules/initials";
import { captionsRefused } from "@contentbee/shared/rules/system-settings";
import type { BrandKit, OpeningHours, PublishMode, Workspace } from "@contentbee/shared/types";
import type { WorkspaceRegion } from "@contentbee/shared/markets/types";
import { HttpError } from "../errors";
import { accessOf, needGate } from "./billing";
import { isUuid, type WorkspaceCtx } from "../plugins/contract";
import { audit, type ServiceDeps } from "./common";
import { toImageRef } from "./media";
import { toWorkspace, tzOf } from "./views";

/** The brand kit page keeps a positional colour list; stored colours keep their role (the seed's order for new positions). */
const ROLE_ORDER: ColorRole[] = ["primary", "secondary", "background", "text", "accent"];

export async function view(s: ScopedTx, now: Date): Promise<Workspace> {
  const w = await workspacesRepo.getCurrent(s);
  if (!w) throw new HttpError("not_found", "That workspace no longer exists.");
  const kit = await workspacesRepo.brandKit(s);
  const files = await mediaRepo.getMany(s, [kit?.logoMediaId, kit?.logoDarkMediaId].filter((x): x is string => !!x));
  const ref = (id?: string | null) => {
    const m = id ? files.find((f) => f.id === id) : undefined;
    return m ? toImageRef(m) : null;
  };
  // (I1) the server's IMAGE_ENGINE_ENABLED, so the app shows the image engine's buttons only when it is on
  return { ...toWorkspace(w, await workspacesRepo.modes(s), kit, now, { logo: ref(kit?.logoMediaId), logoDark: ref(kit?.logoDarkMediaId) }), imageEngine: imageEngineOn(), access: await accessOf(s, now), ...(w.suspendedAt ? { suspended: true } : {}) };
}

/** A logo the brand kit may use: a ready logo or image of this workspace. null clears it. */
async function logoId(s: ScopedTx, ref: { id: string } | null | undefined): Promise<string | null | undefined> {
  if (ref === undefined) return undefined;
  if (ref === null) return null;
  const m = isUuid(ref.id) ? await mediaRepo.get(s, ref.id) : null;
  if (!m || m.status !== "ready" || m.parentId || m.kind === "video") throw new HttpError("invalid", "That logo isn't ready yet. Upload it again.", { logo: "not_ready" });
  return m.id;
}

export function get(deps: ServiceDeps, ctx: WorkspaceCtx): Promise<Workspace> {
  return withWorkspace(deps.db, ctx.workspaceId, (s) => view(s, deps.clock.now()));
}

export type WorkspacePatch = Partial<
  Pick<Workspace, "name" | "category" | "color" | "city" | "about" | "audience" | "hours" | "openingHours" | "delivery" | "ordersByInbox" | "logoOnPosts" | "website" | "phone" | "languages" | "features">
> & { brand?: Partial<BrandKit>; region?: Partial<Omit<WorkspaceRegion, "market">> & { market?: string }; what?: string };

/** Time zone, currency and locale must be ones the runtime knows (Intl), or dates and prices can't be shown. */
function checkRegion(r: Partial<Omit<WorkspaceRegion, "market">>) {
  const bad = (field: string, msg: string) => new HttpError("invalid", msg, { [field]: "unknown" });
  if (r.timezone !== undefined) {
    try {
      new Intl.DateTimeFormat("en", { timeZone: r.timezone });
    } catch {
      throw bad("timezone", "That time zone isn't known.");
    }
  }
  if (r.currency !== undefined) {
    if (!/^[A-Z]{3}$/.test(r.currency)) throw bad("currency", "That currency isn't known.");
    try {
      new Intl.NumberFormat("en", { style: "currency", currency: r.currency });
    } catch {
      throw bad("currency", "That currency isn't known.");
    }
  }
  if (r.locale !== undefined) {
    try {
      if (Intl.getCanonicalLocales(r.locale).length !== 1) throw new Error("x");
    } catch {
      throw bad("locale", "That number and date format isn't known.");
    }
  }
}

const LABEL: Record<string, string> = { openingHours: "opening hours", ordersByInbox: "orders by message", logoOnPosts: "logo on posts", brand: "brand kit", languages: "languages", features: "platforms shown", region: "region" };

export async function update(deps: ServiceDeps, ctx: WorkspaceCtx, input: WorkspacePatch): Promise<Workspace> {
  const { what, ...patch } = input;
  if (patch.region) checkRegion(patch.region);
  const offered = await deps.settings.get();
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
      // (AD2) a language staff switched off can't be added; a workspace that uses it keeps it
      const off = captionsRefused(offered, captions, (await workspacesRepo.getCurrent(s))?.captionLanguages ?? [])[0];
      if (off) throw new HttpError("invalid", `Captions in ${languages.get(off).name} aren't available right now.`, { languages: "off" });
      row.captionLanguages = captions;
      row.defaultLanguage = captions.includes(patch.languages.default) ? patch.languages.default : captions[0];
      row.languagePerPlatform = patch.languages.perPlatform ?? {};
    }
    if (patch.features) row.featureSwitches = patch.features;
    // The country (and market) change only through settings.setCountry, which brings the country's defaults.
    if (patch.region) {
      const r = patch.region;
      if (r.timezone !== undefined) row.timezone = r.timezone;
      if (r.currency !== undefined) row.currency = r.currency;
      if (r.locale !== undefined) row.locale = r.locale;
      if (r.timeFormat !== undefined) row.timeFormat = r.timeFormat;
      if (r.weekStart !== undefined) row.weekStart = r.weekStart;
    }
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
        ...(b.logo !== undefined ? { logoMediaId: await logoId(s, b.logo) } : {}),
        ...(b.logoDark !== undefined ? { logoDarkMediaId: await logoId(s, b.logoDark) } : {}),
      });
    }

    const changed = Object.keys(patch).filter((k) => k !== "hours");
    // `what` is the page's own words for the change (settings), else the fields' names.
    const text = what?.trim() || changed.map((k) => LABEL[k] ?? k).join(", ");
    if (changed.length) await audit(s, ctx, "workspace.updated", `Changed ${text}`, { type: "workspace", id: ctx.workspaceId });
    return view(s, deps.clock.now());
  });
}

export async function setMode(deps: ServiceDeps, ctx: WorkspaceCtx, platform: string, mode: PublishMode): Promise<Workspace> {
  const m = registry.list({ includeMock: true, statuses: ["enabled", "beta", "coming_soon", "off"] }).find((x) => x.id === platform);
  if (!m) throw new HttpError("invalid", "That platform doesn't exist.");
  if (m.status !== "enabled" && m.status !== "beta") throw new HttpError("invalid", `${m.name} is coming soon.`);
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    // (B11a) Autopilot is a Growth feature (Approval mode is on every plan)
    if (mode === "autopilot") await needGate(s, "autopilot");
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
