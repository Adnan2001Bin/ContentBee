/* Migrations (specs/backend/architecture.md §6). Up: drizzle's migrator applies migrations/*.sql in order and records
   them in drizzle.__drizzle_migrations. Down: each migration has migrations/down/<tag>.sql; migrateDown() runs the newest
   applied one's down file and removes its record (used by tests and local work; production is forward-only). */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { createDb } from "./client";
import { syncPlans } from "./seed/plans";
import { syncAdminRoles } from "./repos/admin";
import { bootstrapRoles, isSuperuser, missingRoles, type RolePasswords } from "./sql/bootstrap-roles";

/** The SQL files. DB_MIGRATIONS_DIR overrides it for the bundled migrate image (infra/docker/migrate.Dockerfile). */
export const MIGRATIONS_DIR = process.env.DB_MIGRATIONS_DIR ?? join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

type JournalEntry = { idx: number; tag: string; when: number };
export function journal(dir = MIGRATIONS_DIR): JournalEntry[] {
  return (JSON.parse(readFileSync(join(dir, "meta", "_journal.json"), "utf8")) as { entries: JournalEntry[] }).entries;
}

/** Bootstraps the roles when connected as a superuser, otherwise checks they exist. */
async function ensureRoles(url: string, passwords?: RolePasswords) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    if (await isSuperuser(client)) await bootstrapRoles(client, passwords);
    else {
      const missing = await missingRoles(client);
      if (missing.length) throw new Error(`Database roles missing: ${missing.join(", ")}. Run "pnpm db:roles" as the Postgres superuser first.`);
    }
  } finally {
    await client.end();
  }
}

/** Applies the migrations, then (B11a fix 1) brings the plan catalogue in line with the shared plan data, so an
 *  existing database never keeps old plan cards, limits or gates (`syncPlans`, idempotent), and (AD1) makes sure the
 *  built-in staff roles exist (`syncAdminRoles`, idempotent). */
export async function migrateUp(url: string, opts: { passwords?: RolePasswords } = {}): Promise<void> {
  await ensureRoles(url, opts.passwords);
  const h = createDb(url, { max: 1, applicationName: "contentbee-migrate" });
  try {
    await migrate(h.db, { migrationsFolder: MIGRATIONS_DIR });
    await h.db.transaction((tx) => syncPlans(tx));
    await h.db.transaction((tx) => syncAdminRoles(tx));
  } finally {
    await h.close();
  }
}

export async function appliedMigrations(client: pg.ClientBase): Promise<string[]> {
  const t = await client.query("select to_regclass('drizzle.__drizzle_migrations') as t");
  if (!t.rows[0].t) return [];
  const r = await client.query<{ created_at: string }>("select created_at from drizzle.__drizzle_migrations order by created_at");
  const byWhen = new Map(journal().map((e) => [String(e.when), e.tag]));
  return r.rows.map((row) => byWhen.get(String(row.created_at)) ?? `unknown:${row.created_at}`);
}

/** Rolls back the newest `steps` applied migrations (all of them with steps = Infinity). Returns the tags rolled back. */
export async function migrateDown(url: string, steps = 1): Promise<string[]> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const done: string[] = [];
  try {
    const entries = journal();
    for (let i = 0; i < steps; i++) {
      const r = await client.query<{ id: number; created_at: string }>(
        "select id, created_at from drizzle.__drizzle_migrations order by created_at desc limit 1",
      ).catch(() => ({ rows: [] as { id: number; created_at: string }[] }));
      const last = r.rows[0];
      if (!last) break;
      const entry = entries.find((e) => String(e.when) === String(last.created_at));
      if (!entry) throw new Error(`migrateDown: applied migration ${last.created_at} is not in the journal`);
      const down = readFileSync(join(MIGRATIONS_DIR, "down", `${entry.tag}.sql`), "utf8");
      await client.query("begin");
      try {
        await client.query(down);
        await client.query("delete from drizzle.__drizzle_migrations where id = $1", [last.id]);
        await client.query("commit");
      } catch (e) {
        await client.query("rollback");
        throw e;
      }
      done.push(entry.tag);
    }
  } finally {
    await client.end();
  }
  return done;
}
