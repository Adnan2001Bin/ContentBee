import { defineConfig } from "vitest/config";

// Unit tests (signatures, parsing, the fake provider's pure rules). The billing flows run end to end in apps/api
// (billing.int.test.ts) on the test database.
export default defineConfig({ test: { environment: "node", include: ["src/**/*.test.ts"], restoreMocks: true } });
