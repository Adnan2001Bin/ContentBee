/* The three database roles (specs/backend/data-model.md §2.4). Roles belong to the whole Postgres cluster, and
   BYPASSRLS can only be granted by a superuser, so this runs as the Postgres superuser before migrations
   (the migrate command does it when it connects as one). Idempotent.
   - cb_migrator: owns tables, runs migrations (production logs in as it).
   - cb_app: API and worker request/job code. RLS applies. No DDL.
   - cb_system: BYPASSRLS, only for named cross-workspace queries.
   A password turns a role into a login role (production); without one it stays NOLOGIN (dev and tests SET ROLE to it). */
import type pg from "pg";

export type RolePasswords = { migrator?: string; app?: string; system?: string };

export async function isSuperuser(client: pg.ClientBase): Promise<boolean> {
  const r = await client.query<{ rolsuper: boolean }>("select rolsuper from pg_roles where rolname = current_user");
  return r.rows[0]?.rolsuper === true;
}

export async function missingRoles(client: pg.ClientBase): Promise<string[]> {
  const r = await client.query<{ rolname: string }>("select rolname from pg_roles where rolname = any($1)", [["cb_migrator", "cb_app", "cb_system"]]);
  const have = new Set(r.rows.map((x) => x.rolname));
  return ["cb_migrator", "cb_app", "cb_system"].filter((n) => !have.has(n));
}

export async function bootstrapRoles(client: pg.ClientBase, passwords: RolePasswords = {}): Promise<void> {
  const roles: [name: string, attrs: string, password?: string][] = [
    ["cb_migrator", "NOSUPERUSER NOCREATEROLE NOBYPASSRLS", passwords.migrator],
    ["cb_app", "NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS", passwords.app],
    ["cb_system", "NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS", passwords.system],
  ];
  for (const [name, attrs, password] of roles) {
    // Serialize: parallel test workers may bootstrap at the same time.
    await client.query("select pg_advisory_lock(727001)");
    try {
      const exists = await client.query("select 1 from pg_roles where rolname = $1", [name]);
      if (exists.rowCount === 0) await client.query(`create role ${name} ${attrs} NOLOGIN`);
      else await client.query(`alter role ${name} ${attrs}`);
      if (password) await client.query(`alter role ${name} LOGIN PASSWORD ${client.escapeLiteral(password)}`);
    } finally {
      await client.query("select pg_advisory_unlock(727001)");
    }
  }
  // The migrator can create tables in public and its own drizzle schema (migration history) in this database;
  // cb_app and cb_system get privileges from migration 0001.
  await client.query("grant usage, create on schema public to cb_migrator");
  await client.query("do $$ begin execute format('grant create on database %I to cb_migrator', current_database()); end $$");
}
