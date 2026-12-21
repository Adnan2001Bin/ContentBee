import { defineConfig } from "@playwright/test";

// Driver tests: the built extension (dist/test-unpacked, `pnpm test:drivers` builds it) in Chromium against LOCAL
// fixture pages served for facebook.com / instagram.com by context.route, and a fake ContentBee server on :4891.
export default defineConfig({
  testDir: "./test",
  testMatch: "*.spec.ts",
  workers: 1,
  fullyParallel: false,
  timeout: 180_000,
  retries: 0,
  reporter: process.env.CI ? "github" : "list",
});
