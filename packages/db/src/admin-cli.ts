/* (AD1) Staff from the command line (specs/backend/security.md §8).
   - admin:grant --email <email> --role <role id>: makes an existing account staff with a role (or changes the role and
     turns access back on). The ONLY way to make the first Super admin: the web never can. Recorded in the admin audit
     as "CLI". The person sets up two-step login at their first visit to /admin.
   - admin:totp --email <email>: development and tests only (refused when NODE_ENV=production): prints the person's
     current 6-digit authenticator code, read from their two-factor secret with the auth secret, so a browser test can
     pass the code step without a phone. Production has no such door: the secret never leaves the database there. */
import { createHmac } from "node:crypto";
import { DEV_AUTH_SECRET } from "@contentbee/config";
import { BUILT_IN_ROLES } from "@contentbee/shared/rules/admin-permissions";
import { eq } from "drizzle-orm";
import type { Db } from "./client";
import { adminRoles, twoFactors } from "./schema";
import * as adminRepo from "./repos/admin";
import { withSystem } from "./scope";

/** `--email a@b.c --role super_admin` (a literal `--` from pnpm is skipped). */
export function parseFlags(args: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  const list = args.filter((a) => a !== "--");
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (!a.startsWith("--")) continue;
    const [k, inline] = a.slice(2).split("=", 2);
    out[k] = inline ?? list[++i] ?? "";
  }
  return out;
}

export type GrantResult = { email: string; role: string; roleName: string; created: boolean };

/** Makes an existing account staff with a role (the first Super admin, or any later change). Errors name what to fix. */
export async function grantStaff(db: Db, input: { email: string; role: string }, now: Date): Promise<GrantResult> {
  const email = input.email.trim();
  if (!email.includes("@")) throw new Error("Give the person's email: --email <email>");
  return withSystem(db, async (s) => {
    await adminRepo.syncAdminRoles(s.tx);
    const user = await adminRepo.userByEmail(s, email);
    if (!user) throw new Error(`No account uses ${email}. The person signs up first (or logs in once with Google), then you grant them.`);
    const role = await adminRepo.role(s, input.role);
    if (!role) {
      const all = await s.tx.select({ id: adminRoles.id }).from(adminRoles);
      throw new Error(`There is no role "${input.role}". Roles: ${all.map((r) => r.id).join(", ")}`);
    }
    const existing = await adminRepo.staffFor(s, user.id);
    if (existing) {
      await adminRepo.setStaffRole(s, user.id, role.id, now);
      await adminRepo.setStaffDisabled(s, user.id, null, now);
    } else await adminRepo.addStaff(s, { userId: user.id, roleId: role.id, addedBy: null });
    await adminRepo.record(s, {
      staffUserId: null,
      staffLabel: "Command line",
      permission: "staff.manage",
      action: existing ? "staff.role_changed" : "staff.added",
      targetType: "user",
      targetId: user.id,
      targetLabel: user.email,
      reason: "Granted from the command line (admin:grant)",
      detail: { role: role.id, ...(existing ? { from: existing.roleId, wasDisabled: !!existing.disabledAt } : {}) },
      at: now,
    });
    return { email: user.email, role: role.id, roleName: role.name, created: !existing };
  });
}

/* ---------- TOTP (RFC 6238), the same as Better Auth's: HMAC-SHA1, 6 digits, 30 s, the raw secret's bytes as the key ---------- */

export function totpCode(key: Buffer, atMs: number = Date.now(), period = 30, digits = 6): string {
  const counter = Math.floor(atMs / 1000 / period);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", key).update(msg).digest();
  const off = h[h.length - 1] & 0x0f;
  const bin = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(bin % 10 ** digits).padStart(digits, "0");
}

/** The key inside an otpauth:// link (base32, as authenticator apps read it). */
export function base32Decode(s: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = s.toUpperCase().replace(/=+$/, "").replace(/\s/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const c of clean) {
    const i = alphabet.indexOf(c);
    if (i < 0) throw new Error("Not a base32 key");
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** The current code for an otpauth:// link or its base32 key (tests and the dev helper). */
export function totpFromUri(uriOrKey: string, atMs: number = Date.now()): string {
  const key = uriOrKey.startsWith("otpauth://") ? new URL(uriOrKey).searchParams.get("secret") ?? "" : uriOrKey;
  return totpCode(base32Decode(key), atMs);
}

/** Development only: the person's current authenticator code, from their stored (encrypted) secret. */
export async function devTotp(db: Db, email: string, authSecret: string = process.env.AUTH_SECRET || DEV_AUTH_SECRET): Promise<string> {
  if (process.env.NODE_ENV === "production") throw new Error("admin:totp is for development and tests only; it is refused in production.");
  const { symmetricDecrypt } = await import("better-auth/crypto");
  return withSystem(db, async (s) => {
    const user = await adminRepo.userByEmail(s, email);
    if (!user) throw new Error(`No account uses ${email}.`);
    const [row] = await s.tx.select({ secret: twoFactors.secret }).from(twoFactors).where(eq(twoFactors.userId, user.id));
    if (!row) throw new Error(`${email} hasn't started two-step setup yet (open /admin first).`);
    const raw = await symmetricDecrypt({ key: authSecret, data: row.secret });
    return totpCode(Buffer.from(raw, "utf8"));
  });
}

export const ROLE_IDS = BUILT_IN_ROLES.map((r) => r.id);
