/* drizzle-kit: generates SQL migrations from src/schema (specs/backend/data-model.md). Run `pnpm --filter @contentbee/db generate`. */
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema/index.ts",
  out: "./migrations",
  casing: "snake_case",
  dbCredentials: { url: process.env.DATABASE_MIGRATOR_URL ?? process.env.DATABASE_URL ?? "postgres://contentbee:contentbee@localhost:5432/contentbee" },
  strict: true,
  verbose: true,
});
