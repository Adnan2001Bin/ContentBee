/* What a page may load before anyone signs in, without pulling the whole API (and the bundled demo data) into the first
   page load: a small HTTP client with no workspace, and (AD2) the product settings customers' browsers may know. A plain
   module (not "use client"), so a server page can prefetch with the same key. */
import type { PublicSettings } from "@contentbee/shared/rules/system-settings";
import { createHttpClient } from "./real/client";
import { modeForArea, readApiModeEnv } from "./real/mode";

export const publicHttp = createHttpClient({ baseUrl: process.env.NEXT_PUBLIC_API_URL ?? "", workspaceId: () => undefined });
/** The API, loaded only when it is needed. */
export const lazyApi = async () => (await import("@/lib/api")).api;

export const systemSettingsKey = ["system", "settings"] as const;
export const systemSettingsAreReal = () => modeForArea("system", readApiModeEnv()) === "real";
export const loadSystemSettings = async (): Promise<PublicSettings> => (systemSettingsAreReal() ? publicHttp.call<PublicSettings>("system.settings") : (await lazyApi()).system.settings());
