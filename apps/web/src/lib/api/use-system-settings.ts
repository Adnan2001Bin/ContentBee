"use client";
/* (AD2) The product settings in force: the free trial on offer, the caption languages and market packs that are on, the
   switches. The one way the web reads them, on the public pages and in the app; staff change them in Admin → Settings and
   Plans. Until they are loaded, or when they can't be, the code's own defaults. */
import { useQuery } from "@tanstack/react-query";
import { DEFAULT_PUBLIC_SETTINGS, type PublicSettings } from "@contentbee/shared/rules/system-settings";
import { loadSystemSettings, systemSettingsAreReal, systemSettingsKey } from "./public";

export function useSystemSettings(): PublicSettings {
  // the demo's only change through its own admin pages, which refresh them
  return useQuery({ queryKey: systemSettingsKey, queryFn: loadSystemSettings, staleTime: systemSettingsAreReal() ? 5 * 60_000 : Infinity }).data ?? DEFAULT_PUBLIC_SETTINGS;
}

/** Which caption languages this workspace may pick: the ones that are on, and the ones it already uses (`had`) keep working. */
export function useOfferedLanguage(had: readonly string[] = []): (l: { code: string }) => boolean {
  const on = useSystemSettings().captionLanguages;
  return (l) => on.includes(l.code) || had.includes(l.code);
}
