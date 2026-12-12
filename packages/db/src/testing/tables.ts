/* The table names declared in the Drizzle schema (for the guard and isolation tests). */
import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import * as schema from "../schema";

export function declaredTables(): string[] {
  return (Object.values(schema) as unknown[]).filter((v): v is PgTable => is(v, PgTable)).map((t) => getTableConfig(t).name).sort();
}
