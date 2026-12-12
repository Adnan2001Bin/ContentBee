/* Column and constraint helpers for the schema (specs/backend/data-model.md §1–§2). */
import { sql, type SQL } from "drizzle-orm";
import { check, customType, pgPolicy, timestamp, type AnyPgColumn } from "drizzle-orm/pg-core";

/** Every time is an instant (timestamptz). The API converts to workspace wall time. */
export const tstz = () => timestamp({ withTimezone: true, mode: "date" });
export const createdAt = () => tstz().notNull().defaultNow();
export const updatedAt = () =>
  tstz()
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

/** Encrypted secrets (tokens) are stored as raw bytes. */
export const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

/** The isolation rule: a row is visible only inside a transaction that set app.workspace_id to its workspace.
    Unset (or empty) means nothing matches. */
export const WORKSPACE_MATCH: SQL = sql`workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid`;

/** The one row-level security policy every workspace table carries (data-model.md §2.3). */
export const workspacePolicy = () =>
  pgPolicy("workspace_isolation", { as: "permissive", for: "all", to: "public", using: WORKSPACE_MATCH, withCheck: WORKSPACE_MATCH });

/** The workspaces table is scoped by its own id. */
export const workspaceSelfPolicy = () => {
  const match = sql`id = nullif(current_setting('app.workspace_id', true), '')::uuid`;
  return pgPolicy("workspace_isolation", { as: "permissive", for: "all", to: "public", using: match, withCheck: match });
};

/** Enums are text + CHECK (easier to extend than Postgres enum types). Values are constants from this file, never user input. */
export function oneOf(name: string, column: AnyPgColumn, values: readonly string[]) {
  for (const v of values) if (!/^[a-z0-9_-]+$/i.test(v)) throw new Error(`oneOf(${name}): bad value ${v}`);
  return check(name, sql`${column} in (${sql.raw(values.map((v) => `'${v}'`).join(", "))})`);
}
