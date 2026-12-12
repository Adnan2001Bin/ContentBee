import { defineConfig } from "vitest/config";

// Tests named *.db.test.ts need real Postgres (pnpm test:infra, then TEST_INFRA=1); without it they are skipped.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    restoreMocks: true,
    globalSetup: ["./src/testing/global-setup.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
