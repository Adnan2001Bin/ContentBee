/* The API client. Components and hooks import `api` from here, never fixtures.
   Every area is the mock API until its B chunk switches it to real HTTP calls with the same function names
   (NEXT_PUBLIC_API_MODE / NEXT_PUBLIC_API_REAL_AREAS, see lib/api/real/mode.ts). The mock stays for the demo and the tests. */
import { ApiError, mockApi } from "@/mocks/api";
import { composeApi } from "./compose";
import { realApi } from "./real";
import { readApiModeEnv } from "./real/mode";

export const api = composeApi(mockApi, realApi, readApiModeEnv());
export type Api = typeof api;
export { ApiError };
export type { CampaignInput, Period, PeriodResults, PostDraft, PostFilter, ProductInput, VideoPatch } from "@/mocks/api";
export type { OAuthAccount, Starter, ToneSample } from "@/mocks/api/onboarding";
