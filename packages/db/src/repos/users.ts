/* Users are global (Better Auth's identity table, no workspace). The app only reads a name and marks an email as proven. */
import { eq } from "drizzle-orm";
import { users } from "../schema";
import type { ScopedTx, SystemTx } from "../scope";

type AnyTx = ScopedTx | SystemTx;
export type UserRow = typeof users.$inferSelect;

export async function get(s: AnyTx, id: string): Promise<UserRow | null> {
  const [row] = await s.tx.select().from(users).where(eq(users.id, id));
  return row ?? null;
}

/** An accepted invite link proves the email address. */
export async function markEmailVerified(s: AnyTx, id: string): Promise<void> {
  await s.tx.update(users).set({ emailVerified: true }).where(eq(users.id, id));
}
