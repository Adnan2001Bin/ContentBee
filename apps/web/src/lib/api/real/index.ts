/* The real API, one area at a time. Each B chunk that switches an area adds it here with the same function names as the mock
   (so `api.<area>.<fn>` does not change). Empty in B1: every area is still the mock. */
import type { mockApi } from "@/mocks/api";

export type MockApi = typeof mockApi;
export type RealApi = Partial<MockApi>;

export const realApi: RealApi = {};
