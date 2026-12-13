import { defineConfig } from "vitest/config";

// Recorded Graph responses only (no network). The @live suite (real test Page + Instagram account) is `pnpm live`.
export default defineConfig({
  test: { environment: "node", include: ["src/**/*.test.ts"], exclude: ["src/**/*.live.test.ts"], restoreMocks: true },
});
