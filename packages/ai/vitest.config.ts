import { defineConfig } from "vitest/config";

// Unit and provider contract tests run anywhere; *.int.test.ts need the test infra (pnpm test:infra, then
// TEST_INFRA=1 pnpm --filter @contentbee/ai test). The @live suite has its own config (vitest.live.config.ts).
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    exclude: ["src/**/*.live.test.ts"],
    restoreMocks: true,
    globalSetup: ["./src/__tests__/global-setup.ts"],
    setupFiles: ["./src/__tests__/engine-on.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
