/* (AD1) The mock admin API: the same function names and answers as the real one (lib/api/real/admin.ts), on the demo's
   admin data (mocks/admin.ts). It follows the server's rules: the staff gate (two-step login first, then one permission
   per call), reasons on every change, the role rules from shared/rules/admin-permissions.ts, and an admin audit row for
   every change and every sensitive read. Two-step codes: any 6 digits except 000000, or one of the backup codes. */
import * as F from "@contentbee/shared/fixtures";
import {
  ADMIN_TEXT, adminWorkspaceName, ALL_PERMISSIONS, grantProblem, LAST_SUPER_ADMIN_TEXT, leavesNoSuperAdmin, missingPermissionText, outranksProblem, roleDeleteProblem, roleEditProblem,
  rolePermissions, TOTP_ISSUER, VIEW_AS_MINUTES, type AdminPermission,
} from "@contentbee/shared/rules/admin-permissions";
import { AI_COST_CURRENCY } from "@contentbee/shared/rules/ai";
import type {
  AdminAuditPage, AdminAuditQuery, AdminAuditRow, AdminMe, AdminOverview, AdminStaffList, AdminUserDetail, AdminUserRow, AdminWorkspaceDetail, AdminWorkspaceRow, DeleteUserOut,
  FileOut, PageQuery, Paged, RoleInput, RolePatch, TwoFactorSetup, ViewAs,
} from "@/lib/api/admin-types";
import { adminDb, backupCodesFor, MOCK_TOTP_SECRET, rememberTwoStep, type MockAdminUser, type MockAdminWorkspace } from "../admin";
import { getDb } from "../state";
import { ApiError, read, write } from "./core";

const PAGE = 25;
/** The demo shop's id in the admin data (mocks/admin.ts). */
const DEMO_WORKSPACE = "ws1";
const AUDIT_PAGE = 50;
const DAY = 864e5;
const iso = (t: number | null) => (t == null ? null : new Date(t).toISOString());
const now = () => getDb().nowMs;

/* ---------- the gate ---------- */

function meStaff() {
  const a = adminDb();
  const st = a.staff.find((s) => s.userId === a.meId && !s.disabled);
  const user = a.users.find((u) => u.id === a.meId);
  if (!st || !user) throw new ApiError(ADMIN_TEXT.notFound, "not_found");
  const role = a.roles.find((r) => r.id === st.roleId)!;
  return { a, st, user, role, perms: rolePermissions(role) };
}

/** The same order as the API: staff → two-step set up → passed → the call's permission. */
function gate(permission: AdminPermission | "self") {
  const m = meStaff();
  if (permission === "self") return m;
  if (!m.a.twoFactor.enabled) throw new ApiError(ADMIN_TEXT.twoFactorSetup, "permission_denied", { twoFactor: "setup" });
  if (!m.a.twoFactor.verified) throw new ApiError(ADMIN_TEXT.twoFactorVerify, "permission_denied", { twoFactor: "verify" });
  if (!m.perms.includes(permission as AdminPermission)) throw new ApiError(missingPermissionText(permission), "permission_denied", { permission });
  return m;
}

const reasonOk = (reason: string) => {
  if (reason.trim().length < 3) throw new ApiError(ADMIN_TEXT.reason, "invalid", { reason: "required" });
  return reason.trim();
};

function audit(permission: string, action: string, targetType: string, targetId: string | null, targetLabel: string, reason: string, detail: Record<string, unknown> = {}) {
  const { a, user } = meStaff();
  const row: AdminAuditRow = { id: `aa-${++a.seq}`, at: new Date(now()).toISOString(), staff: { id: user.id, label: `${user.name} (${user.email})` }, permission, action, targetType, targetId, targetLabel, reason, detail, ip: "203.0.113.7" };
  a.audit.unshift(row);
}

const adminWrite = <T,>(fn: () => T) => write(fn, { admin: true });

function meView(): AdminMe {
  const { a, user, role, perms } = meStaff();
  const va = a.viewAs && a.viewAs.until > now() ? a.viewAs : null;
  const ws = va ? a.workspaces.find((w) => w.id === va.workspaceId) : null;
  return {
    user: { id: user.id, name: user.name, email: user.email },
    role: { id: role.id, name: role.name },
    permissions: perms,
    twoFactor: { enabled: a.twoFactor.enabled, verified: a.twoFactor.enabled && a.twoFactor.verified, needsPassword: user.methods.includes("password") },
    viewAs: va && ws ? { workspaceId: ws.id, name: nameOf(ws), until: new Date(va.until).toISOString() } : null,
  };
}

const codeOk = (code: string) => /^\d{6}$/.test(code.replace(/\s/g, "")) && code.replace(/\s/g, "") !== "000000";

/* ---------- views ---------- */

const userOf = (id: string) => {
  const u = adminDb().users.find((x) => x.id === id);
  if (!u) throw new ApiError("That person no longer exists.", "not_found");
  return u;
};
const workspaceOf = (id: string) => {
  const w = adminDb().workspaces.find((x) => x.id === id);
  if (!w) throw new ApiError("That workspace no longer exists.", "not_found");
  return w;
};
const roleName = (id: string) => adminDb().roles.find((r) => r.id === id)?.name ?? id;
const ownerOf = (w: MockAdminWorkspace) => (w.ownerId && adminDb().users.find((u) => u.id === w.ownerId)) || null;
/** For the log and the "viewing as" bar (never empty). */
const nameOf = (w: MockAdminWorkspace) => adminWorkspaceName({ name: w.name, owner: ownerOf(w) });

function userRow(u: MockAdminUser): AdminUserRow {
  const a = adminDb();
  const st = a.staff.find((s) => s.userId === u.id);
  return {
    id: u.id, name: u.name, email: u.email, emailVerified: u.emailVerified, createdAt: iso(u.createdAt)!, lastSeenAt: iso(u.lastSeenAt),
    workspaces: a.workspaces.filter((w) => w.members.some((m) => m.userId === u.id && m.status !== "removed")).length,
    staffRole: st ? (st.disabled ? `${roleName(st.roleId)} (off)` : roleName(st.roleId)) : null,
    suspendedAt: iso(u.suspendedAt),
  };
}

function userDetail(u: MockAdminUser): AdminUserDetail {
  const a = adminDb();
  const st = a.staff.find((s) => s.userId === u.id);
  return {
    ...userRow(u),
    staffRole: st ? roleName(st.roleId) : null,
    methods: u.methods,
    twoFactor: u.twoFactor || (u.id === a.meId && a.twoFactor.enabled),
    memberships: a.workspaces.flatMap((w) => w.members.filter((m) => m.userId === u.id).map((m) => ({ workspaceId: w.id, name: w.name, role: m.role, status: m.status }))),
    staff: st ? { roleId: st.roleId, roleName: roleName(st.roleId), disabled: st.disabled } : null,
  };
}

const planName = (id: string) => F.plans.find((p) => p.id === id)?.name ?? id;

function workspaceRow(w: MockAdminWorkspace): AdminWorkspaceRow {
  const owner = ownerOf(w);
  return {
    id: w.id, name: w.name, owner: owner ? { name: owner.name, email: owner.email } : null, plan: { id: w.planId, name: planName(w.planId) }, subscription: w.subscription,
    status: w.status, suspendedAt: iso(w.suspendedAt), createdAt: iso(w.createdAt)!, region: { country: w.country, timezone: w.timezone }, postsThisPeriod: w.postsThisPeriod,
  };
}

function workspaceDetail(w: MockAdminWorkspace): AdminWorkspaceDetail {
  const a = adminDb();
  const plan = F.plans.find((p) => p.id === w.planId);
  return {
    ...workspaceRow(w),
    usage: { posts: w.postsThisPeriod, postsLimit: plan?.posts ?? null, periodStart: iso(w.periodStart), aiCost30d: w.aiCost30d, aiCostCurrency: AI_COST_CURRENCY },
    accounts: w.accounts,
    extension: w.extension ? { online: w.extension.online, lastSeenAt: iso(w.extension.lastSeenAt) } : null,
    failures: w.failures.map((f) => ({ ...f, at: iso(f.at)! })),
    members: w.members.map((m) => {
      const u = a.users.find((x) => x.id === m.userId);
      return { name: u?.name ?? "Removed person", email: u?.email ?? "", role: m.role, status: m.status };
    }),
  };
}

function page<T>(all: T[], p = 1, size = PAGE): Paged<T> {
  const pg = Math.max(1, Math.floor(p));
  return { items: all.slice((pg - 1) * size, pg * size), page: pg, pageSize: size, total: all.length };
}

const matches = (q: string | undefined, ...fields: (string | null | undefined)[]) => {
  const t = q?.trim().toLowerCase();
  return !t || fields.some((f) => f?.toLowerCase().includes(t));
};

function overviewOf(): AdminOverview {
  const a = adminDb();
  const t = now();
  const signUps = (days: number) => a.users.filter((u) => u.createdAt > t - days * DAY).length;
  const byDay = new Map<string, number>();
  for (const u of a.users) if (u.createdAt > t - 30 * DAY) byDay.set(new Date(u.createdAt).toISOString().slice(0, 10), (byDay.get(new Date(u.createdAt).toISOString().slice(0, 10)) ?? 0) + 1);
  const daily = Array.from({ length: 30 }, (_, i) => {
    const day = new Date(t - (29 - i) * DAY).toISOString().slice(0, 10);
    return { day, n: byDay.get(day) ?? 0 };
  });
  const paying = a.workspaces.filter((w) => w.subscription === "active");
  const byPlan = F.plans.map((p) => ({ planId: p.id, plan: p.name, n: paying.filter((w) => w.planId === p.id).length })).filter((p) => p.n > 0);
  const monthly = paying.reduce((sum, w) => sum + (F.plans.find((p) => p.id === w.planId)?.month ?? 0), 0);
  return {
    at: new Date(t).toISOString(),
    signUps: { d7: signUps(7), d30: signUps(30), daily },
    trials: a.workspaces.filter((w) => w.subscription === "trialing").length,
    paying: byPlan,
    revenue: monthly ? [{ currency: F.billing.currency, monthly }] : [],
    cancellations: { d30: a.workspaces.filter((w) => w.subscription === "canceled" && w.createdAt > t - 30 * DAY).length, scheduled: 1 },
    aiCost: { d30: Math.round(a.workspaces.reduce((s, w) => s + w.aiCost30d, 0) * 100) / 100, currency: AI_COST_CURRENCY },
    failedPosts: { d7: a.workspaces.reduce((s, w) => s + w.failures.filter((f) => f.at > t - 7 * DAY).length, 0) },
    workspaces: { total: a.workspaces.length, suspended: a.workspaces.filter((w) => w.suspendedAt).length },
  };
}

function staffList(): AdminStaffList {
  const a = adminDb();
  return {
    staff: a.staff.map((s) => {
      const u = a.users.find((x) => x.id === s.userId)!;
      return { userId: s.userId, name: u.name, email: u.email, roleId: s.roleId, roleName: roleName(s.roleId), disabled: s.disabled, twoFactor: u.twoFactor || (u.id === a.meId && a.twoFactor.enabled), addedAt: iso(s.addedAt)! };
    }),
    roles: [...a.roles]
      .sort((x, y) => Number(y.builtIn) - Number(x.builtIn))
      .map((r) => ({ id: r.id, name: r.name, description: r.description, permissions: rolePermissions(r), builtIn: r.builtIn, staff: a.staff.filter((s) => s.roleId === r.id).length })),
  };
}

const staffLike = () => adminDb().staff.map((s) => ({ userId: s.userId, roleId: s.roleId, disabled: s.disabled }));
const refuse = (problem: string | null, code: "permission_denied" | "conflict" | "invalid" = "permission_denied") => {
  if (problem) throw new ApiError(problem, code);
};
const refuseRoleEdit = (problem: string | null) => {
  if (problem) throw new ApiError(problem, /don't have yourself/.test(problem) ? "permission_denied" : "invalid");
};
const ordered = (keys: readonly string[]) => ALL_PERMISSIONS.filter((k) => keys.includes(k));

function staffTarget(userId: string) {
  const st = adminDb().staff.find((s) => s.userId === userId);
  if (!st) throw new ApiError("That person isn't staff.", "not_found");
  const role = adminDb().roles.find((r) => r.id === st.roleId)!;
  return { st, role, user: userOf(userId) };
}

function customerTarget(id: string, what: string) {
  const { user } = meStaff();
  if (id === user.id) throw new ApiError(`You can't ${what} yourself.`, "invalid");
  const u = userOf(id);
  const st = adminDb().staff.find((s) => s.userId === id);
  if (st && !st.disabled) throw new ApiError(`${u.email} is staff. Turn their staff access off first (Staff and roles).`, "conflict");
  return u;
}

/* ---------- the API ---------- */

export const adminApi = {
  me: () => read("shell", () => meView(), () => meView()),

  twoFactorSetup: (input: { password?: string } = {}) =>
    adminWrite((): TwoFactorSetup => {
      const { a, user } = gate("self");
      if (a.twoFactor.enabled) throw new ApiError("Two-step login is already set up. If you lost your phone, ask a Super admin to reset it.", "conflict");
      if (user.methods.includes("password") && !input.password) throw new ApiError("Enter your password to set up two-step login.", "invalid", { password: "required" });
      if (input.password?.toLowerCase() === "wrong") throw new ApiError("That password isn't right.", "invalid", { password: "wrong" });
      a.twoFactor.backupCodes = backupCodesFor(a.seq);
      const label = encodeURIComponent(`${TOTP_ISSUER}:${user.email}`);
      return { totpUri: `otpauth://totp/${label}?secret=${MOCK_TOTP_SECRET}&issuer=${TOTP_ISSUER}&digits=6&period=30`, secret: MOCK_TOTP_SECRET, backupCodes: a.twoFactor.backupCodes };
    }),
  twoFactorConfirm: (code: string) =>
    adminWrite((): AdminMe => {
      const { a, user } = gate("self");
      if (a.twoFactor.enabled) throw new ApiError("Two-step login is already set up.", "conflict");
      if (!a.twoFactor.backupCodes.length) throw new ApiError("Start the setup first.", "invalid");
      if (!codeOk(code)) throw new ApiError("That code didn't work. Check the time on your phone and try the newest code.", "invalid", { code: "wrong" });
      a.twoFactor.enabled = true;
      a.twoFactor.verified = true;
      rememberTwoStep(true);
      audit("self", "staff.two_factor_on", "user", user.id, user.email, "");
      return meView();
    }),
  twoFactorVerify: (code: string) =>
    adminWrite((): AdminMe => {
      const { a, user } = gate("self");
      if (!a.twoFactor.enabled) throw new ApiError("Set up two-step login first.", "permission_denied", { twoFactor: "setup" });
      const c = code.trim().toUpperCase();
      const backup = a.twoFactor.backupCodes.indexOf(c.includes("-") ? c : `${c.slice(0, 5)}-${c.slice(5)}`);
      if (backup >= 0) {
        a.twoFactor.backupCodes.splice(backup, 1);
        audit("self", "staff.backup_code_used", "user", user.id, user.email, "");
      } else if (!codeOk(code)) throw new ApiError("That code didn't work. Check the time on your phone and try the newest code.", "invalid", { code: "wrong" });
      a.twoFactor.verified = true;
      rememberTwoStep(true);
      return meView();
    }),

  overview: () =>
    read("page", () => {
      gate("overview.view");
      return overviewOf();
    }, () => {
      gate("overview.view");
      return { ...overviewOf(), paying: [], revenue: [] };
    }),

  users: (q: PageQuery = {}) =>
    read("page", () => {
      gate("users.view");
      const all = [...adminDb().users].filter((u) => matches(q.q, u.name, u.email, u.id)).sort((x, y) => y.createdAt - x.createdAt);
      return page(all.map(userRow), q.page);
    }, (): Paged<AdminUserRow> => ({ items: [], page: 1, pageSize: PAGE, total: 0 })),
  user: (id: string) => {
    const get = () => {
      gate("users.view");
      return userDetail(userOf(id));
    };
    return read("page", get, get);
  },
  suspendUser: (id: string, reason: string) =>
    adminWrite(() => {
      gate("users.suspend");
      const why = reasonOk(reason);
      const u = customerTarget(id, "suspend");
      if (!u.suspendedAt) {
        u.suspendedAt = now();
        audit("users.suspend", "user.suspended", "user", u.id, u.email, why, { sessionsEnded: 1 });
      }
      return userDetail(u);
    }),
  restoreUser: (id: string, reason: string) =>
    adminWrite(() => {
      gate("users.suspend");
      const why = reasonOk(reason);
      const u = userOf(id);
      if (u.suspendedAt) {
        u.suspendedAt = null;
        audit("users.suspend", "user.restored", "user", u.id, u.email, why);
      }
      return userDetail(u);
    }),
  exportUser: async (id: string, reason: string): Promise<FileOut> => {
    // the file is made after the (cloned) write: a Blob doesn't survive the mock's copy of answers
    const f = await adminWrite(() => {
      gate("privacy.export");
      const why = reasonOk(reason);
      const u = userOf(id);
      audit("privacy.export", "privacy.exported", "user", u.id, u.email, why);
      const d = userDetail(u);
      const file = { exportedAt: new Date(now()).toISOString(), user: { id: u.id, name: u.name, email: u.email, emailVerified: u.emailVerified, createdAt: d.createdAt }, logins: u.methods.map((m) => ({ provider: m })), memberships: d.memberships };
      return { text: JSON.stringify(file, null, 2), filename: `contentbee-account-${u.id}.json` };
    });
    return { blob: new Blob([f.text], { type: "application/json" }), filename: f.filename };
  },
  deleteUser: (id: string, input: { reason: string; confirmEmail: string }) =>
    adminWrite((): DeleteUserOut => {
      gate("privacy.delete");
      const why = reasonOk(input.reason);
      const u = customerTarget(id, "delete");
      if (input.confirmEmail.trim().toLowerCase() !== u.email.toLowerCase()) throw new ApiError(`Type ${u.email} to confirm.`, "invalid", { confirmEmail: "mismatch" });
      const a = adminDb();
      let deleting = 0;
      for (const w of a.workspaces) {
        if (w.ownerId === u.id && w.status !== "deletion_pending") {
          w.status = "deletion_pending";
          deleting++;
        }
        w.members = w.members.filter((m) => m.userId !== u.id);
        if (w.ownerId === u.id) w.ownerId = null;
      }
      a.users = a.users.filter((x) => x.id !== u.id);
      audit("privacy.delete", "privacy.deleted", "user", u.id, "deleted account", why, { workspacesDeleting: deleting });
      return { deleted: true, workspacesDeleting: deleting };
    }),

  workspaces: (q: PageQuery = {}) =>
    read("page", () => {
      gate("workspaces.view");
      const a = adminDb();
      const all = [...a.workspaces]
        .filter((w) => {
          const owner = a.users.find((u) => u.id === w.ownerId);
          return matches(q.q, w.name, w.id, owner?.email);
        })
        .sort((x, y) => y.createdAt - x.createdAt);
      return page(all.map(workspaceRow), q.page);
    }, (): Paged<AdminWorkspaceRow> => ({ items: [], page: 1, pageSize: PAGE, total: 0 })),
  workspace: (id: string) => {
    const get = () => {
      gate("workspaces.view");
      return workspaceDetail(workspaceOf(id));
    };
    return read("page", get, get);
  },
  suspendWorkspace: (id: string, reason: string) =>
    adminWrite(() => {
      gate("workspaces.suspend");
      const why = reasonOk(reason);
      const w = workspaceOf(id);
      if (!w.suspendedAt) {
        w.suspendedAt = now();
        audit("workspaces.suspend", "workspace.suspended", "workspace", w.id, nameOf(w), why);
      }
      // the demo's own workspace shows it to its team (the banner, changes refused)
      if (w.id === DEMO_WORKSPACE) getDb().workspace.suspended = true;
      return workspaceDetail(w);
    }),
  restoreWorkspace: (id: string, reason: string) =>
    adminWrite(() => {
      gate("workspaces.suspend");
      const why = reasonOk(reason);
      const w = workspaceOf(id);
      if (w.suspendedAt) {
        w.suspendedAt = null;
        audit("workspaces.suspend", "workspace.restored", "workspace", w.id, nameOf(w), why);
      }
      if (w.id === DEMO_WORKSPACE) delete getDb().workspace.suspended;
      return workspaceDetail(w);
    }),
  startViewAs: (id: string, reason: string) =>
    adminWrite((): ViewAs => {
      const { a } = gate("workspaces.view_as");
      const why = reasonOk(reason);
      const w = workspaceOf(id);
      const until = now() + VIEW_AS_MINUTES * 60_000;
      a.viewAs = { workspaceId: w.id, until };
      const name = nameOf(w);
      audit("workspaces.view_as", "workspace.viewed_as", "workspace", w.id, name, why, { minutes: VIEW_AS_MINUTES });
      return { workspaceId: w.id, name, until: new Date(until).toISOString() };
    }),
  endViewAs: () =>
    adminWrite(() => {
      const { a } = gate("workspaces.view_as");
      const ended = !!a.viewAs;
      a.viewAs = null;
      return { ended };
    }),

  staff: () => {
    const get = () => {
      gate("staff.view");
      return staffList();
    };
    return read("page", get, get);
  },
  addStaff: (input: { email: string; roleId: string; reason: string }) =>
    adminWrite(() => {
      const { a, perms } = gate("staff.manage");
      const why = reasonOk(input.reason);
      const role = a.roles.find((r) => r.id === input.roleId);
      if (!role) throw new ApiError("That role doesn't exist.", "invalid", { roleId: "unknown" });
      const u = a.users.find((x) => x.email.toLowerCase() === input.email.trim().toLowerCase());
      if (!u) throw new ApiError("No account uses that email. The person signs up first, then you add them.", "not_found");
      refuse(grantProblem(perms, rolePermissions(role)));
      if (a.staff.some((s) => s.userId === u.id)) throw new ApiError(`${u.email} is already staff. Change their role instead.`, "conflict");
      a.staff.push({ userId: u.id, roleId: role.id, disabled: false, addedAt: now() });
      audit("staff.manage", "staff.added", "user", u.id, u.email, why, { role: role.id });
      return staffList();
    }),
  setStaffRole: (userId: string, input: { roleId: string; reason: string }) =>
    adminWrite(() => {
      const { a, perms } = gate("staff.manage");
      const why = reasonOk(input.reason);
      const { st, role: current, user } = staffTarget(userId);
      const role = a.roles.find((r) => r.id === input.roleId);
      if (!role) throw new ApiError("That role doesn't exist.", "invalid", { roleId: "unknown" });
      if (st.roleId === role.id) return staffList();
      refuse(outranksProblem(perms, rolePermissions(current)));
      refuse(grantProblem(perms, rolePermissions(role)));
      if (leavesNoSuperAdmin(staffLike(), { userId, roleId: role.id })) throw new ApiError(LAST_SUPER_ADMIN_TEXT, "conflict");
      const from = st.roleId;
      st.roleId = role.id;
      audit("staff.manage", "staff.role_changed", "user", userId, user.email, why, { from, to: role.id });
      return staffList();
    }),
  disableStaff: (userId: string, reason: string) =>
    adminWrite(() => {
      const { perms } = gate("staff.manage");
      const why = reasonOk(reason);
      const { st, role, user } = staffTarget(userId);
      if (st.disabled) return staffList();
      refuse(outranksProblem(perms, rolePermissions(role)));
      if (leavesNoSuperAdmin(staffLike(), { userId, disabled: true })) throw new ApiError(LAST_SUPER_ADMIN_TEXT, "conflict");
      st.disabled = true;
      audit("staff.manage", "staff.disabled", "user", userId, user.email, why);
      return staffList();
    }),
  enableStaff: (userId: string, reason: string) =>
    adminWrite(() => {
      const { perms } = gate("staff.manage");
      const why = reasonOk(reason);
      const { st, role, user } = staffTarget(userId);
      if (!st.disabled) return staffList();
      refuse(grantProblem(perms, rolePermissions(role)));
      st.disabled = false;
      audit("staff.manage", "staff.enabled", "user", userId, user.email, why);
      return staffList();
    }),
  resetStaffTwoFactor: (userId: string, reason: string) =>
    adminWrite(() => {
      const { a, perms } = gate("staff.manage");
      const why = reasonOk(reason);
      const { role, user } = staffTarget(userId);
      refuse(outranksProblem(perms, rolePermissions(role)));
      user.twoFactor = false;
      if (userId === a.meId) {
        a.twoFactor = { enabled: false, verified: false, backupCodes: [] };
        rememberTwoStep(false);
      }
      audit("staff.manage", "staff.two_factor_reset", "user", userId, user.email, why);
      return staffList();
    }),

  createRole: (input: RoleInput) =>
    adminWrite(() => {
      const { a, perms } = gate("roles.manage");
      const why = reasonOk(input.reason);
      refuseRoleEdit(roleEditProblem(perms, null, input));
      const name = input.name.trim();
      if (a.roles.some((r) => r.name.toLowerCase() === name.toLowerCase())) throw new ApiError("A role with that name already exists.", "conflict", { name: "taken" });
      const id = `role-${++a.seq}`;
      a.roles.push({ id, name, description: input.description.trim(), permissions: ordered(input.permissions), builtIn: false });
      audit("roles.manage", "role.created", "role", id, name, why, { permissions: ordered(input.permissions) });
      return staffList();
    }),
  updateRole: (id: string, patch: RolePatch) =>
    adminWrite(() => {
      const { a, perms } = gate("roles.manage");
      const why = reasonOk(patch.reason);
      const r = a.roles.find((x) => x.id === id);
      if (!r) throw new ApiError("That role no longer exists.", "not_found");
      const change = { name: patch.name, description: patch.description, permissions: patch.permissions };
      refuseRoleEdit(roleEditProblem(perms, r, change));
      if (change.permissions !== undefined) refuse(outranksProblem(perms, rolePermissions(r)));
      if (change.name && change.name.trim().toLowerCase() !== r.name.toLowerCase() && a.roles.some((x) => x.name.toLowerCase() === change.name!.trim().toLowerCase()))
        throw new ApiError("A role with that name already exists.", "conflict", { name: "taken" });
      const before = { name: r.name, permissions: r.permissions };
      if (change.name) r.name = change.name.trim();
      if (change.description !== undefined) r.description = change.description.trim();
      if (change.permissions) r.permissions = ordered(change.permissions);
      audit("roles.manage", "role.changed", "role", id, r.name, why, { ...(change.permissions ? { from: before.permissions, to: r.permissions } : {}), ...(r.name !== before.name ? { renamedFrom: before.name } : {}) });
      return staffList();
    }),
  deleteRole: (id: string, reason: string) =>
    adminWrite(() => {
      const { a, perms } = gate("roles.manage");
      const why = reasonOk(reason);
      const r = a.roles.find((x) => x.id === id);
      if (!r) throw new ApiError("That role no longer exists.", "not_found");
      refuse(roleDeleteProblem(r, a.staff.filter((s) => s.roleId === id).length), "conflict");
      refuse(outranksProblem(perms, rolePermissions(r)));
      a.roles = a.roles.filter((x) => x.id !== id);
      audit("roles.manage", "role.deleted", "role", id, r.name, why, { permissions: r.permissions });
      return staffList();
    }),

  audit: (q: AdminAuditQuery = {}) =>
    read("page", (): AdminAuditPage => {
      gate("audit.view");
      const a = adminDb();
      const t = q.target?.trim().toLowerCase();
      const rows = a.audit.filter((r) => {
        if (q.staff && (q.staff === "cli" ? r.staff.id !== null : r.staff.id !== q.staff)) return false;
        if (q.action && r.action !== q.action) return false;
        if (t && ![r.targetId, r.targetType, r.targetLabel].some((x) => x?.toLowerCase().includes(t))) return false;
        if (q.from && r.at.slice(0, 10) < q.from) return false;
        if (q.to && r.at.slice(0, 10) > q.to) return false;
        return true;
      });
      const options = new Map<string, string>();
      for (const r of a.audit) if (!options.has(r.staff.id ?? "cli")) options.set(r.staff.id ?? "cli", r.staff.label);
      return { ...page(rows, Number(q.page ?? 1), AUDIT_PAGE), staffOptions: [...options].map(([id, label]) => ({ id, label })), actions: [...new Set(a.audit.map((r) => r.action))].sort() };
    }, (): AdminAuditPage => ({ items: [], page: 1, pageSize: AUDIT_PAGE, total: 0, staffOptions: [], actions: [] })),

  /** Demo only (scenario panel and tests): which staff member the admin area is signed in as. */
  devActAs: (userId: string) =>
    adminWrite(() => {
      const a = adminDb();
      if (!a.staff.some((s) => s.userId === userId)) throw new ApiError("That person isn't staff.", "not_found");
      a.meId = userId;
      return meView();
    }),
};
