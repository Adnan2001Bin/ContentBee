/* (AD1, AD2) What every part of the mock admin API uses: the staff gate in the server's order, reasons, the admin audit
   row, looking up people and workspaces, paging and search. */
import { ADMIN_TEXT, adminWorkspaceName, missingPermissionText, rolePermissions, type AdminPermission } from "@contentbee/shared/rules/admin-permissions";
import type { AdminAuditRow, Paged } from "@/lib/api/admin-types";
import { adminDb, type MockAdminWorkspace } from "../admin";
import { getDb } from "../state";
import { ApiError, write } from "./core";

export const PAGE = 25;
export const DAY = 864e5;
/** The demo shop's id in the admin data (mocks/admin.ts). */
export const DEMO_WORKSPACE = "ws1";
export const iso = (t: number | null) => (t == null ? null : new Date(t).toISOString());
export const now = () => getDb().nowMs;

/* ---------- the gate ---------- */

export function meStaff() {
  const a = adminDb();
  const st = a.staff.find((s) => s.userId === a.meId && !s.disabled);
  const user = a.users.find((u) => u.id === a.meId);
  if (!st || !user) throw new ApiError(ADMIN_TEXT.notFound, "not_found");
  const role = a.roles.find((r) => r.id === st.roleId)!;
  return { a, st, user, role, perms: rolePermissions(role) };
}

/** The same order as the API: staff → two-step set up → passed → the call's permission. */
export function gate(permission: AdminPermission | "self") {
  const m = meStaff();
  if (permission === "self") return m;
  if (!m.a.twoFactor.enabled) throw new ApiError(ADMIN_TEXT.twoFactorSetup, "permission_denied", { twoFactor: "setup" });
  if (!m.a.twoFactor.verified) throw new ApiError(ADMIN_TEXT.twoFactorVerify, "permission_denied", { twoFactor: "verify" });
  if (!m.perms.includes(permission as AdminPermission)) throw new ApiError(missingPermissionText(permission), "permission_denied", { permission });
  return m;
}

export const reasonOk = (reason: string) => {
  if (reason.trim().length < 3) throw new ApiError(ADMIN_TEXT.reason, "invalid", { reason: "required" });
  return reason.trim();
};

export function audit(permission: string, action: string, targetType: string, targetId: string | null, targetLabel: string, reason: string, detail: Record<string, unknown> = {}) {
  const { a, user } = meStaff();
  const row: AdminAuditRow = { id: `aa-${++a.seq}`, at: new Date(now()).toISOString(), staff: { id: user.id, label: `${user.name} (${user.email})` }, permission, action, targetType, targetId, targetLabel, reason, detail, ip: "203.0.113.7" };
  a.audit.unshift(row);
}

export const adminWrite = <T,>(fn: () => T) => write(fn, { admin: true });

/* ---------- people and workspaces ---------- */

export const userOf = (id: string) => {
  const u = adminDb().users.find((x) => x.id === id);
  if (!u) throw new ApiError("That person no longer exists.", "not_found");
  return u;
};
export const workspaceOf = (id: string) => {
  const w = adminDb().workspaces.find((x) => x.id === id);
  if (!w) throw new ApiError("That workspace no longer exists.", "not_found");
  return w;
};
export const ownerOf = (w: MockAdminWorkspace) => (w.ownerId && adminDb().users.find((u) => u.id === w.ownerId)) || null;
/** For the log and the "viewing as" bar (never empty). */
export const nameOf = (w: MockAdminWorkspace) => adminWorkspaceName({ name: w.name, owner: ownerOf(w) });
export const planName = (id: string) => getDb().plans.find((p) => p.id === id)?.name ?? id;

/* ---------- lists ---------- */

export function page<T>(all: T[], p = 1, size = PAGE): Paged<T> {
  const pg = Math.max(1, Math.floor(p));
  return { items: all.slice((pg - 1) * size, pg * size), page: pg, pageSize: size, total: all.length };
}

export const matches = (q: string | undefined, ...fields: (string | null | undefined)[]) => {
  const t = q?.trim().toLowerCase();
  return !t || fields.some((f) => f?.toLowerCase().includes(t));
};
