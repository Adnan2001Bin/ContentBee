// Lint for the Node side of the monorepo (packages/* and apps/api, apps/worker). The web app has its own config (apps/web/eslint.config.mjs).
import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig([
  globalIgnores(["**/node_modules/**", "**/dist/**", "apps/web/**", "design/**", "docs/**", "specs/**", "**/*.mjs"]),
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      // The shared package must stay pure: no I/O, no Node, no browser globals that need a runtime.
    },
  },
  {
    files: ["packages/shared/src/**/*.ts"],
    ignores: ["**/*.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["node:*", "fs", "path", "child_process", "pg", "ioredis", "fastify", "next", "next/*", "react", "react-dom"], message: "packages/shared is pure code (no I/O, no framework). See specs/backend/architecture.md §2." },
          ],
        },
      ],
    },
  },
]);
