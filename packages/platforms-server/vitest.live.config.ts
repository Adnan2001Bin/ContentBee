import { defineConfig } from "vitest/config";

// The @live suite: publishes every format on the owner's test Page and Instagram account and reads metrics.
// Needs META_APP_ID, META_APP_SECRET, META_TEST_PAGE_ID, META_TEST_PAGE_TOKEN, META_TEST_IG_ID and public media URLs
// (see src/__tests__/meta.live.test.ts). Never runs in CI.
export default defineConfig({
  test: { environment: "node", include: ["src/**/*.live.test.ts"], testTimeout: 15 * 60_000 },
});
