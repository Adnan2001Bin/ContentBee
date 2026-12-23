import { defineConfig } from "vitest/config";

// *.int.test.ts need the test infra (Postgres + Redis): pnpm test:infra, then TEST_INFRA=1 pnpm --filter @contentbee/engine test.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    restoreMocks: true,
    globalSetup: ["./src/__tests__/global-setup.ts"],
    setupFiles: ["./src/__tests__/engine-on.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
