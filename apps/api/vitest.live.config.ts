import { defineConfig } from "vitest/config";

// The API's @live suite (specs/ai/testing.md §9): the real model through the real webhook with the fake Bot API, by
// hand only (pnpm test:infra, then AI_LIVE=1 AI_LIVE_MAX_USD=0.50 pnpm --filter @contentbee/api exec vitest run
// --config vitest.live.config.ts). Skips without AI_LIVE=1 and a key.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.live.test.ts"],
    globalSetup: ["./src/testing/global-setup.ts"],
    testTimeout: 180_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
