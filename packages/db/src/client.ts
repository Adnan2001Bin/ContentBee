/* The database client (node-postgres pool + Drizzle). One pool per process and role; close it on shutdown. */
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

export type Schema = typeof schema;
export type Db = NodePgDatabase<Schema> & { $client: pg.Pool };
export type DbTx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export type DbHandle = { db: Db; pool: pg.Pool; close: () => Promise<void> };

export function createDb(url: string, opts: { max?: number; applicationName?: string } = {}): DbHandle {
  const pool = new pg.Pool({ connectionString: url, max: opts.max ?? 10, application_name: opts.applicationName ?? "contentbee" });
  // An idle client error must not crash the process; the pool drops the client.
  pool.on("error", () => undefined);
  const db = drizzle({ client: pool, schema, casing: "snake_case" }) as Db;
  return { db, pool, close: () => pool.end() };
}
