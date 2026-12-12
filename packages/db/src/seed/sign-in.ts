/* Dev and e2e sign-in for seeded users. Not a secret: seeds refuse to run in production, so these logins never exist there.
   Hashed with Better Auth's own hasher so its email + password sign-in accepts them. */
import { hashPassword } from "better-auth/crypto";
import * as t from "../schema";
import type { SystemTx } from "../scope";

/** The password of every seeded user that has joined (demo, minimal, empty). */
export const SEED_SIGN_IN = "fashion-store-demo";

let cached: Promise<string> | null = null;

/** Gives each user an email + password login (Better Auth's "credential" account). */
export async function addSignIn(s: SystemTx, userIds: string[]): Promise<void> {
  if (!userIds.length) return;
  cached ??= hashPassword(SEED_SIGN_IN);
  const hash = await cached;
  await s.tx.insert(t.authAccounts).values(userIds.map((id) => ({ id: `cred-${id}`, accountId: id, providerId: "credential", userId: id, password: hash })));
}
