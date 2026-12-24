/* @contentbee/db: schema, client, workspace scoping, repositories, migrations and seeds (specs/backend/data-model.md). */
export * from "./client";
export * from "./scope";
export * from "./repos";
export * as schema from "./schema";
export { GLOBAL_TABLES, STAFF_TABLES } from "./schema";
export { migrateUp, migrateDown, appliedMigrations, journal, MIGRATIONS_DIR } from "./migrate";
export { bootstrapRoles, missingRoles, isSuperuser, type RolePasswords } from "./sql/bootstrap-roles";
export { runSeed, SEEDS, DEMO, demoFiles, EMPTY, MINIMAL, SEED_SIGN_IN, seedId, planRows, seedPlans, syncPlans, type SeedName } from "./seed";
export * from "./reports/ai-cost";
export { grantStaff, devTotp, totpCode, totpFromUri, base32Decode, type GrantResult } from "./admin-cli";
