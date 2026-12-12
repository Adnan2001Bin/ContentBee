/* Test helpers for real-Postgres tests (specs/backend/testing.md §2): one migrated template database per run,
   a fresh copy per test file, and builders that make valid rows (tests never hand-write setup SQL). */
export * from "./database";
export * from "./builders";
export * from "./tables";
