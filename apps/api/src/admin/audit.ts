/* The admin audit writer (append-only, security.md §8). Two ways to use it:
   - a change in our own database: `recordIn` inside the same transaction, so a change is never kept without its row;
   - (AD2) a change somewhere else (the payment provider, a job queue): `audited` writes the row first, so nothing
     happens without one, and a second row when the change is then refused. */
import { adminRepo, withSystem, type SystemTx } from "@contentbee/db";
import { jobReason } from "@contentbee/shared/rules/system-queues";
import { HttpError } from "../errors";
import { staffLabel, type AdminDeps, type StaffCtx } from "./gate";

export type Entry = { permission: string; action: string; targetType: string; targetId?: string | null; targetLabel?: string; reason?: string; detail?: Record<string, unknown> };

/** The audit row, inside the transaction that makes the change: a change is never kept without its row. */
export function recordIn(s: SystemTx, d: AdminDeps, c: StaffCtx, e: Entry) {
  return adminRepo.record(s, { ...e, staffUserId: c.user.id, staffLabel: staffLabel(c), ip: c.req.ip ?? null, at: d.clock.now() });
}

/** An audit row on its own (a read, or a step Better Auth already made). */
export function record(d: AdminDeps, c: StaffCtx, e: Entry) {
  return withSystem(d.db, (s) => recordIn(s, d, c, e));
}

/** (AD2) A change outside our database. The row is written before the change runs; when the change is refused or fails, a
 *  second row (`<action>_failed`) says why, and the refusal goes on to the caller. No transaction stays open meanwhile. */
export async function audited<T>(d: AdminDeps, c: StaffCtx, e: Entry, change: () => Promise<T>): Promise<T> {
  await record(d, c, e);
  try {
    return await change();
  } catch (err) {
    const error = err instanceof HttpError ? err.message : `Unexpected error: ${jobReason((err as Error)?.message)}`;
    await record(d, c, { ...e, action: `${e.action}_failed`, detail: { ...e.detail, error } }).catch((x: unknown) => c.req.log.error({ err: x }, "admin audit: the refused change has no second row"));
    throw err;
  }
}
