/* (AD2) The admin Settings page: feature switches, caption languages and market packs on offer, the AI cost alerts, and
   the announcement banners customers see. Settings live in `admin_settings` (one value per key, code defaults for the
   rest) and are read everywhere through `settingsReader` (shared/rules/system-settings.ts): at once in this process,
   within seconds in the others. A switch can only turn off what the server's own environment allows. */
import type { z } from "zod";
import { adminBusinessRepo, adminRepo, announcementsRepo, billingRepo, settingsRepo, withSystem, type SystemTx } from "@contentbee/db";
import type { AdminSettingsSchema, AnnouncementInputSchema, SettingsPatchSchema } from "@contentbee/shared/contract";
import { languages } from "@contentbee/shared/markets/languages";
import { markets } from "@contentbee/shared/markets/registry";
import { adminWorkspaceName } from "@contentbee/shared/rules/admin-permissions";
import { announcementProblems, announcementState, type AnnouncementEdit, type AnnouncementRule } from "@contentbee/shared/rules/announcements";
import { changedFields } from "@contentbee/shared/rules/plan-edit";
import { registryProblems, SERVER_FLAGS, SWITCHES, type SettingKey, type SystemSettings } from "@contentbee/shared/rules/system-settings";
import { HttpError } from "../errors";
import { isUuid } from "../plugins/contract";
import { recordIn } from "./audit";
import type { AdminDeps, StaffCtx } from "./gate";
import { iso } from "./services";

type Settings = z.infer<typeof AdminSettingsSchema>;
type Patch = z.infer<typeof SettingsPatchSchema>;
type AnnouncementInput = z.infer<typeof AnnouncementInputSchema>;

/** Banners listed on the page (the newest start first). */
const ANNOUNCEMENTS_LISTED = 50;

export async function settings(d: AdminDeps): Promise<Settings> {
  const now = d.clock.now();
  return withSystem(d.db, async (s) => {
    const cur = await settingsRepo.load(s);
    const inLanguage = await adminBusinessRepo.captionLanguageUse(s);
    const inMarket = await adminBusinessRepo.marketUse(s);
    const list = await announcementsRepo.list(s, ANNOUNCEMENTS_LISTED);
    const plans = await billingRepo.catalogue(s);
    const label = async (a: { audience: string; audienceId: string | null }) => {
      if (a.audience === "all") return "Everyone";
      if (a.audience === "plan") return plans.find((p) => p.id === a.audienceId)?.name ?? "A plan that is gone";
      const w = isUuid(a.audienceId ?? undefined) ? await adminRepo.workspaceName(s, a.audienceId!) : null;
      return w ? adminWorkspaceName(w) : "A workspace that is gone";
    };
    const announcements: Settings["announcements"] = [];
    for (const a of list) {
      const rule = { startsAt: iso(a.startsAt)!, endsAt: iso(a.endsAt) };
      announcements.push({ id: a.id, text: a.text, level: a.level as AnnouncementRule["level"], audience: a.audience as AnnouncementRule["audience"], audienceId: a.audienceId, audienceLabel: await label(a), ...rule, state: announcementState(rule, now), updatedAt: iso(a.updatedAt)! });
    }
    return {
      at: now.toISOString(),
      switches: SWITCHES.map((x) => ({ id: x.id, on: cur.switches[x.id], server: d.services.switchBounds[x.id] ?? true })),
      server: SERVER_FLAGS.map((f) => ({ id: f.id, on: d.flags[f.id] ?? false })),
      captionLanguages: languages.list().map((l) => ({ code: l.code, name: l.name, native: l.native, state: !l.captions ? ("coming" as const) : cur.captionsOff.includes(l.code) ? ("off" as const) : ("on" as const), workspaces: inLanguage.get(l.code) ?? 0 })),
      markets: markets.list().map((m) => ({ id: m.id, name: m.name, state: !markets.enabled().includes(m) ? ("coming" as const) : cur.marketsOff.includes(m.id) ? ("off" as const) : ("on" as const), fixed: !!m.default, countries: m.regions.length, workspaces: inMarket.get(m.id) ?? 0 })),
      aiAlerts: cur.aiAlerts,
      announcements,
    };
  });
}

/** What each part of a change is stored under, with the values before and after (only what really changes). */
function changesOf(cur: SystemSettings, p: Patch): { key: SettingKey; value: unknown; changes: Record<string, { from: unknown; to: unknown }> }[] {
  const out: { key: SettingKey; value: unknown; changes: Record<string, { from: unknown; to: unknown }> }[] = [];
  const add = (key: SettingKey, value: unknown, changes: Record<string, { from: unknown; to: unknown }>) => {
    if (Object.keys(changes).length) out.push({ key, value, changes });
  };
  if (p.switches) {
    const next = { ...cur.switches, ...p.switches };
    add("switches", next, changedFields(cur.switches, next));
  }
  if (p.captionsOff) {
    const next = languages.captionLanguages().map((l) => l.code as string).filter((c) => p.captionsOff!.includes(c));
    add("captions_off", next, changedFields<Record<string, unknown>>({ captionsOff: cur.captionsOff }, { captionsOff: next }));
  }
  if (p.marketsOff) {
    const next = markets.enabled().map((m) => m.id as string).filter((id) => p.marketsOff!.includes(id));
    add("markets_off", next, changedFields<Record<string, unknown>>({ marketsOff: cur.marketsOff }, { marketsOff: next }));
  }
  if (p.aiAlerts) add("ai_alerts", p.aiAlerts, changedFields(cur.aiAlerts, p.aiAlerts));
  return out;
}

export async function updateSettings(d: AdminDeps, c: StaffCtx, patch: Patch): Promise<Settings> {
  const problems = registryProblems({ ...(patch.captionsOff ? { captionsOff: patch.captionsOff } : {}), ...(patch.marketsOff ? { marketsOff: patch.marketsOff } : {}) });
  const first = Object.values(problems)[0];
  if (first) throw new HttpError("invalid", first, problems as Record<string, string>);
  await withSystem(d.db, async (s) => {
    const parts = changesOf(await settingsRepo.load(s), patch);
    if (!parts.length) return;
    for (const p of parts) await settingsRepo.put(s, p.key, p.value, c.user.id, d.clock.now());
    await recordIn(s, d, c, { permission: "settings.manage", action: "settings.changed", targetType: "setting", targetId: parts.map((p) => p.key).join(","), targetLabel: "Product settings", reason: patch.reason, detail: { changes: Object.assign({}, ...parts.map((p) => p.changes)) } });
  });
  // this process at once; the browser gateway tells the connected extensions on its next look
  await d.services.settings.refresh();
  return settings(d);
}

/* ---------- announcement banners ---------- */

const editOf = (a: AnnouncementInput): AnnouncementEdit => ({ text: a.text.trim(), level: a.level, audience: a.audience, audienceId: a.audience === "all" ? null : a.audienceId || null, startsAt: new Date(a.startsAt).toISOString(), endsAt: a.endsAt ? new Date(a.endsAt).toISOString() : null });

/** The checked banner, ready to store. */
async function checked(s: SystemTx, input: AnnouncementInput): Promise<AnnouncementEdit> {
  const edit = editOf(input);
  const problems: Record<string, string> = { ...announcementProblems(edit) };
  if (edit.audienceId && !problems.audienceId) {
    const there = edit.audience === "plan" ? (await billingRepo.catalogue(s)).some((p) => p.id === edit.audienceId) : isUuid(edit.audienceId) && !!(await adminRepo.workspaceName(s, edit.audienceId));
    if (!there) problems.audienceId = edit.audience === "plan" ? "That plan doesn't exist." : "That workspace doesn't exist.";
  }
  const first = Object.values(problems)[0];
  if (first) throw new HttpError("invalid", first, problems);
  return edit;
}
const stored = (e: AnnouncementEdit) => ({ ...e, startsAt: new Date(e.startsAt), endsAt: e.endsAt ? new Date(e.endsAt) : null });
const label = (text: string) => (text.length > 80 ? `${text.slice(0, 79).trimEnd()}…` : text);
const target = { permission: "settings.manage", targetType: "announcement" };

export async function createAnnouncement(d: AdminDeps, c: StaffCtx, input: AnnouncementInput): Promise<Settings> {
  await withSystem(d.db, async (s) => {
    const edit = await checked(s, input);
    const row = await announcementsRepo.create(s, stored(edit), d.clock.now());
    await recordIn(s, d, c, { ...target, action: "announcement.created", targetId: row.id, targetLabel: label(edit.text), reason: input.reason, detail: { ...edit } });
  });
  return settings(d);
}

const gone = () => new HttpError("not_found", "That announcement no longer exists.");

export async function updateAnnouncement(d: AdminDeps, c: StaffCtx, id: string, input: AnnouncementInput): Promise<Settings> {
  await withSystem(d.db, async (s) => {
    const row = isUuid(id) ? await announcementsRepo.byId(s, id) : null;
    if (!row) throw gone();
    const edit = await checked(s, input);
    const before: AnnouncementEdit = { text: row.text, level: row.level as AnnouncementEdit["level"], audience: row.audience as AnnouncementEdit["audience"], audienceId: row.audienceId, startsAt: iso(row.startsAt)!, endsAt: iso(row.endsAt) };
    const changes = changedFields<Record<string, unknown>>(before, edit);
    if (!Object.keys(changes).length) return;
    await announcementsRepo.update(s, id, stored(edit), d.clock.now());
    await recordIn(s, d, c, { ...target, action: "announcement.changed", targetId: id, targetLabel: label(edit.text), reason: input.reason, detail: { changes } });
  });
  return settings(d);
}

export async function deleteAnnouncement(d: AdminDeps, c: StaffCtx, id: string, reason: string): Promise<Settings> {
  await withSystem(d.db, async (s) => {
    const row = isUuid(id) ? await announcementsRepo.byId(s, id) : null;
    if (!row || !(await announcementsRepo.remove(s, id))) throw gone();
    await recordIn(s, d, c, { ...target, action: "announcement.deleted", targetId: id, targetLabel: label(row.text), reason, detail: { text: row.text, level: row.level, audience: row.audience, audienceId: row.audienceId } });
  });
  return settings(d);
}
