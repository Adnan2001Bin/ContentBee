/* Workspace scoping (specs/backend/data-model.md §2.3–2.4).
   Every request's database work runs in withWorkspace(): a transaction as the cb_app role with app.workspace_id set,
   so row-level security only shows that workspace's rows. Repositories accept only a ScopedTx.
   withSystem() is for the few named cross-workspace queries (cb_system, BYPASSRLS); they return ids that are then
   processed with withWorkspace(). */
import { sql } from "drizzle-orm";
import type { Db, DbTx } from "./client";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
declare const scoped: unique symbol;
declare const system: unique symbol;

/** A transaction bound to one workspace. Only withWorkspace() makes one. */
export type ScopedTx = { readonly tx: DbTx; readonly workspaceId: string; readonly [scoped]: true };
/** A transaction that sees every workspace. Only withSystem() makes one. */
export type SystemTx = { readonly tx: DbTx; readonly [system]: true };

export async function withWorkspace<T>(db: Db, workspaceId: string, fn: (s: ScopedTx) => Promise<T>): Promise<T> {
  if (!UUID.test(workspaceId)) throw new Error("withWorkspace: workspaceId must be a uuid");
  return db.transaction(async (tx) => {
    // Works whether the login is cb_app itself or a role allowed to become it (a superuser in dev and tests).
    await tx.execute(sql`set local role cb_app`);
    await tx.execute(sql`select set_config('app.workspace_id', ${workspaceId}, true)`);
    return fn({ tx, workspaceId } as ScopedTx);
  });
}

export async function withSystem<T>(db: Db, fn: (s: SystemTx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role cb_system`);
    return fn({ tx } as SystemTx);
  });
}
