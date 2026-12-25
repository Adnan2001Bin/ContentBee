/* (AD1) The admin dashboard's data (specs/backend/security.md §8). Every function takes a SystemTx: the staff tables
   (admin_roles, staff, staff_sessions, admin_audit) give cb_app no privilege, so only withSystem() reaches them, and
   only the API's admin services call this file. Reads never select a secret: no token, key, password hash, cookie or
   card number leaves here (a card is at most its brand and last four, which the billing page already shows). */
import { uuidv7 } from "@contentbee/config";
import { BUILT_IN_ROLES } from "@contentbee/shared/rules/admin-permissions";
import { and, asc, count, desc, eq, gte, ilike, inArray, isNotNull, isNull, lt, ne, or, sql, type SQL } from "drizzle-orm";
import {
  adminAudit, adminRoles, aiUsage, authAccounts, members, plans, publishJobs, sessions, socialAccounts, staff, staffSessions, subscriptions, twoFactors, users, workspaces,
} from "../schema";
import type { DbTx } from "../client";
import type { SystemTx } from "../scope";
import { POST_KEY } from "./billing";

export type AdminRoleRow = typeof adminRoles.$inferSelect;
export type StaffRow = typeof staff.$inferSelect;
export type AdminAuditRow = typeof adminAudit.$inferSelect;

/** LIKE pattern for a search box: the person's text, its wildcards taken literally. */
export const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/* ---------- built-in roles ---------- */

/** Makes sure the built-in roles exist (idempotent; runs on every migrate, like the plan sync). Super admin is always
 *  reset to its fixed name and stored-empty permissions ("all" is computed); the other built-ins are only added when
 *  missing, so permission edits made in the role editor survive. */
export async function syncAdminRoles(tx: DbTx): Promise<void> {
  for (const r of BUILT_IN_ROLES) {
    const permissions = r.permissions === "all" ? [] : [...r.permissions];
    await tx.insert(adminRoles).values({ id: r.id, name: r.name, description: r.description, permissions, builtIn: true }).onConflictDoNothing();
    if (r.permissions === "all") await tx.update(adminRoles).set({ name: r.name, builtIn: true, permissions: [] }).where(eq(adminRoles.id, r.id));
    else await tx.update(adminRoles).set({ builtIn: true }).where(eq(adminRoles.id, r.id));
  }
}

/* ---------- roles ---------- */

export async function roles(s: SystemTx): Promise<(AdminRoleRow & { staff: number })[]> {
  const rows = await s.tx
    .select({ role: adminRoles, staff: sql<number>`(select count(*)::int from staff st where st.role_id = admin_roles.id)` })
    .from(adminRoles)
    .orderBy(desc(adminRoles.builtIn), asc(adminRoles.createdAt), asc(adminRoles.name));
  // Built-ins first in their catalog order, then custom roles by creation.
  const order = new Map(BUILT_IN_ROLES.map((r, i) => [r.id as string, i]));
  return rows.map((r) => ({ ...r.role, staff: Number(r.staff) })).sort((a, b) => (order.get(a.id) ?? 99) - (order.get(b.id) ?? 99));
}

export async function role(s: SystemTx, id: string): Promise<AdminRoleRow | null> {
  const [r] = await s.tx.select().from(adminRoles).where(eq(adminRoles.id, id));
  return r ?? null;
}

export async function roleByName(s: SystemTx, name: string): Promise<AdminRoleRow | null> {
  const [r] = await s.tx.select().from(adminRoles).where(sql`lower(${adminRoles.name}) = lower(${name})`);
  return r ?? null;
}

export async function createRole(s: SystemTx, r: { id: string; name: string; description: string; permissions: string[] }): Promise<AdminRoleRow> {
  const [row] = await s.tx.insert(adminRoles).values({ ...r, builtIn: false }).returning();
  return row;
}

export async function updateRole(s: SystemTx, id: string, patch: { name?: string; description?: string; permissions?: string[] }, now: Date): Promise<void> {
  await s.tx.update(adminRoles).set({ ...patch, updatedAt: now }).where(eq(adminRoles.id, id));
}

export async function deleteRole(s: SystemTx, id: string): Promise<boolean> {
  const out = await s.tx.delete(adminRoles).where(and(eq(adminRoles.id, id), eq(adminRoles.builtIn, false))).returning({ id: adminRoles.id });
  return out.length > 0;
}

/* ---------- staff ---------- */

export type StaffView = { userId: string; name: string; email: string; roleId: string; roleName: string; permissions: string[]; disabledAt: Date | null; twoFactorEnabled: boolean; addedAt: Date };

const staffCols = {
  userId: staff.userId,
  name: users.name,
  email: users.email,
  roleId: staff.roleId,
  roleName: adminRoles.name,
  permissions: adminRoles.permissions,
  disabledAt: staff.disabledAt,
  twoFactorEnabled: users.twoFactorEnabled,
  addedAt: staff.createdAt,
};

export function staffList(s: SystemTx): Promise<StaffView[]> {
  return s.tx.select(staffCols).from(staff).innerJoin(users, eq(users.id, staff.userId)).innerJoin(adminRoles, eq(adminRoles.id, staff.roleId)).orderBy(asc(staff.createdAt), asc(users.email));
}

/** The staff row of a person (enabled or not), with their role; null when they aren't staff. */
export async function staffFor(s: SystemTx, userId: string): Promise<StaffView | null> {
  const [r] = await s.tx.select(staffCols).from(staff).innerJoin(users, eq(users.id, staff.userId)).innerJoin(adminRoles, eq(adminRoles.id, staff.roleId)).where(eq(staff.userId, userId));
  return r ?? null;
}

export async function addStaff(s: SystemTx, r: { userId: string; roleId: string; addedBy: string | null }): Promise<void> {
  await s.tx.insert(staff).values({ id: uuidv7(), ...r });
}

export async function setStaffRole(s: SystemTx, userId: string, roleId: string, now: Date): Promise<void> {
  await s.tx.update(staff).set({ roleId, updatedAt: now }).where(eq(staff.userId, userId));
}

export async function setStaffDisabled(s: SystemTx, userId: string, at: Date | null, now: Date): Promise<void> {
  await s.tx.update(staff).set({ disabledAt: at, updatedAt: now }).where(eq(staff.userId, userId));
}

/* ---------- staff sessions: the two-step check and view as customer ---------- */

export async function staffSession(s: SystemTx, sessionId: string): Promise<typeof staffSessions.$inferSelect | null> {
  const [r] = await s.tx.select().from(staffSessions).where(eq(staffSessions.sessionId, sessionId));
  return r ?? null;
}

/** The session passed the two-step code now. */
export async function markVerified(s: SystemTx, sessionId: string, userId: string, at: Date): Promise<void> {
  await s.tx.insert(staffSessions).values({ sessionId, userId, verifiedAt: at }).onConflictDoUpdate({ target: staffSessions.sessionId, set: { verifiedAt: at, userId } });
}

export async function setViewAs(s: SystemTx, sessionId: string, workspaceId: string | null, until: Date | null): Promise<void> {
  await s.tx.update(staffSessions).set({ viewAsWorkspaceId: workspaceId, viewAsUntil: until }).where(eq(staffSessions.sessionId, sessionId));
}

/** The session's live view-as grant for a workspace (still before its end), or null. */
export async function viewAsGrant(s: SystemTx, sessionId: string, workspaceId: string, now: Date): Promise<{ userId: string; verifiedAt: Date; until: Date } | null> {
  const [r] = await s.tx
    .select({ userId: staffSessions.userId, verifiedAt: staffSessions.verifiedAt, until: staffSessions.viewAsUntil })
    .from(staffSessions)
    .where(and(eq(staffSessions.sessionId, sessionId), eq(staffSessions.viewAsWorkspaceId, workspaceId), sql`${staffSessions.viewAsUntil} > ${now.toISOString()}::timestamptz`));
  return r && r.until ? { userId: r.userId, verifiedAt: r.verifiedAt, until: r.until } : null;
}

/** The two-step check is undone: every staff session of the person must pass a code again (2FA reset, staff access off). */
export async function clearStaffSessions(s: SystemTx, userId: string): Promise<void> {
  await s.tx.delete(staffSessions).where(eq(staffSessions.userId, userId));
}

/** Removes the person's authenticator (staff "reset two-step login"): they set it up again at their next admin visit. */
export async function resetTwoFactor(s: SystemTx, userId: string, now: Date): Promise<void> {
  await s.tx.delete(twoFactors).where(eq(twoFactors.userId, userId));
  await s.tx.update(users).set({ twoFactorEnabled: false, updatedAt: now }).where(eq(users.id, userId));
  await clearStaffSessions(s, userId);
}

/* ---------- the admin audit (append-only) ---------- */

export type AdminAuditInput = {
  staffUserId: string | null;
  staffLabel: string;
  permission: string;
  action: string;
  targetType: string;
  targetId?: string | null;
  targetLabel?: string;
  reason?: string;
  detail?: Record<string, unknown>;
  ip?: string | null;
  at: Date;
};

export async function record(s: SystemTx, e: AdminAuditInput): Promise<AdminAuditRow> {
  const [row] = await s.tx
    .insert(adminAudit)
    .values({ id: uuidv7(), at: e.at, staffUserId: e.staffUserId, staffLabel: e.staffLabel, permission: e.permission, action: e.action, targetType: e.targetType, targetId: e.targetId ?? null, targetLabel: e.targetLabel ?? "", reason: e.reason ?? "", detail: e.detail ?? {}, ip: e.ip ?? null })
    .returning();
  return row;
}

export type AuditFilter = { staff?: string; action?: string; target?: string; from?: string; to?: string };

export async function auditPage(s: SystemTx, f: AuditFilter, page: number, size: number) {
  const where: SQL[] = [];
  if (f.staff) where.push(f.staff === "cli" ? isNull(adminAudit.staffUserId) : eq(adminAudit.staffUserId, f.staff));
  if (f.action) where.push(eq(adminAudit.action, f.action));
  if (f.target) where.push(or(eq(adminAudit.targetId, f.target), eq(adminAudit.targetType, f.target), ilike(adminAudit.targetLabel, like(f.target)))!);
  if (f.from) where.push(sql`${adminAudit.at} >= ${f.from}::date`);
  if (f.to) where.push(sql`${adminAudit.at} < (${f.to}::date + 1)`);
  const w = where.length ? and(...where) : undefined;
  const [{ n }] = await s.tx.select({ n: count() }).from(adminAudit).where(w);
  const items = await s.tx.select().from(adminAudit).where(w).orderBy(desc(adminAudit.at), desc(adminAudit.id)).limit(size).offset((page - 1) * size);
  const staffOptions = await s.tx.selectDistinct({ id: adminAudit.staffUserId, label: adminAudit.staffLabel }).from(adminAudit).orderBy(asc(adminAudit.staffLabel));
  const actions = (await s.tx.selectDistinct({ a: adminAudit.action }).from(adminAudit).orderBy(asc(adminAudit.action))).map((r) => r.a);
  return { items, total: Number(n), staffOptions, actions };
}

/* ---------- users ---------- */

/* Subqueries name their tables in plain SQL: Drizzle leaves columns unqualified in a one-table select, and an
   unqualified "id" inside a subquery would mean the subquery's own table. */
const lastSeen = sql<string | null>`greatest((select max(se.updated_at) from sessions se where se.user_id = users.id), (select max(mm.last_active_at) from members mm where mm.user_id = users.id))`;
const workspaceCount = sql<number>`(select count(*)::int from members mm where mm.user_id = users.id and mm.status = 'active')`;

export async function userPage(s: SystemTx, q: string | undefined, page: number, size: number) {
  const w = q ? or(ilike(users.email, like(q)), ilike(users.name, like(q))) : undefined;
  const [{ n }] = await s.tx.select({ n: count() }).from(users).where(w);
  const items = await s.tx
    .select({ id: users.id, name: users.name, email: users.email, emailVerified: users.emailVerified, createdAt: users.createdAt, suspendedAt: users.suspendedAt, lastSeenAt: lastSeen, workspaces: workspaceCount, staffRole: adminRoles.name, staffDisabledAt: staff.disabledAt })
    .from(users)
    .leftJoin(staff, eq(staff.userId, users.id))
    .leftJoin(adminRoles, eq(adminRoles.id, staff.roleId))
    .where(w)
    .orderBy(desc(users.createdAt), asc(users.id))
    .limit(size)
    .offset((page - 1) * size);
  return { items, total: Number(n) };
}

export async function userById(s: SystemTx, id: string) {
  const [u] = await s.tx
    .select({ id: users.id, name: users.name, email: users.email, emailVerified: users.emailVerified, createdAt: users.createdAt, suspendedAt: users.suspendedAt, twoFactorEnabled: users.twoFactorEnabled, lastSeenAt: lastSeen, workspaces: workspaceCount })
    .from(users)
    .where(eq(users.id, id));
  return u ?? null;
}

export async function userByEmail(s: SystemTx, email: string): Promise<{ id: string; name: string; email: string } | null> {
  const [u] = await s.tx.select({ id: users.id, name: users.name, email: users.email }).from(users).where(sql`lower(${users.email}) = lower(${email})`);
  return u ?? null;
}

/** Ways to log in: the provider ids only (never the password hash or the provider's tokens). */
export async function loginMethods(s: SystemTx, userId: string): Promise<string[]> {
  const rows = await s.tx.select({ p: authAccounts.providerId }).from(authAccounts).where(eq(authAccounts.userId, userId)).orderBy(asc(authAccounts.createdAt));
  return rows.map((r) => r.p);
}

export function memberships(s: SystemTx, userId: string) {
  return s.tx
    .select({ workspaceId: workspaces.id, name: workspaces.name, role: members.role, status: members.status })
    .from(members)
    .innerJoin(workspaces, eq(workspaces.id, members.workspaceId))
    .where(and(eq(members.userId, userId), ne(members.status, "removed")))
    .orderBy(asc(workspaces.name));
}

export async function setUserSuspended(s: SystemTx, userId: string, at: Date | null, now: Date): Promise<void> {
  await s.tx.update(users).set({ suspendedAt: at, updatedAt: now }).where(eq(users.id, userId));
}

/** Ends every session of a person at once (their staff session checks go with them, by cascade). */
export async function deleteSessions(s: SystemTx, userId: string): Promise<number> {
  const out = await s.tx.delete(sessions).where(eq(sessions.userId, userId)).returning({ id: sessions.id });
  return out.length;
}

export async function isSuspended(s: SystemTx, userId: string): Promise<boolean> {
  const [r] = await s.tx.select({ at: users.suspendedAt }).from(users).where(eq(users.id, userId));
  return !!r?.at;
}

/** The workspaces a person owns alone (the deletion flow starts for them when the person is deleted). */
export function ownedWorkspaces(s: SystemTx, userId: string) {
  return s.tx
    .select({ id: workspaces.id, name: workspaces.name, status: workspaces.status })
    .from(members)
    .innerJoin(workspaces, eq(workspaces.id, members.workspaceId))
    .where(and(eq(members.userId, userId), eq(members.role, "owner"), eq(members.status, "active")));
}

/** Detaches a person from every workspace before their user row goes (member rows stay as "removed", without the link). */
export async function detachMemberships(s: SystemTx, userId: string, now: Date): Promise<void> {
  await s.tx.update(members).set({ status: "removed", userId: null, updatedAt: now }).where(eq(members.userId, userId));
  await s.tx.update(workspaces).set({ createdBy: null }).where(eq(workspaces.createdBy, userId));
}

export async function deleteUser(s: SystemTx, userId: string): Promise<boolean> {
  const out = await s.tx.delete(users).where(eq(users.id, userId)).returning({ id: users.id });
  return out.length > 0;
}

/** A person's own data for a privacy export: profile, ways to log in, sessions (device and dates, never tokens),
 *  workspaces and roles. */
export async function userExport(s: SystemTx, userId: string) {
  const user = await userById(s, userId);
  if (!user) return null;
  const logins = await s.tx.select({ provider: authAccounts.providerId, createdAt: authAccounts.createdAt }).from(authAccounts).where(eq(authAccounts.userId, userId));
  const sess = await s.tx.select({ createdAt: sessions.createdAt, updatedAt: sessions.updatedAt, expiresAt: sessions.expiresAt, ipAddress: sessions.ipAddress, userAgent: sessions.userAgent }).from(sessions).where(eq(sessions.userId, userId));
  const ms = await s.tx
    .select({ workspace: workspaces.name, role: members.role, status: members.status, joinedAt: members.createdAt, lastActiveAt: members.lastActiveAt })
    .from(members)
    .innerJoin(workspaces, eq(workspaces.id, members.workspaceId))
    .where(eq(members.userId, userId));
  return { user, logins, sessions: sess, memberships: ms };
}

/* ---------- workspaces ---------- */

/** The workspace's owner, inside any query that has the `workspaces` table. */
export const ownerJson = sql<{ name: string; email: string } | null>`(select json_build_object('name', coalesce(nullif(u.name, ''), m.name), 'email', m.email) from members m left join users u on u.id = m.user_id where m.workspace_id = workspaces.id and m.role = 'owner' and m.status = 'active' limit 1)`;

const postsSince = (since: Date) =>
  sql<number>`(select count(*)::int from usage_events e where e.workspace_id = workspaces.id and e.key = ${POST_KEY} and e.at >= coalesce(subscriptions.current_period_start, subscriptions.trial_started_at, ${since.toISOString()}::timestamptz))`;

const workspaceCols = (monthStart: Date) => ({
  id: workspaces.id,
  name: workspaces.name,
  status: workspaces.status,
  suspendedAt: workspaces.suspendedAt,
  createdAt: workspaces.createdAt,
  country: workspaces.regionCountry,
  timezone: workspaces.timezone,
  planId: workspaces.planId,
  planName: plans.name,
  subscription: subscriptions.status,
  periodStart: subscriptions.currentPeriodStart,
  owner: ownerJson,
  postsThisPeriod: postsSince(monthStart),
});

/** `monthStart`: where "this period" starts for a workspace without a billing period (the app clock's month). */
export async function workspacePage(s: SystemTx, q: string | undefined, page: number, size: number, monthStart: Date) {
  const w = q
    ? or(
        ilike(workspaces.name, like(q)),
        sql`exists (select 1 from members m where m.workspace_id = workspaces.id and m.role = 'owner' and m.status = 'active' and m.email ilike ${like(q)})`,
        sql`workspaces.id::text = ${q}`,
      )
    : undefined;
  const [{ n }] = await s.tx.select({ n: count() }).from(workspaces).where(w);
  const items = await s.tx
    .select(workspaceCols(monthStart))
    .from(workspaces)
    .innerJoin(plans, eq(plans.id, workspaces.planId))
    .leftJoin(subscriptions, eq(subscriptions.workspaceId, workspaces.id))
    .where(w)
    .orderBy(desc(workspaces.createdAt), asc(workspaces.id))
    .limit(size)
    .offset((page - 1) * size);
  return { items, total: Number(n) };
}

export async function workspaceById(s: SystemTx, id: string, monthStart: Date) {
  const [r] = await s.tx
    .select(workspaceCols(monthStart))
    .from(workspaces)
    .innerJoin(plans, eq(plans.id, workspaces.planId))
    .leftJoin(subscriptions, eq(subscriptions.workspaceId, workspaces.id))
    .where(eq(workspaces.id, id));
  return r ?? null;
}

/** Connected accounts: platform, page name and status only (never tokens). */
export function workspaceAccounts(s: SystemTx, workspaceId: string) {
  return s.tx
    .select({ platform: socialAccounts.platform, name: socialAccounts.name, status: socialAccounts.status })
    .from(socialAccounts)
    .where(and(eq(socialAccounts.workspaceId, workspaceId), isNull(socialAccounts.disconnectedAt)))
    .orderBy(asc(socialAccounts.platform));
}

export function workspaceMembers(s: SystemTx, workspaceId: string) {
  return s.tx
    .select({ name: sql<string>`coalesce(nullif(${users.name}, ''), ${members.name})`, email: members.email, role: members.role, status: members.status })
    .from(members)
    .leftJoin(users, eq(users.id, members.userId))
    .where(and(eq(members.workspaceId, workspaceId), ne(members.status, "removed")))
    .orderBy(asc(members.createdAt));
}

/** The last publish failures (the job's plain note, never a platform payload). */
export function recentFailures(s: SystemTx, workspaceId: string, limit = 10) {
  return s.tx
    .select({ id: publishJobs.id, postId: publishJobs.postId, platform: publishJobs.platform, note: publishJobs.note, at: sql<Date>`coalesce(${publishJobs.finishedAt}, ${publishJobs.updatedAt})` })
    .from(publishJobs)
    .where(and(eq(publishJobs.workspaceId, workspaceId), eq(publishJobs.state, "failed")))
    .orderBy(desc(sql`coalesce(${publishJobs.finishedAt}, ${publishJobs.updatedAt})`))
    .limit(limit);
}

export async function aiCostSince(s: SystemTx, since: Date, workspaceId?: string): Promise<number> {
  const [r] = await s.tx
    .select({ m: sql<string | null>`sum(${aiUsage.costMicros})` })
    .from(aiUsage)
    .where(and(eq(aiUsage.status, "recorded"), gte(aiUsage.at, since), workspaceId ? eq(aiUsage.workspaceId, workspaceId) : undefined));
  return Number(r?.m ?? 0);
}

export async function setWorkspaceSuspended(s: SystemTx, workspaceId: string, at: Date | null, now: Date): Promise<void> {
  await s.tx.update(workspaces).set({ suspendedAt: at, updatedAt: now }).where(eq(workspaces.id, workspaceId));
}

/** Its name and its owner's (a workspace that never finished setup has an empty name, but it does exist). */
export async function workspaceName(s: SystemTx, id: string): Promise<{ name: string; owner: { name: string; email: string } | null } | null> {
  const [r] = await s.tx.select({ name: workspaces.name, owner: ownerJson }).from(workspaces).where(eq(workspaces.id, id));
  return r ?? null;
}

/* ---------- overview ---------- */

export async function overviewCounts(s: SystemTx, now: Date) {
  const d7 = new Date(now.getTime() - 7 * 864e5);
  const d30 = new Date(now.getTime() - 30 * 864e5);
  const [u] = await s.tx
    .select({ d7: sql<number>`count(*) filter (where ${users.createdAt} >= ${d7.toISOString()}::timestamptz)::int`, d30: sql<number>`count(*) filter (where ${users.createdAt} >= ${d30.toISOString()}::timestamptz)::int` })
    .from(users);
  const daily = await s.tx
    .select({ day: sql<string>`to_char(${users.createdAt} at time zone 'UTC', 'YYYY-MM-DD')`, n: sql<number>`count(*)::int` })
    .from(users)
    .where(gte(users.createdAt, d30))
    .groupBy(sql`1`);
  const [sub] = await s.tx
    .select({
      trials: sql<number>`count(*) filter (where ${subscriptions.status} = 'trialing')::int`,
      canceled30: sql<number>`count(*) filter (where ${subscriptions.status} = 'canceled' and ${subscriptions.updatedAt} >= ${d30.toISOString()}::timestamptz)::int`,
      scheduled: sql<number>`count(*) filter (where ${subscriptions.cancelAt} is not null and ${subscriptions.status} <> 'canceled')::int`,
    })
    .from(subscriptions);
  const paying = await s.tx
    .select({ planId: subscriptions.planId, plan: plans.name, n: sql<number>`count(*)::int`, position: plans.position })
    .from(subscriptions)
    .innerJoin(plans, eq(plans.id, subscriptions.planId))
    .where(inArray(subscriptions.status, ["active", "past_due"]))
    .groupBy(subscriptions.planId, plans.name, plans.position)
    .orderBy(asc(plans.position));
  const priced = await s.tx
    .select({ currency: subscriptions.currency, cycle: subscriptions.cycle, price: subscriptions.price, prices: plans.prices })
    .from(subscriptions)
    .innerJoin(plans, eq(plans.id, subscriptions.planId))
    .where(inArray(subscriptions.status, ["active", "past_due"]));
  const [jobs] = await s.tx
    .select({ n: sql<number>`count(*)::int` })
    .from(publishJobs)
    .where(and(eq(publishJobs.state, "failed"), sql`coalesce(${publishJobs.finishedAt}, ${publishJobs.updatedAt}) >= ${d7.toISOString()}::timestamptz`));
  const [ws] = await s.tx.select({ total: sql<number>`count(*)::int`, suspended: sql<number>`count(*) filter (where ${workspaces.suspendedAt} is not null)::int` }).from(workspaces);
  return { users: u, daily, sub, paying, priced, failed7: Number(jobs?.n ?? 0), workspaces: ws, aiCost30: await aiCostSince(s, d30) };
}

/* ---------- small lookups the gate and services need ---------- */

export async function sessionIdByToken(s: SystemTx, token: string): Promise<string | null> {
  const [r] = await s.tx.select({ id: sessions.id }).from(sessions).where(eq(sessions.token, token));
  return r?.id ?? null;
}

export async function hasPassword(s: SystemTx, userId: string): Promise<boolean> {
  const [r] = await s.tx.select({ n: count() }).from(authAccounts).where(and(eq(authAccounts.userId, userId), eq(authAccounts.providerId, "credential"), isNotNull(authAccounts.password)));
  return Number(r?.n ?? 0) > 0;
}

export async function twoFactorEnabled(s: SystemTx, userId: string): Promise<boolean> {
  const [r] = await s.tx.select({ on: users.twoFactorEnabled }).from(users).where(eq(users.id, userId));
  return r?.on === true;
}

/** Sessions older than `before` lose their view-as grant (kept tidy; the gate checks the end anyway). */
export async function endExpiredViewAs(s: SystemTx, before: Date): Promise<void> {
  await s.tx.update(staffSessions).set({ viewAsWorkspaceId: null, viewAsUntil: null }).where(lt(staffSessions.viewAsUntil, before));
}
