/* (AD1) The admin services behind /v1/admin (specs/backend/api.md §2.13). Every write needs a reason and leaves an
   admin audit row; the sensitive reads (view as customer, a privacy export) do too. No secret ever leaves here: no
   token, key, password, cookie, private message or card number (the repo selects none of them). */
import { createHash } from "node:crypto";
import type { z } from "zod";
import { fromNodeHeaders } from "better-auth/node";
import { adminBusinessRepo, adminRepo, billingRepo, browserRepo, withSystem, withWorkspace, workspacesRepo } from "@contentbee/db";
import { uuidv7 } from "@contentbee/config";
import { BRAND } from "@contentbee/shared/brand";
import type {
  AdminAuditPageSchema, AdminMeSchema, AdminOverviewSchema, AdminStaffListSchema, AdminUserDetailSchema, AdminUserRowSchema, AdminWorkspaceDetailSchema, AdminWorkspaceRowSchema,
} from "@contentbee/shared/contract";
import {
  adminWorkspaceName, ALL_PERMISSIONS, grantProblem, LAST_SUPER_ADMIN_TEXT, leavesNoSuperAdmin, outranksProblem, roleDeleteProblem, roleEditProblem, rolePermissions, TOTP_ISSUER, VIEW_AS_MINUTES,
} from "@contentbee/shared/rules/admin-permissions";
import { AI_COST_CURRENCY } from "@contentbee/shared/rules/ai";
import type { AiCostAlert } from "@contentbee/shared/rules/ai-usage";
import type { Role } from "@contentbee/shared/types";
import { HttpError } from "../errors";
import { isUuid } from "../plugins/contract";
import { audit as workspaceAudit } from "../services/common";
import { DELETE_GRACE_DAYS } from "../services/settings";
import { record, recordIn } from "./audit";
import { notFound, type AdminDeps, type StaffCtx } from "./gate";

type Me = z.infer<typeof AdminMeSchema>;
type Overview = z.infer<typeof AdminOverviewSchema>;
type UserRow = z.infer<typeof AdminUserRowSchema>;
type UserDetail = z.infer<typeof AdminUserDetailSchema>;
type WorkspaceRow = z.infer<typeof AdminWorkspaceRowSchema>;
type WorkspaceDetail = z.infer<typeof AdminWorkspaceDetailSchema>;
type StaffList = z.infer<typeof AdminStaffListSchema>;
type AuditPage = z.infer<typeof AdminAuditPageSchema>;

export const PAGE = 25;
const AUDIT_PAGE = 50;
export const iso = (v: Date | string | null | undefined): string | null => (v == null ? null : new Date(v).toISOString());

/* ---------- Better Auth's two-factor endpoints, called server-side with the person's own cookies ---------- */

const TWO_FACTOR_ERRORS: Record<string, string> = {
  INVALID_CODE: "That code didn't work. Check the time on your phone and try the newest code.",
  INVALID_BACKUP_CODE: "That backup code didn't work (each one works once).",
  INVALID_PASSWORD: "That password isn't right.",
  TOTP_ALREADY_ENABLED: "Two-step login is already set up.",
  TOTP_NOT_ENABLED: "Two-step login isn't set up yet.",
  ACCOUNT_TEMPORARILY_LOCKED: "Too many wrong codes: two-step login is locked for 15 minutes.",
};

async function viaAuth<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const code = (e as { body?: { code?: string } }).body?.code;
    if (code === "INVALID_PASSWORD") throw new HttpError("invalid", TWO_FACTOR_ERRORS[code], { password: "wrong" });
    if (code === "ACCOUNT_TEMPORARILY_LOCKED") throw new HttpError("rate_limited", TWO_FACTOR_ERRORS[code]);
    if (code && TWO_FACTOR_ERRORS[code]) throw new HttpError(code.startsWith("TOTP_") ? "conflict" : "invalid", TWO_FACTOR_ERRORS[code], code.startsWith("INVALID") ? { code: "wrong" } : undefined);
    throw e;
  }
}

/** The session token in a Set-Cookie list (Better Auth signs it: "<token>.<signature>", URL-encoded). */
export function sessionTokenFrom(cookies: string[]): string | null {
  for (const c of cookies) {
    const [pair] = c.split(";");
    const eq = pair.indexOf("=");
    if (eq < 0) continue;
    const name = pair.slice(0, eq).trim();
    if (!name.endsWith(".session_token")) continue;
    const value = decodeURIComponent(pair.slice(eq + 1).trim());
    if (value) return value.split(".")[0];
  }
  return null;
}

const isBackupCode = (code: string) => /^[A-Za-z0-9]{5}-?[A-Za-z0-9]{5}$/.test(code) && !/^\d{6}$/.test(code);

/* ---------- me and two-step login ---------- */

async function meOf(d: AdminDeps, c: StaffCtx, over: Partial<Pick<StaffCtx, "twoFactor" | "viewAs">> = {}): Promise<Me> {
  const viewAs = over.viewAs !== undefined ? over.viewAs : c.viewAs;
  const ws = viewAs ? await withSystem(d.db, (s) => adminRepo.workspaceName(s, viewAs.workspaceId)) : null;
  return {
    user: c.user,
    role: { id: c.roleId, name: c.roleName },
    permissions: c.perms,
    twoFactor: over.twoFactor ?? c.twoFactor,
    viewAs: viewAs && ws ? { workspaceId: viewAs.workspaceId, name: adminWorkspaceName(ws), until: viewAs.until.toISOString() } : null,
  };
}

export const me = (d: AdminDeps, c: StaffCtx) => meOf(d, c);

export async function twoFactorSetup(d: AdminDeps, c: StaffCtx, body: { password?: string }) {
  if (c.twoFactor.enabled) throw new HttpError("conflict", "Two-step login is already set up. If you lost your phone, ask a Super admin to reset it.");
  if (c.twoFactor.needsPassword && !body.password) throw new HttpError("invalid", "Enter your password to set up two-step login.", { password: "required" });
  const r = await viaAuth(() =>
    d.auth.api.enableTwoFactor({ body: { ...(body.password ? { password: body.password } : {}), issuer: TOTP_ISSUER }, headers: fromNodeHeaders(c.req.headers) }),
  );
  const out = r as { totpURI: string; backupCodes: string[] };
  return { totpUri: out.totpURI, secret: new URL(out.totpURI).searchParams.get("secret") ?? "", backupCodes: out.backupCodes };
}

export async function twoFactorConfirm(d: AdminDeps, c: StaffCtx, body: { code: string }): Promise<Me> {
  if (c.twoFactor.enabled) throw new HttpError("conflict", "Two-step login is already set up.");
  // Better Auth turns two-step login on and replaces the session (a new cookie): the new session is the verified one.
  const { headers } = await viaAuth(() => d.auth.api.verifyTOTP({ body: { code: body.code.replace(/\s/g, "") }, headers: fromNodeHeaders(c.req.headers), returnHeaders: true }));
  const cookies = headers.getSetCookie();
  if (cookies.length) c.reply.header("set-cookie", cookies);
  const token = sessionTokenFrom(cookies);
  const now = d.clock.now();
  await withSystem(d.db, async (s) => {
    const sessionId = (token && (await adminRepo.sessionIdByToken(s, token))) || c.sessionId;
    await adminRepo.markVerified(s, sessionId, c.user.id, now);
  });
  await record(d, c, { permission: "self", action: "staff.two_factor_on", targetType: "user", targetId: c.user.id, targetLabel: c.user.email });
  return meOf(d, c, { twoFactor: { enabled: true, verified: true, needsPassword: c.twoFactor.needsPassword }, viewAs: null });
}

export async function twoFactorVerify(d: AdminDeps, c: StaffCtx, body: { code: string }): Promise<Me> {
  if (!c.twoFactor.enabled) throw new HttpError("permission_denied", "Set up two-step login first.", { twoFactor: "setup" });
  const code = body.code.replace(/\s/g, "");
  const headers = fromNodeHeaders(c.req.headers);
  if (isBackupCode(code)) await viaAuth(() => d.auth.api.verifyBackupCode({ body: { code }, headers }));
  else await viaAuth(() => d.auth.api.verifyTOTP({ body: { code }, headers }));
  await withSystem(d.db, (s) => adminRepo.markVerified(s, c.sessionId, c.user.id, d.clock.now()));
  if (isBackupCode(code)) await record(d, c, { permission: "self", action: "staff.backup_code_used", targetType: "user", targetId: c.user.id, targetLabel: c.user.email });
  return meOf(d, c, { twoFactor: { ...c.twoFactor, verified: true } });
}

/* ---------- overview ---------- */

/** An alert as the pages show it: cents, and a name that is never empty. */
export const aiAlertView = (a: AiCostAlert): Overview["aiAlerts"][number] => ({ ...a, name: a.workspaceId ? adminWorkspaceName({ name: a.name }) : a.name, spentUsd: Math.round(a.spentUsd * 100) / 100 });

export async function overview(d: AdminDeps): Promise<Overview> {
  const now = d.clock.now();
  const { aiAlerts } = await d.services.settings.get();
  const { r, ai } = await withSystem(d.db, async (s) => ({ r: await adminRepo.overviewCounts(s, now), ai: await adminBusinessRepo.aiToday(s, aiAlerts, now) }));
  // 30 days of sign-ups, one bar per UTC day (oldest first), days without any shown as 0
  const byDay = new Map(r.daily.map((x) => [x.day, Number(x.n)]));
  const daily = Array.from({ length: 30 }, (_, i) => {
    const day = new Date(now.getTime() - (29 - i) * 864e5).toISOString().slice(0, 10);
    return { day, n: byDay.get(day) ?? 0 };
  });
  const revenue = new Map<string, number>();
  for (const p of r.priced) {
    // (AD2) what this customer pays: the price they signed up with, else the plan's price now
    const price = p.price ?? (p.prices as Record<string, Record<string, number>>)?.[p.currency]?.[p.cycle];
    if (typeof price !== "number") continue;
    revenue.set(p.currency, (revenue.get(p.currency) ?? 0) + (p.cycle === "year" ? price / 12 : price));
  }
  return {
    at: now.toISOString(),
    signUps: { d7: Number(r.users?.d7 ?? 0), d30: Number(r.users?.d30 ?? 0), daily },
    trials: Number(r.sub?.trials ?? 0),
    paying: r.paying.map((p) => ({ planId: p.planId, plan: p.plan, n: Number(p.n) })),
    revenue: [...revenue].map(([currency, monthly]) => ({ currency, monthly: Math.round(monthly * 100) / 100 })).sort((a, b) => b.monthly - a.monthly),
    cancellations: { d30: Number(r.sub?.canceled30 ?? 0), scheduled: Number(r.sub?.scheduled ?? 0) },
    aiCost: { d30: Math.round(r.aiCost30 / 10_000) / 100, currency: AI_COST_CURRENCY },
    aiAlerts: ai.alerts.map(aiAlertView),
    failedPosts: { d7: r.failed7 },
    workspaces: { total: Number(r.workspaces?.total ?? 0), suspended: Number(r.workspaces?.suspended ?? 0) },
  };
}

/* ---------- users ---------- */

const userRow = (u: Awaited<ReturnType<typeof adminRepo.userPage>>["items"][number]): UserRow => ({
  id: u.id,
  name: u.name,
  email: u.email,
  emailVerified: u.emailVerified,
  createdAt: iso(u.createdAt)!,
  lastSeenAt: iso(u.lastSeenAt),
  workspaces: Number(u.workspaces),
  staffRole: u.staffRole ? (u.staffDisabledAt ? `${u.staffRole} (off)` : u.staffRole) : null,
  suspendedAt: iso(u.suspendedAt),
});

export async function users(d: AdminDeps, q: { q?: string; page: number }) {
  const r = await withSystem(d.db, (s) => adminRepo.userPage(s, q.q || undefined, q.page, PAGE));
  return { items: r.items.map(userRow), page: q.page, pageSize: PAGE, total: r.total };
}

const METHOD: Record<string, string> = { credential: "password", google: "google" };

export async function user(d: AdminDeps, id: string): Promise<UserDetail> {
  const out = await withSystem(d.db, async (s) => {
    const u = await adminRepo.userById(s, id);
    if (!u) return null;
    const st = await adminRepo.staffFor(s, id);
    return { u, st, methods: await adminRepo.loginMethods(s, id), ms: await adminRepo.memberships(s, id) };
  });
  if (!out) throw new HttpError("not_found", "That person no longer exists.");
  const { u, st, methods, ms } = out;
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    emailVerified: u.emailVerified,
    createdAt: iso(u.createdAt)!,
    lastSeenAt: iso(u.lastSeenAt),
    workspaces: Number(u.workspaces),
    staffRole: st ? st.roleName : null,
    suspendedAt: iso(u.suspendedAt),
    methods: [...new Set(methods.map((m) => METHOD[m] ?? m))],
    twoFactor: u.twoFactorEnabled,
    memberships: ms.map((m) => ({ workspaceId: m.workspaceId, name: m.name, role: m.role as Role, status: m.status })),
    staff: st ? { roleId: st.roleId, roleName: st.roleName, disabled: !!st.disabledAt } : null,
  };
}

/** Staff can't suspend or delete themselves, nor enabled staff (turn their staff access off first). */
async function customerTarget(d: AdminDeps, c: StaffCtx, id: string, what: string) {
  if (id === c.user.id) throw new HttpError("invalid", `You can't ${what} yourself.`);
  const t = await withSystem(d.db, async (s) => ({ u: await adminRepo.userById(s, id), st: await adminRepo.staffFor(s, id) }));
  if (!t.u) throw new HttpError("not_found", "That person no longer exists.");
  if (t.st && !t.st.disabledAt) throw new HttpError("conflict", `${t.u.email} is staff. Turn their staff access off first (Staff and roles).`);
  return t.u;
}

export async function suspendUser(d: AdminDeps, c: StaffCtx, id: string, reason: string): Promise<UserDetail> {
  const u = await customerTarget(d, c, id, "suspend");
  if (!u.suspendedAt) {
    const now = d.clock.now();
    await withSystem(d.db, async (s) => {
      await adminRepo.setUserSuspended(s, id, now, now);
      const ended = await adminRepo.deleteSessions(s, id);
      await recordIn(s, d, c, { permission: "users.suspend", action: "user.suspended", targetType: "user", targetId: id, targetLabel: u.email, reason, detail: { sessionsEnded: ended } });
    });
  }
  return user(d, id);
}

export async function restoreUser(d: AdminDeps, c: StaffCtx, id: string, reason: string): Promise<UserDetail> {
  const u = await withSystem(d.db, (s) => adminRepo.userById(s, id));
  if (!u) throw new HttpError("not_found", "That person no longer exists.");
  if (u.suspendedAt) {
    await withSystem(d.db, async (s) => {
      await adminRepo.setUserSuspended(s, id, null, d.clock.now());
      await recordIn(s, d, c, { permission: "users.suspend", action: "user.restored", targetType: "user", targetId: id, targetLabel: u.email, reason });
    });
  }
  return user(d, id);
}

/** A privacy request: the person's own data as a JSON file (profile, ways to log in, sessions without tokens, workspaces). */
export async function exportUser(d: AdminDeps, c: StaffCtx, id: string, reason: string) {
  const data = await withSystem(d.db, (s) => adminRepo.userExport(s, id));
  if (!data) throw new HttpError("not_found", "That person no longer exists.");
  await record(d, c, { permission: "privacy.export", action: "privacy.exported", targetType: "user", targetId: id, targetLabel: data.user.email, reason });
  const file = { exportedAt: d.clock.now().toISOString(), ...data, logins: data.logins.map((l) => ({ ...l, provider: METHOD[l.provider] ?? l.provider })) };
  return { body: Buffer.from(JSON.stringify(file, null, 2)), mime: "application/json", filename: `${BRAND.slug}-account-${id}.json` };
}

/** A privacy request: deletes the account. Workspaces only this person owns start the usual deletion flow (14 days,
 *  then the hard delete); their other memberships end. The audit keeps a hash of the email, not the email. */
export async function deleteUser(d: AdminDeps, c: StaffCtx, id: string, body: { reason: string; confirmEmail: string }) {
  const u = await customerTarget(d, c, id, "delete");
  if (body.confirmEmail.trim().toLowerCase() !== u.email.toLowerCase()) throw new HttpError("invalid", `Type ${u.email} to confirm.`, { confirmEmail: "mismatch" });
  const now = d.clock.now();
  const owned = await withSystem(d.db, (s) => adminRepo.ownedWorkspaces(s, id));
  let deleting = 0;
  for (const w of owned) {
    if (w.status === "deletion_pending") continue;
    await withWorkspace(d.db, w.id, async (s) => {
      await workspacesRepo.update(s, { status: "deletion_pending", deletionAt: new Date(now.getTime() + DELETE_GRACE_DAYS * 864e5) });
      await workspaceAudit(s, {}, "workspace.deletion_requested", `${BRAND.support} started deleting this workspace: its owner's account was deleted on request (in ${DELETE_GRACE_DAYS} days)`, { type: "workspace", id: w.id }, "system");
    });
    deleting++;
  }
  const emailHash = createHash("sha256").update(u.email.toLowerCase()).digest("hex");
  await withSystem(d.db, async (s) => {
    await adminRepo.detachMemberships(s, id, now);
    await adminRepo.deleteUser(s, id);
    await recordIn(s, d, c, { permission: "privacy.delete", action: "privacy.deleted", targetType: "user", targetId: id, targetLabel: "deleted account", reason: body.reason, detail: { emailSha256: emailHash, workspacesDeleting: deleting } });
  });
  return { deleted: true as const, workspacesDeleting: deleting };
}

/* ---------- workspaces ---------- */

/** "This period" for a workspace without a billing period: the app clock's calendar month (UTC). */
const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

type WsRow = NonNullable<Awaited<ReturnType<typeof adminRepo.workspaceById>>>;
const workspaceRow = (w: WsRow): WorkspaceRow => ({
  id: w.id,
  name: w.name,
  owner: w.owner ?? null,
  plan: { id: w.planId, name: w.planName },
  subscription: w.subscription ?? null,
  status: w.status,
  suspendedAt: iso(w.suspendedAt),
  createdAt: iso(w.createdAt)!,
  region: { country: w.country ?? null, timezone: w.timezone ?? null },
  postsThisPeriod: Number(w.postsThisPeriod ?? 0),
});

export async function workspaces(d: AdminDeps, q: { q?: string; page: number }) {
  const r = await withSystem(d.db, (s) => adminRepo.workspacePage(s, q.q || undefined, q.page, PAGE, monthStart(d.clock.now())));
  return { items: r.items.map(workspaceRow), page: q.page, pageSize: PAGE, total: r.total };
}

export async function workspace(d: AdminDeps, id: string): Promise<WorkspaceDetail> {
  const now = d.clock.now();
  const sys = !isUuid(id) ? null : await withSystem(d.db, async (s) => {
    const w = await adminRepo.workspaceById(s, id, monthStart(now));
    if (!w) return null;
    return {
      w,
      accounts: await adminRepo.workspaceAccounts(s, id),
      members: await adminRepo.workspaceMembers(s, id),
      failures: await adminRepo.recentFailures(s, id),
      ai: await adminRepo.aiCostSince(s, new Date(now.getTime() - 30 * 864e5), id),
    };
  });
  if (!sys) throw new HttpError("not_found", "That workspace no longer exists.");
  const scoped = await withWorkspace(d.db, id, async (s) => ({ a: await billingRepo.allowance(s), devices: await browserRepo.devices(s) }));
  const last = scoped.devices.map((x) => x.lastSeenAt).filter((x): x is Date => !!x).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
  return {
    ...workspaceRow(sys.w),
    postsThisPeriod: scoped.a.enforce ? scoped.a.posts.used : Number(sys.w.postsThisPeriod ?? 0),
    usage: {
      posts: scoped.a.enforce ? scoped.a.posts.used : Number(sys.w.postsThisPeriod ?? 0),
      postsLimit: scoped.a.enforce ? scoped.a.posts.plan + scoped.a.posts.topup : null,
      periodStart: iso(scoped.a.st.period?.start ?? null),
      aiCost30d: Math.round(sys.ai / 10_000) / 100,
      aiCostCurrency: AI_COST_CURRENCY,
    },
    accounts: sys.accounts,
    extension: scoped.devices.length ? { online: scoped.devices.some((x) => x.connected), lastSeenAt: iso(last) } : null,
    failures: sys.failures.map((f) => ({ id: f.id, postId: f.postId, platform: f.platform, note: f.note ?? "", at: iso(f.at)! })),
    members: sys.members.map((m) => ({ name: m.name, email: m.email, role: m.role as Role, status: m.status })),
  };
}

/** Its name for the log and the "viewing as" bar (never empty). */
export async function workspaceOr404(d: AdminDeps, id: string): Promise<string> {
  const ws = isUuid(id) ? await withSystem(d.db, (s) => adminRepo.workspaceName(s, id)) : null;
  if (!ws) throw new HttpError("not_found", "That workspace no longer exists.");
  return adminWorkspaceName(ws);
}

export async function suspendWorkspace(d: AdminDeps, c: StaffCtx, id: string, reason: string): Promise<WorkspaceDetail> {
  const name = await workspaceOr404(d, id);
  const before = await workspace(d, id);
  if (!before.suspendedAt) {
    await withSystem(d.db, async (s) => {
      await adminRepo.setWorkspaceSuspended(s, id, d.clock.now(), d.clock.now());
      await recordIn(s, d, c, { permission: "workspaces.suspend", action: "workspace.suspended", targetType: "workspace", targetId: id, targetLabel: name, reason });
    });
  }
  return workspace(d, id);
}

export async function restoreWorkspace(d: AdminDeps, c: StaffCtx, id: string, reason: string): Promise<WorkspaceDetail> {
  const name = await workspaceOr404(d, id);
  const before = await workspace(d, id);
  if (before.suspendedAt) {
    await withSystem(d.db, async (s) => {
      await adminRepo.setWorkspaceSuspended(s, id, null, d.clock.now());
      await recordIn(s, d, c, { permission: "workspaces.suspend", action: "workspace.restored", targetType: "workspace", targetId: id, targetLabel: name, reason });
    });
  }
  return workspace(d, id);
}

/** Starts "view as customer" for this session (VIEW_AS_MINUTES), audited with the reason. The web then opens the
 *  workspace's home, calendar and approvals read-only (plugins/contract.ts enforces it on the server). */
export async function startViewAs(d: AdminDeps, c: StaffCtx, id: string, reason: string) {
  const name = await workspaceOr404(d, id);
  const until = new Date(d.clock.now().getTime() + VIEW_AS_MINUTES * 60_000);
  await withSystem(d.db, async (s) => {
    await adminRepo.setViewAs(s, c.sessionId, id, until);
    await recordIn(s, d, c, { permission: "workspaces.view_as", action: "workspace.viewed_as", targetType: "workspace", targetId: id, targetLabel: name, reason, detail: { minutes: VIEW_AS_MINUTES } });
  });
  return { workspaceId: id, name, until: until.toISOString() };
}

export async function endViewAs(d: AdminDeps, c: StaffCtx) {
  await withSystem(d.db, (s) => adminRepo.setViewAs(s, c.sessionId, null, null));
  return { ended: !!c.viewAs };
}

/* ---------- staff and roles ---------- */

export async function staffList(d: AdminDeps): Promise<StaffList> {
  return withSystem(d.db, async (s) => {
    const [list, roles] = [await adminRepo.staffList(s), await adminRepo.roles(s)];
    return {
      staff: list.map((x) => ({ userId: x.userId, name: x.name, email: x.email, roleId: x.roleId, roleName: x.roleName, disabled: !!x.disabledAt, twoFactor: x.twoFactorEnabled, addedAt: x.addedAt.toISOString() })),
      roles: roles.map((r) => ({ id: r.id, name: r.name, description: r.description, permissions: rolePermissions(r), builtIn: r.builtIn, staff: r.staff })),
    };
  });
}

async function roleOr(d: AdminDeps, id: string) {
  const r = await withSystem(d.db, (s) => adminRepo.role(s, id));
  if (!r) throw new HttpError("invalid", "That role doesn't exist.", { roleId: "unknown" });
  return r;
}

async function staffTarget(d: AdminDeps, userId: string) {
  const t = await withSystem(d.db, async (s) => ({ st: await adminRepo.staffFor(s, userId), all: await adminRepo.staffList(s) }));
  if (!t.st) throw new HttpError("not_found", "That person isn't staff.");
  return { st: t.st, all: t.all.map((x) => ({ userId: x.userId, roleId: x.roleId, disabled: !!x.disabledAt })) };
}

const refuse = (problem: string | null, code: "permission_denied" | "conflict" | "invalid" = "permission_denied") => {
  if (problem) throw new HttpError(code, problem);
};

export async function addStaff(d: AdminDeps, c: StaffCtx, body: { email: string; roleId: string; reason: string }): Promise<StaffList> {
  const role = await roleOr(d, body.roleId);
  const u = await withSystem(d.db, (s) => adminRepo.userByEmail(s, body.email));
  if (!u) throw new HttpError("not_found", "No account uses that email. The person signs up first, then you add them.");
  refuse(grantProblem(c.perms, rolePermissions(role)));
  const existing = await withSystem(d.db, (s) => adminRepo.staffFor(s, u.id));
  if (existing) throw new HttpError("conflict", `${u.email} is already staff. Change their role instead.`);
  await withSystem(d.db, async (s) => {
    await adminRepo.addStaff(s, { userId: u.id, roleId: role.id, addedBy: c.user.id });
    await recordIn(s, d, c, { permission: "staff.manage", action: "staff.added", targetType: "user", targetId: u.id, targetLabel: u.email, reason: body.reason, detail: { role: role.id } });
  });
  return staffList(d);
}

export async function setStaffRole(d: AdminDeps, c: StaffCtx, userId: string, body: { roleId: string; reason: string }): Promise<StaffList> {
  const { st, all } = await staffTarget(d, userId);
  const role = await roleOr(d, body.roleId);
  if (st.roleId === role.id) return staffList(d);
  refuse(outranksProblem(c.perms, rolePermissions({ id: st.roleId, permissions: st.permissions })));
  refuse(grantProblem(c.perms, rolePermissions(role)));
  if (leavesNoSuperAdmin(all, { userId, roleId: role.id })) throw new HttpError("conflict", LAST_SUPER_ADMIN_TEXT);
  await withSystem(d.db, async (s) => {
    await adminRepo.setStaffRole(s, userId, role.id, d.clock.now());
    await recordIn(s, d, c, { permission: "staff.manage", action: "staff.role_changed", targetType: "user", targetId: userId, targetLabel: st.email, reason: body.reason, detail: { from: st.roleId, to: role.id } });
  });
  return staffList(d);
}

export async function disableStaff(d: AdminDeps, c: StaffCtx, userId: string, reason: string): Promise<StaffList> {
  const { st, all } = await staffTarget(d, userId);
  if (st.disabledAt) return staffList(d);
  refuse(outranksProblem(c.perms, rolePermissions({ id: st.roleId, permissions: st.permissions })));
  if (leavesNoSuperAdmin(all, { userId, disabled: true })) throw new HttpError("conflict", LAST_SUPER_ADMIN_TEXT);
  await withSystem(d.db, async (s) => {
    await adminRepo.setStaffDisabled(s, userId, d.clock.now(), d.clock.now());
    await adminRepo.clearStaffSessions(s, userId);
    await recordIn(s, d, c, { permission: "staff.manage", action: "staff.disabled", targetType: "user", targetId: userId, targetLabel: st.email, reason });
  });
  return staffList(d);
}

export async function enableStaff(d: AdminDeps, c: StaffCtx, userId: string, reason: string): Promise<StaffList> {
  const { st } = await staffTarget(d, userId);
  if (!st.disabledAt) return staffList(d);
  refuse(grantProblem(c.perms, rolePermissions({ id: st.roleId, permissions: st.permissions })));
  await withSystem(d.db, async (s) => {
    await adminRepo.setStaffDisabled(s, userId, null, d.clock.now());
    await recordIn(s, d, c, { permission: "staff.manage", action: "staff.enabled", targetType: "user", targetId: userId, targetLabel: st.email, reason });
  });
  return staffList(d);
}

export async function resetStaffTwoFactor(d: AdminDeps, c: StaffCtx, userId: string, reason: string): Promise<StaffList> {
  const { st } = await staffTarget(d, userId);
  refuse(outranksProblem(c.perms, rolePermissions({ id: st.roleId, permissions: st.permissions })));
  await withSystem(d.db, async (s) => {
    await adminRepo.resetTwoFactor(s, userId, d.clock.now());
    await recordIn(s, d, c, { permission: "staff.manage", action: "staff.two_factor_reset", targetType: "user", targetId: userId, targetLabel: st.email, reason });
  });
  return staffList(d);
}

/** Catalog order, no repeats. */
const ordered = (keys: readonly string[]) => ALL_PERMISSIONS.filter((k) => keys.includes(k));

/** A role edit refused: giving what you don't have is a permission problem (403); the rest is a bad request (422). */
function refuseRoleEdit(problem: string | null) {
  if (problem) throw new HttpError(/don't have yourself/.test(problem) ? "permission_denied" : "invalid", problem);
}

export async function createRole(d: AdminDeps, c: StaffCtx, body: { name: string; description: string; permissions: string[]; reason: string }): Promise<StaffList> {
  refuseRoleEdit(roleEditProblem(c.perms, null, body));
  if (await withSystem(d.db, (s) => adminRepo.roleByName(s, body.name.trim()))) throw new HttpError("conflict", "A role with that name already exists.", { name: "taken" });
  const id = uuidv7();
  await withSystem(d.db, async (s) => {
    await adminRepo.createRole(s, { id, name: body.name.trim(), description: body.description.trim(), permissions: ordered(body.permissions) });
    await recordIn(s, d, c, { permission: "roles.manage", action: "role.created", targetType: "role", targetId: id, targetLabel: body.name.trim(), reason: body.reason, detail: { permissions: ordered(body.permissions) } });
  });
  return staffList(d);
}

export async function updateRole(d: AdminDeps, c: StaffCtx, id: string, body: { name?: string; description?: string; permissions?: string[]; reason: string }): Promise<StaffList> {
  const r = await withSystem(d.db, (s) => adminRepo.role(s, id));
  if (!r) throw new HttpError("not_found", "That role no longer exists.");
  const role = { id: r.id, name: r.name, permissions: r.permissions, builtIn: r.builtIn };
  const { reason, ...patch } = body;
  refuseRoleEdit(roleEditProblem(c.perms, role, patch));
  // changing what a role allows changes it for everyone who has it: only someone who has all of it may
  if (patch.permissions !== undefined) refuse(outranksProblem(c.perms, rolePermissions(r)));
  if (patch.name && patch.name.trim().toLowerCase() !== r.name.toLowerCase()) {
    if (await withSystem(d.db, (s) => adminRepo.roleByName(s, patch.name!.trim()))) throw new HttpError("conflict", "A role with that name already exists.", { name: "taken" });
  }
  const next = { ...(patch.name ? { name: patch.name.trim() } : {}), ...(patch.description !== undefined ? { description: patch.description.trim() } : {}), ...(patch.permissions ? { permissions: ordered(patch.permissions) } : {}) };
  await withSystem(d.db, async (s) => {
    await adminRepo.updateRole(s, id, next, d.clock.now());
    await recordIn(s, d, c, { permission: "roles.manage", action: "role.changed", targetType: "role", targetId: id, targetLabel: next.name ?? r.name, reason, detail: { ...(next.permissions ? { from: r.permissions, to: next.permissions } : {}), ...(next.name && next.name !== r.name ? { renamedFrom: r.name } : {}) } });
  });
  return staffList(d);
}

export async function deleteRole(d: AdminDeps, c: StaffCtx, id: string, reason: string): Promise<StaffList> {
  const roles = await withSystem(d.db, (s) => adminRepo.roles(s));
  const r = roles.find((x) => x.id === id);
  if (!r) throw new HttpError("not_found", "That role no longer exists.");
  refuse(roleDeleteProblem({ id: r.id, name: r.name, permissions: r.permissions, builtIn: r.builtIn }, r.staff), "conflict");
  refuse(outranksProblem(c.perms, rolePermissions(r)));
  await withSystem(d.db, async (s) => {
    await adminRepo.deleteRole(s, id);
    await recordIn(s, d, c, { permission: "roles.manage", action: "role.deleted", targetType: "role", targetId: id, targetLabel: r.name, reason, detail: { permissions: r.permissions } });
  });
  return staffList(d);
}

/* ---------- the admin audit page ---------- */

export async function auditLog(d: AdminDeps, q: { staff?: string; action?: string; target?: string; from?: string; to?: string; page: number }): Promise<AuditPage> {
  const r = await withSystem(d.db, (s) => adminRepo.auditPage(s, q, q.page, AUDIT_PAGE));
  const options = new Map<string, string>();
  for (const o of r.staffOptions) if (!options.has(o.id ?? "cli")) options.set(o.id ?? "cli", o.label);
  return {
    items: r.items.map((a) => ({
      id: a.id,
      at: a.at.toISOString(),
      staff: { id: a.staffUserId, label: a.staffLabel },
      permission: a.permission,
      action: a.action,
      targetType: a.targetType,
      targetId: a.targetId,
      targetLabel: a.targetLabel,
      reason: a.reason,
      detail: (a.detail ?? {}) as Record<string, unknown>,
      ip: a.ip,
    })),
    page: q.page,
    pageSize: AUDIT_PAGE,
    total: r.total,
    staffOptions: [...options].map(([id, label]) => ({ id, label })),
    actions: r.actions,
  };
}

export { notFound };
