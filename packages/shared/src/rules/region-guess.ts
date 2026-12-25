/* A starting region for a new workspace, guessed from the browser (time zone and language) at sign-up.
   Onboarding shows it and the owner can change it, so a wrong guess costs one click. Nothing here is a product default:
   the candidates are the regions the workspace may choose (the region list), and the first one is only the last resort. */
import type { WorkspaceRegion } from "../markets/types";
import { languages } from "../markets/languages";

export type RegionHint = { timezone?: string; locale?: string };

const validZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

/** Picks a region from `options`: same time zone first, then the same locale, then the same country code, then the first option. */
export function guessRegion(hint: RegionHint, options: readonly WorkspaceRegion[]): WorkspaceRegion {
  if (!options.length) throw new Error("guessRegion: no region options");
  const tz = hint.timezone && validZone(hint.timezone) ? hint.timezone : undefined;
  const locale = hint.locale?.trim();
  const country = locale?.split(/[-_]/)[1]?.toUpperCase();
  const byZone = tz ? options.find((r) => r.timezone === tz) : undefined;
  const byLocale = locale ? options.find((r) => r.locale.toLowerCase() === locale.toLowerCase()) : undefined;
  const byCountry = country ? options.find((r) => r.locale.split("-")[1]?.toUpperCase() === country) : undefined;
  const pick = byZone ?? byLocale ?? byCountry ?? options[0];
  // Keep the browser's own zone when it is valid and the pick came from the locale (same country, another zone).
  return { ...pick, timezone: !byZone && tz && (byLocale || byCountry) ? tz : pick.timezone };
}

/** The first caption language: the browser language when the AI writes it, else the region's language, else the first
 *  caption language. `caption`: (AD2) the ones that are on now (staff can switch some off). */
export function guessCaptionLanguage(hint: RegionHint, region: WorkspaceRegion, caption: readonly string[] = languages.captionLanguages().map((l) => l.code)): string {
  const fromBrowser = hint.locale?.split(/[-_]/)[0]?.toLowerCase();
  const fromRegion = region.locale.split("-")[0].toLowerCase();
  if (fromBrowser && caption.includes(fromBrowser)) return fromBrowser;
  if (caption.includes(fromRegion)) return fromRegion;
  return caption[0];
}

/** The stored region fields of a workspace (its database row). */
export type StoredRegion = {
  timezone: string | null;
  currency: string | null;
  locale: string | null;
  regionMarket: string | null;
  regionCountry: string | null;
  timeFormat: string | null;
  weekStart: string | null;
};

/** The workspace's region from its stored fields; a workspace still in setup without one gets the same guess sign-up
 *  would make. Used by the API's views and the Telegram bot. */
export function regionOfStored(w: StoredRegion, options: readonly WorkspaceRegion[]): WorkspaceRegion {
  if (w.timezone && w.currency && w.locale) {
    const fallback = guessRegion({ timezone: w.timezone, locale: w.locale }, options);
    return {
      market: (w.regionMarket ?? fallback.market) as WorkspaceRegion["market"],
      country: w.regionCountry ?? fallback.country,
      timezone: w.timezone,
      currency: w.currency,
      locale: w.locale,
      timeFormat: (w.timeFormat ?? fallback.timeFormat) as WorkspaceRegion["timeFormat"],
      weekStart: (w.weekStart ?? fallback.weekStart) as WorkspaceRegion["weekStart"],
    };
  }
  return guessRegion({}, options);
}
