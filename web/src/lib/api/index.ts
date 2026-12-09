/* The API client. Components and hooks import `api` from here, never fixtures.
   Frontend phase: it is the mock API. Phase 3 swaps this file to real HTTP calls with the same function names. */
import { ApiError, mockApi } from "@/mocks/api";

export const api = mockApi;
export type Api = typeof api;
export { ApiError };
export type { CampaignInput, Period, PeriodResults, PostDraft, PostFilter, ProductInput, VideoPatch } from "@/mocks/api";
export type { OAuthAccount, Starter, ToneSample } from "@/mocks/api/onboarding";
