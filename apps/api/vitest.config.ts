import { defineConfig } from "vitest/config";

// Files named *.int.test.ts need real Postgres (+ Redis for rate limits): pnpm test:infra, then TEST_INFRA=1 pnpm test:api.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // The @live suite has its own config (vitest.live.config.ts).
    exclude: ["src/**/*.live.test.ts", "**/node_modules/**"],
    restoreMocks: true,
    globalSetup: ["./src/testing/global-setup.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
