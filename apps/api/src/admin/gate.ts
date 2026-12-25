/* (AD1) The staff gate in front of every /v1/admin route (specs/backend/security.md §8):
   1. a session, 2. an enabled staff row, else 404 with the same words as an unknown endpoint (the admin area doesn't
   reveal itself to customers or signed-out visitors); 3. two-step login set up and passed on this session within
   STAFF_2FA_MAX_AGE_MS, else 403 with fields.twoFactor = "setup" | "verify" (only the "self" routes skip this);
   4. the route's one permission, else 403. Checked on every request from the database: turning staff access off or
   changing a role works at once. */
import type { FastifyReply, FastifyRequest } from "fastify";
import { fromNodeHeaders } from "better-auth/node";
import { adminRepo, withSystem, type Db } from "@contentbee/db";
import type { Clock } from "@contentbee/config";
import type { AdminRouteDef } from "@contentbee/shared/contract";
import { ADMIN_TEXT, missingPermissionText, rolePermissions, STAFF_2FA_MAX_AGE_MS, type AdminPermission } from "@contentbee/shared/rules/admin-permissions";
import type { ServerFlagId } from "@contentbee/shared/rules/system-settings";
import type { Auth } from "../auth/better-auth";
import { HttpError } from "../errors";
import type { ServiceDeps } from "../services/common";
import type { QueueAdmin } from "./queues";

export type AdminDeps = {
  db: Db;
  auth: Auth;
  clock: Clock;
  services: ServiceDeps;
  /** (AD2) The job queues behind the System page (null: this server has none). */
  queues: QueueAdmin | null;
  /** (AD2) The parts set on the server only, and whether they are on. */
  flags: Partial<Record<ServerFlagId, boolean>>;
};

export type StaffCtx = {
  user: { id: string; name: string; email: string };
  sessionId: string;
  roleId: string;
  roleName: string;
  perms: AdminPermission[];
  twoFactor: { enabled: boolean; verified: boolean; needsPassword: boolean };
  viewAs: { workspaceId: string; until: Date } | null;
  req: FastifyRequest;
  reply: FastifyReply;
};

export const notFound = () => new HttpError("not_found", ADMIN_TEXT.notFound);

export async function staffGate(d: AdminDeps, route: AdminRouteDef, req: FastifyRequest, reply: FastifyReply): Promise<StaffCtx> {
  const s = await d.auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  if (!s) throw notFound();
  const now = d.clock.now();
  const found = await withSystem(d.db, async (t) => {
    const staff = await adminRepo.staffFor(t, s.user.id);
    if (!staff || staff.disabledAt) return null;
    const ss = await adminRepo.staffSession(t, s.session.id);
    return { staff, ss, needsPassword: await adminRepo.hasPassword(t, s.user.id) };
  });
  if (!found) throw notFound();
  const { staff, ss } = found;
  const enabled = staff.twoFactorEnabled;
  const verified = enabled && !!ss && ss.userId === s.user.id && now.getTime() - ss.verifiedAt.getTime() < STAFF_2FA_MAX_AGE_MS;
  const ctx: StaffCtx = {
    user: { id: s.user.id, name: s.user.name, email: s.user.email },
    sessionId: s.session.id,
    roleId: staff.roleId,
    roleName: staff.roleName,
    perms: rolePermissions({ id: staff.roleId, permissions: staff.permissions }),
    twoFactor: { enabled, verified, needsPassword: found.needsPassword },
    viewAs: ss?.viewAsWorkspaceId && ss.viewAsUntil && ss.viewAsUntil.getTime() > now.getTime() ? { workspaceId: ss.viewAsWorkspaceId, until: ss.viewAsUntil } : null,
    req,
    reply,
  };
  if (route.permission === "self") return ctx;
  if (!enabled) throw new HttpError("permission_denied", ADMIN_TEXT.twoFactorSetup, { twoFactor: "setup" });
  if (!verified) throw new HttpError("permission_denied", ADMIN_TEXT.twoFactorVerify, { twoFactor: "verify" });
  if (!ctx.perms.includes(route.permission)) throw new HttpError("permission_denied", missingPermissionText(route.permission), { permission: route.permission });
  return ctx;
}

/** How staff are named in the admin audit (a snapshot: the history outlives renames). */
export const staffLabel = (c: Pick<StaffCtx, "user">) => (c.user.name ? `${c.user.name} (${c.user.email})` : c.user.email);
