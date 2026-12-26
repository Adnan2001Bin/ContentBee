/* (AD2) Product-wide settings staff change in the admin area (Settings, and the free trial on the Plans page). Stored as
   key → value rows (`admin_settings`); anything missing or malformed falls back to the code default here, so an empty
   table is a working product. The API, the worker, the mock and the web all read them through this file: `settingsFrom`
   for the stored rows, `switchOn` for a switch, `publicSettings` for what customers' browsers may know. */
import { languages } from "../markets/languages";
import { markets } from "../markets/registry";
import type { Language, MarketId, MarketPack, WorkspaceRegion } from "../markets/types";
import { TRIAL, trialOffer, type TrialOffer, type TrialSettings } from "./billing";
import { cleanTrialEdit, trialEditProblems, type TrialEdit } from "./plan-edit";
import { BRAND } from "../brand";

/* ---------- feature switches ---------- */

export type SwitchDef = {
  id: string;
  label: string;
  description: string;
  /** The code default. */
  on: boolean;
  /** The server setting that can force it off (the switch can only turn off what the server allows). */
  env: string;
};
export const SWITCHES = [
  {
    id: "browser_posting",
    label: "Posting from the customer's browser",
    description: `Off: nothing goes to any ${BRAND.name} extension (posts, comment replies, reading). Due posts wait, then fail with the reason. Customers see that it's switched off on their Accounts page.`,
    on: true,
    env: "BROWSER_ROUTE_ENABLED",
  },
  {
    id: "weekly_research",
    label: "Weekly automatic research",
    description: "Off: the AI doesn't research, plan next week, check trends or write the learning report by itself. Customers can still press Run again.",
    on: true,
    env: "AI_RESEARCH_AUTORUN",
  },
] as const satisfies readonly SwitchDef[];
export type SwitchId = (typeof SWITCHES)[number]["id"];
export const SWITCH_IDS = SWITCHES.map((s) => s.id) as [SwitchId, ...SwitchId[]];

/** Set where the server runs (.env), never in the admin area: secrets, infrastructure, or parts that are wired once at
 *  start-up. The Settings page lists them with their state so nobody looks for a switch. */
export const SERVER_FLAGS = [
  { id: "billing_provider", label: "Payments", env: "BILLING_PROVIDER", why: "Needs the payment provider's keys." },
  { id: "ai_provider", label: "AI", env: "AI_PROVIDER", why: "Needs the AI provider's key. The spending caps (AI_*_CAP_USD) are the safety net and stay on the server too." },
  { id: "google_sign_in", label: "Sign in with Google", env: "GOOGLE_CLIENT_ID", why: "Needs Google's client id and secret." },
  { id: "telegram", label: "Telegram bot", env: "TELEGRAM_BOT_TOKEN", why: "Needs the bot's token." },
  { id: "meta_app", label: "Official platform connection", env: "META_APP_ID", why: "Needs the platform app's id and secret." },
  { id: "image_engine", label: "Image engine", env: "IMAGE_ENGINE_ENABLED", why: "Kept for later (owner decision): its routes and jobs are wired at start-up." },
  { id: "video_maker", label: "Video maker", env: "VIDEO_MAKER_ENABLED", why: "Kept for later (owner decision): its routes and jobs are wired at start-up." },
] as const;
export type ServerFlagId = (typeof SERVER_FLAGS)[number]["id"];

/* ---------- AI cost alerts ---------- */

/** Warn staff when a UTC day's AI cost passes these (US dollars, the unit of the usage records); null: no warning. They
 *  stop nothing: the caps in the server's environment do. */
export type AiAlerts = { workspaceDailyUsd: number | null; totalDailyUsd: number | null };
export const AI_ALERTS: AiAlerts = { workspaceDailyUsd: 2, totalDailyUsd: 10 };
export const AI_ALERT_MAX = 100_000;

/* ---------- the settings ---------- */

export type SystemSettings = {
  switches: Record<SwitchId, boolean>;
  trial: TrialSettings;
  aiAlerts: AiAlerts;
  /** Caption languages staff switched off (registry codes). */
  captionsOff: string[];
  /** Market packs staff switched off. */
  marketsOff: MarketId[];
};
export const SETTING_KEYS = ["switches", "trial", "ai_alerts", "captions_off", "markets_off"] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** The settings in force from the stored rows (code defaults for everything missing or malformed). */
export function settingsFrom(rows: Iterable<{ key: string; value: unknown }>): SystemSettings {
  const by = new Map([...rows].map((r) => [r.key, r.value]));
  const sw = obj(by.get("switches"));
  const alerts = obj(by.get("ai_alerts"));
  const amount = (v: unknown, fallback: number | null) => (v === null ? null : typeof v === "number" && v > 0 && v <= AI_ALERT_MAX ? v : fallback);
  return {
    switches: Object.fromEntries(SWITCHES.map((s) => [s.id, typeof sw[s.id] === "boolean" ? sw[s.id] : s.on])) as Record<SwitchId, boolean>,
    trial: trialFrom(by.get("trial")),
    aiAlerts: {
      workspaceDailyUsd: "workspaceDailyUsd" in alerts ? amount(alerts.workspaceDailyUsd, AI_ALERTS.workspaceDailyUsd) : AI_ALERTS.workspaceDailyUsd,
      totalDailyUsd: "totalDailyUsd" in alerts ? amount(alerts.totalDailyUsd, AI_ALERTS.totalDailyUsd) : AI_ALERTS.totalDailyUsd,
    },
    captionsOff: captionsOffFrom(strings(by.get("captions_off"))),
    marketsOff: marketsOffFrom(strings(by.get("markets_off"))),
  };
}

/** The trial settings in a stored value; the whole value falls back to the defaults when any part of it is invalid. */
export function trialFrom(value: unknown): TrialSettings {
  if (!value || typeof value !== "object") return TRIAL;
  const v = obj(value);
  const num = (k: keyof TrialEdit) => (typeof v[k] === "number" ? (v[k] as number) : Number.NaN);
  const e: TrialEdit = {
    days: num("days"), posts: num("posts"), workspaces: num("workspaces"), seats: num("seats"), researchRuns: num("researchRuns"), weekPlans: num("weekPlans"), aiCapUsd: num("aiCapUsd"),
    remindDays: Array.isArray(v.remindDays) ? v.remindDays.map(Number) : [],
  };
  return Object.keys(trialEditProblems(e)).length ? TRIAL : { ...cleanTrialEdit(e), featuresOf: TRIAL.featuresOf };
}

const captionsOffFrom = (codes: string[]) => {
  const all = languages.captionLanguages().map((l) => l.code);
  const off = all.filter((c) => codes.includes(c));
  return off.length < all.length ? off : [];
};
const marketsOffFrom = (ids: string[]) => markets.enabled().filter((p) => !p.default && ids.includes(p.id)).map((p) => p.id);

/** The code defaults (nothing stored). */
export const DEFAULT_SETTINGS: SystemSettings = settingsFrom([]);

/** Is a switch on? `env`: what the server's own setting allows (false: off whatever the switch says). */
export const switchOn = (s: Pick<SystemSettings, "switches">, id: SwitchId, env = true): boolean => env && s.switches[id];

/** A part of the server's config whose `enabled` follows a switch from now on, read each time it is asked (so nothing
 *  that holds the config has to be told). What the server set stays the upper bound. Don't spread the result: a copy
 *  keeps the value of that moment. */
export function followSwitch<C extends { enabled: boolean }>(config: C, id: SwitchId, current: () => Pick<SystemSettings, "switches">): C {
  return Object.defineProperty({ ...config }, "enabled", { enumerable: true, get: () => switchOn(current(), id, config.enabled) });
}

/* ---------- caption languages and market packs ---------- */

/** The caption languages a workspace may add now (what it already uses keeps working). */
export const captionLanguagesOn = (s: Pick<SystemSettings, "captionsOff">): Language[] => languages.captionLanguages().filter((l) => !s.captionsOff.includes(l.code));
/** The market packs new workspaces may pick a country from. */
export const marketsOn = (s: Pick<SystemSettings, "marketsOff">): MarketPack[] => markets.enabled().filter((p) => !s.marketsOff.includes(p.id));
export const regionsOn = (s: Pick<SystemSettings, "marketsOff">): WorkspaceRegion[] => markets.regions().filter((r) => !s.marketsOff.includes(r.market));
/** A country's region when it is on offer, or in the pack the workspace is already in (`own`); else null. */
export function regionOffered(s: Pick<SystemSettings, "marketsOff">, country: string, own?: string | null): WorkspaceRegion | null {
  const r = markets.regionFor(country);
  return r && (!s.marketsOff.includes(r.market) || r.market === own) ? r : null;
}
/** The caption languages a workspace may have: the ones on offer and the ones it already uses. */
export const captionCodes = (s: Pick<SystemSettings, "captionsOff">, had: readonly string[] = []): string[] =>
  languages.captionLanguages().map((l) => l.code).filter((c) => !s.captionsOff.includes(c) || had.includes(c));

/** Codes added to a workspace's caption languages that are off now (empty: fine). Codes it already had are never refused. */
export const captionsRefused = (s: Pick<SystemSettings, "captionsOff">, wanted: readonly string[], had: readonly string[]): string[] => wanted.filter((c) => s.captionsOff.includes(c) && !had.includes(c));

/** What is wrong with the lists of languages and packs to switch off, by field (empty: nothing). */
export function registryProblems(p: { captionsOff?: readonly string[]; marketsOff?: readonly string[] }): { captionsOff?: string; marketsOff?: string } {
  const out: { captionsOff?: string; marketsOff?: string } = {};
  const caption = languages.captionLanguages().map((l) => l.code);
  if (p.captionsOff) {
    if (p.captionsOff.some((c) => !caption.includes(c))) out.captionsOff = "Only languages the AI writes captions in can be switched.";
    else if (caption.every((c) => p.captionsOff!.includes(c))) out.captionsOff = "Keep at least one caption language on.";
  }
  if (p.marketsOff) {
    const packs = markets.enabled();
    if (p.marketsOff.some((id) => !packs.some((m) => m.id === id))) out.marketsOff = "Only market packs that are ready can be switched.";
    else if (packs.some((m) => m.default && p.marketsOff!.includes(m.id))) out.marketsOff = "The default pack stays on.";
  }
  return out;
}

/* ---------- what customers' browsers may know ---------- */

export type PublicSettings = {
  /** Caption languages that are on (codes). */
  captionLanguages: string[];
  /** Market packs that are on (ids). */
  markets: string[];
  switches: Record<SwitchId, boolean>;
  trial: TrialOffer;
};
export const publicSettings = (s: SystemSettings, env: Partial<Record<SwitchId, boolean>> = {}): PublicSettings => ({
  captionLanguages: captionLanguagesOn(s).map((l) => l.code),
  markets: marketsOn(s).map((m) => m.id),
  switches: Object.fromEntries(SWITCHES.map((d) => [d.id, switchOn(s, d.id, env[d.id] ?? true)])) as Record<SwitchId, boolean>,
  trial: trialOffer(s.trial),
});
export const DEFAULT_PUBLIC_SETTINGS: PublicSettings = publicSettings(DEFAULT_SETTINGS);
