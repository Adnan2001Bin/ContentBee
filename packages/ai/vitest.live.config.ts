import { defineConfig } from "vitest/config";

// The @live suite (specs/ai/testing.md §6): real provider calls, by hand only. Skips without AI_LIVE=1 and a key;
// stops above AI_LIVE_MAX_USD (default 1). Never in CI.
export default defineConfig({
  test: { environment: "node", silent: false, include: ["src/**/*.live.test.ts"], setupFiles: ["./src/__tests__/engine-on.ts"], testTimeout: 120_000, fileParallelism: false },
});
