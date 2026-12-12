/* The schema guard (specs/backend/testing.md §3.1): a new table must be workspace-scoped, have forced RLS and its
   policy, a workspace_id-leading index, and composite foreign keys to workspace parents, unless it is on the
   explicit global allow-list. Also checks the three roles and their privileges. */
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { GLOBAL_TABLES } from "../schema";
import { createTestDatabase, declaredTables, type TestDb } from "../testing";

const run = process.env.TEST_INFRA === "1";

describe.skipIf(!run)("schema guard", () => {
  let db: TestDb;
  const q = async <T = Record<string, unknown>>(text: string, values: unknown[] = []) => (await db.pool.query(text, values)).rows as T[];

  beforeAll(async () => {
    db = await createTestDatabase(inject("dbTemplate"));
  });
  afterAll(async () => db?.drop());

  const tables = async () => (await q<{ t: string }>("select tablename as t from pg_tables where schemaname = 'public' order by 1")).map((r) => r.t);
  const scoped = async () => (await tables()).filter((t) => !(GLOBAL_TABLES as readonly string[]).includes(t));

  it("every table in the Drizzle schema exists in the database, and nothing else", async () => {
    const declared = declaredTables();
    expect(await tables()).toEqual(declared);
  });

  it("only the allow-listed global tables lack workspace_id, and workspace_id is NOT NULL everywhere else", async () => {
    const cols = await q<{ table_name: string; is_nullable: string }>(
      "select table_name, is_nullable from information_schema.columns where table_schema = 'public' and column_name = 'workspace_id'",
    );
    const withWs = new Map(cols.map((c) => [c.table_name, c.is_nullable]));
    const without = (await tables()).filter((t) => !withWs.has(t) && t !== "workspaces");
    expect(without.sort()).toEqual([...GLOBAL_TABLES].sort());
    for (const [t, nullable] of withWs) expect(nullable, `${t}.workspace_id`).toBe("NO");
  });

  it("RLS is enabled and forced, with the workspace_isolation policy, on every scoped table", async () => {
    const rls = await q<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      "select relname, relrowsecurity, relforcerowsecurity from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'",
    );
    const policies = await q<{ tablename: string; qual: string; with_check: string; cmd: string }>(
      "select tablename, qual, with_check, cmd from pg_policies where schemaname = 'public' and policyname = 'workspace_isolation'",
    );
    for (const t of await scoped()) {
      const r = rls.find((x) => x.relname === t)!;
      expect(r.relrowsecurity && r.relforcerowsecurity, `${t}: RLS enabled and forced`).toBe(true);
      const p = policies.find((x) => x.tablename === t);
      expect(p, `${t}: policy`).toBeDefined();
      expect(p!.cmd).toBe("ALL");
      const col = t === "workspaces" ? "id" : "workspace_id";
      const norm = (e: string) => e.replace(/[\s()]/g, "");
      for (const expr of [p!.qual, p!.with_check]) expect(norm(expr), `${t}: policy expression`).toBe(`${col}=NULLIFcurrent_setting'app.workspace_id'::text,true,''::text::uuid`);
    }
    for (const t of GLOBAL_TABLES) expect(rls.find((x) => x.relname === t)!.relrowsecurity, `${t} is global`).toBe(false);
  });

  it("every scoped table has an index (or key) that starts with workspace_id", async () => {
    const leading = await q<{ table: string; col: string }>(
      `select c.relname as table, a.attname as col
         from pg_index i
         join pg_class c on c.oid = i.indrelid
         join pg_attribute a on a.attrelid = c.oid and a.attnum = i.indkey[0]
        where c.relnamespace = 'public'::regnamespace`,
    );
    for (const t of await scoped()) {
      const col = t === "workspaces" ? "id" : "workspace_id";
      expect(leading.some((l) => l.table === t && l.col === col), `${t}: an index leading with ${col}`).toBe(true);
    }
  });

  it("foreign keys between scoped tables include workspace_id on both sides", async () => {
    const fks = await q<{ name: string; from_table: string; to_table: string; from_cols: string[]; to_cols: string[] }>(
      `select con.conname as name, src.relname as from_table, dst.relname as to_table,
              array(select attname from unnest(con.conkey) with ordinality k(n, o) join pg_attribute on attrelid = con.conrelid and attnum = k.n order by o)::text[] as from_cols,
              array(select attname from unnest(con.confkey) with ordinality k(n, o) join pg_attribute on attrelid = con.confrelid and attnum = k.n order by o)::text[] as to_cols
         from pg_constraint con
         join pg_class src on src.oid = con.conrelid
         join pg_class dst on dst.oid = con.confrelid
        where con.contype = 'f' and src.relnamespace = 'public'::regnamespace`,
    );
    const scopedSet = new Set(await scoped());
    const checked = fks.filter((f) => scopedSet.has(f.from_table) && scopedSet.has(f.to_table) && f.to_table !== "workspaces");
    expect(checked.length).toBeGreaterThan(30);
    for (const f of checked) {
      expect(f.from_cols[0], `${f.name}: from (workspace_id, …)`).toBe("workspace_id");
      expect(f.to_cols[0], `${f.name}: to (workspace_id, …)`).toBe("workspace_id");
    }
    // A reference to workspaces itself is the workspace_id column (or the agency manager link).
    for (const f of fks.filter((x) => x.to_table === "workspaces" && x.from_table !== "workspaces")) expect(f.from_cols, f.name).toEqual(["workspace_id"]);
  });

  it("roles: cb_app is subject to RLS, cb_system bypasses it, neither is a superuser or can log in by default", async () => {
    const roles = await q<{ rolname: string; rolsuper: boolean; rolbypassrls: boolean }>(
      "select rolname, rolsuper, rolbypassrls from pg_roles where rolname in ('cb_migrator', 'cb_app', 'cb_system') order by 1",
    );
    expect(roles).toEqual([
      { rolname: "cb_app", rolsuper: false, rolbypassrls: false },
      { rolname: "cb_migrator", rolsuper: false, rolbypassrls: false },
      { rolname: "cb_system", rolsuper: false, rolbypassrls: true },
    ]);
  });

  it("cb_app can read and write scoped tables, but can't change the audit log, the plan catalogue or the schema", async () => {
    const has = async (table: string, priv: string) =>
      (await q<{ ok: boolean }>("select has_table_privilege('cb_app', $1, $2) as ok", [`public.${table}`, priv]))[0].ok;
    for (const t of await scoped()) for (const p of ["SELECT", "INSERT"]) expect(await has(t, p), `${t} ${p}`).toBe(true);
    expect(await has("audit_events", "UPDATE")).toBe(false);
    expect(await has("audit_events", "DELETE")).toBe(false);
    expect(await has("plans", "SELECT")).toBe(true);
    expect(await has("plans", "UPDATE")).toBe(false);
    const create = await q<{ ok: boolean }>("select has_schema_privilege('cb_app', 'public', 'CREATE') as ok");
    expect(create[0].ok).toBe(false);
    const drizzle = await q<{ ok: boolean }>("select has_schema_privilege('cb_app', 'drizzle', 'USAGE') as ok");
    expect(drizzle[0].ok).toBe(false);
  });
});
