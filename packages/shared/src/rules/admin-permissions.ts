/* (AD1) The admin dashboard: the permission catalog and the role rules (specs/backend/security.md §8). Pure: no I/O.
   Staff are separate from workspace members. A staff role is a row (admin_roles) holding permission keys from this
   catalog; the API checks exactly one permission per admin route and the web shows only the pages a role allows.
   Extension point: a new kind of action adds its permission to ADMIN_PERMISSIONS in the chunk that builds it (the role
   editor shows it by itself); Super admin has it at once (its permissions are "all", computed here, never stored). The
   other built-in roles that should have it are listed below and, for databases made before, in that chunk's migration. */
import { workspaceLabel } from "./initials";
import { BRAND } from "../brand";

export type PermissionGroupId = "overview" | "users" | "workspaces" | "billing" | "plans" | "ai" | "system" | "settings" | "staff" | "audit" | "privacy";

export type PermissionDef = { key: string; label: string; group: PermissionGroupId; description: string };

export const ADMIN_PERMISSIONS = [
  { key: "overview.view", group: "overview", label: "See the overview", description: "Sign-ups, trials, paying workspaces, revenue, AI cost and failed posts." },
  { key: "users.view", group: "users", label: "See users", description: "Search people and open their details: email, sign-in methods, workspaces. Never passwords or tokens." },
  { key: "users.suspend", group: "users", label: "Suspend users", description: "Suspend or restore a person: their sessions end at once and they can't log in." },
  { key: "workspaces.view", group: "workspaces", label: "See workspaces", description: "Search workspaces and open their details: plan, usage, connected accounts (names only), members." },
  { key: "workspaces.view_as", group: "workspaces", label: "View as customer", description: "Open a workspace's home, calendar and approvals read-only, as the customer sees them. Every view is logged." },
  { key: "workspaces.suspend", group: "workspaces", label: "Suspend workspaces", description: "Suspend or restore a workspace: nothing publishes and members can't make changes." },
  { key: "billing.view", group: "billing", label: "See billing", description: "Subscriptions, free trials, top-ups and invoices of every workspace. A card is only its brand and last four digits." },
  { key: "billing.manage", group: "billing", label: "Change billing", description: "Extend a free trial, cancel or keep a plan, refund an invoice, give extra posts. Always through the payment provider, with a reason." },
  { key: "plans.manage", group: "plans", label: "Edit plans and pricing", description: "Change plan prices, limits and features, and the free trial. The pricing page follows at once." },
  { key: "ai.view", group: "ai", label: "See AI usage and cost", description: "What the AI costs, by model, agent and workspace." },
  { key: "system.view", group: "system", label: "See system health", description: "Background jobs, publishing failures, connected browser extensions and error counts." },
  { key: "system.manage", group: "system", label: "Retry and remove jobs", description: "Run a failed background job again, or remove it." },
  { key: "settings.manage", group: "settings", label: "Change settings", description: "Feature switches, caption languages, market packs, AI cost alerts and announcements." },
  { key: "staff.view", group: "staff", label: "See staff and roles", description: "See who is staff, their roles and what each role allows." },
  { key: "staff.manage", group: "staff", label: "Manage staff", description: "Add people as staff, change their role, turn their staff access off or on, reset their two-step login." },
  { key: "roles.manage", group: "staff", label: "Manage roles", description: "Create, edit and delete custom roles." },
  { key: "audit.view", group: "audit", label: "See the admin audit log", description: "Every staff action: who, when, what and why." },
  { key: "privacy.export", group: "privacy", label: "Export a person's data", description: "Download a person's own data as a file (a privacy request). Logged." },
  { key: "privacy.delete", group: "privacy", label: "Delete a person's account", description: "Delete a person's account (a privacy request); workspaces only they own start the deletion flow. Logged." },
] as const satisfies readonly PermissionDef[];

export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number]["key"];

export const PERMISSION_GROUPS: readonly { id: PermissionGroupId; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "users", label: "Users" },
  { id: "workspaces", label: "Workspaces" },
  { id: "billing", label: "Billing" },
  { id: "plans", label: "Plans and pricing" },
  { id: "ai", label: "AI usage and cost" },
  { id: "system", label: "System health" },
  { id: "settings", label: "Settings" },
  { id: "staff", label: "Staff and roles" },
  { id: "audit", label: "Audit" },
  { id: "privacy", label: "Privacy requests" },
];

export const ALL_PERMISSIONS = ADMIN_PERMISSIONS.map((p) => p.key) as [AdminPermission, ...AdminPermission[]];
const KNOWN = new Set<string>(ALL_PERMISSIONS);

export const isAdminPermission = (k: string): k is AdminPermission => KNOWN.has(k);
export function permissionDef(k: string): PermissionDef | undefined {
  return (ADMIN_PERMISSIONS as readonly PermissionDef[]).find((p) => p.key === k);
}
export const permissionLabel = (k: string) => permissionDef(k)?.label ?? k;

/* ---------- built-in roles (seeded rows; ids are fixed so the CLI and docs can name them) ---------- */

export const SUPER_ADMIN = "super_admin" as const;
export type BuiltInRoleId = "super_admin" | "support" | "billing" | "read_only";

export const BUILT_IN_ROLES: readonly { id: BuiltInRoleId; name: string; description: string; permissions: readonly AdminPermission[] | "all" }[] = [
  { id: "super_admin", name: "Super admin", description: "Everything, now and later. Keep this to very few people.", permissions: "all" },
  { id: "support", name: "Support", description: "Helps customers: finds people and workspaces, views a workspace as the customer, sees billing and system health, reads the audit log.", permissions: ["overview.view", "users.view", "workspaces.view", "workspaces.view_as", "billing.view", "system.view", "audit.view"] },
  { id: "billing", name: "Billing", description: "Looks after payments: subscriptions, trials, refunds and extra posts.", permissions: ["overview.view", "users.view", "workspaces.view", "billing.view", "billing.manage"] },
  { id: "read_only", name: "Read-only", description: "Sees people, workspaces, billing, AI costs, system health, staff and the audit log. Changes nothing.", permissions: ALL_PERMISSIONS.filter((k) => k.endsWith(".view")) },
];

export const isBuiltInRole = (id: string): id is BuiltInRoleId => BUILT_IN_ROLES.some((r) => r.id === id);

/** What a role allows now. Super admin: every permission (new ones included). Other roles: the stored keys that are in
 *  the catalog (an unknown key in the database grants nothing). */
export function rolePermissions(role: { id: string; permissions: readonly string[] }): AdminPermission[] {
  if (role.id === SUPER_ADMIN) return [...ALL_PERMISSIONS];
  return ALL_PERMISSIONS.filter((k) => role.permissions.includes(k));
}

/** The admin pages and the permission each needs (the web nav shows only the allowed ones). */
export const ADMIN_PAGES: readonly { id: string; href: string; label: string; permission: AdminPermission }[] = [
  { id: "overview", href: "/admin", label: "Overview", permission: "overview.view" },
  { id: "users", href: "/admin/users", label: "Users", permission: "users.view" },
  { id: "workspaces", href: "/admin/workspaces", label: "Workspaces", permission: "workspaces.view" },
  { id: "billing", href: "/admin/billing", label: "Billing", permission: "billing.view" },
  { id: "plans", href: "/admin/plans", label: "Plans and pricing", permission: "plans.manage" },
  { id: "ai", href: "/admin/ai", label: "AI usage and cost", permission: "ai.view" },
  { id: "system", href: "/admin/system", label: "System health", permission: "system.view" },
  { id: "settings", href: "/admin/settings", label: "Settings", permission: "settings.manage" },
  { id: "staff", href: "/admin/staff", label: "Staff and roles", permission: "staff.view" },
  { id: "audit", href: "/admin/audit", label: "Audit log", permission: "audit.view" },
];

/* ---------- the staff gate ---------- */

/** A session's two-step check lasts this long; after it the admin area asks for a code again. */
export const STAFF_2FA_MAX_AGE_MS = 12 * 60 * 60 * 1000;
/** "View as customer" lasts this long, then it ends by itself. */
export const VIEW_AS_MINUTES = 30;
/** The issuer shown in authenticator apps. */
export const TOTP_ISSUER = BRAND.name;

export const ADMIN_TEXT = {
  notFound: "That endpoint does not exist.",
  twoFactorSetup: "Set up two-step login before you use the admin area.",
  twoFactorVerify: "Enter the code from your authenticator app to continue.",
  viewAsReadOnly: "View as customer is read-only. Nothing was changed.",
  viewAsOff: "You're viewing as the customer: nothing can be changed here.",
  viewAsEnded: "View as customer has ended. Start it again from the admin area.",
  viewAsNotShown: "This isn't part of view as customer (home, calendar and approvals only).",
  suspendedUser: `This account is suspended. Contact ${BRAND.support}.`,
  suspendedWorkspace: `This workspace is suspended: nothing is published and changes are off. Contact ${BRAND.support}.`,
  reason: "Say why (at least 3 characters). It goes in the admin audit log.",
} as const;

/** What the admin area and its log call a workspace: one that never finished setup has no name, so its owner's says whose it is. */
export const adminWorkspaceName = (w: { name: string; owner?: { name: string } | null }) => workspaceLabel(w.name, { owner: w.owner?.name, fallback: "Unnamed workspace" });

export const missingPermissionText = (k: string) => `Your staff role doesn't include "${permissionLabel(k)}". Ask a Super admin.`;

/* ---------- role rules ---------- */

export type StaffLike = { userId: string; roleId: string; disabled: boolean };
export type RoleLike = { id: string; name: string; permissions: readonly string[]; builtIn: boolean };

/** "Nobody can grant a permission they don't have": every key must be in the catalog, and every key added (compared with
 *  what the role had) must be one the actor has. Returns the refusal text, or null. */
export function grantProblem(actor: readonly string[], wanted: readonly string[], had: readonly string[] = []): string | null {
  for (const k of wanted) if (!isAdminPermission(k)) return `There is no permission called "${k}".`;
  const missing = wanted.filter((k) => !had.includes(k) && !actor.includes(k));
  if (missing.length) return `You can't give permissions you don't have yourself: ${missing.map(permissionLabel).join(", ")}.`;
  return null;
}

/** Acting on a staff member whose role allows something the actor can't do is refused (no one manages a more powerful person). */
export function outranksProblem(actor: readonly string[], target: readonly string[]): string | null {
  const more = target.filter((k) => !actor.includes(k));
  return more.length ? `This person's role can do things yours can't (${more.map(permissionLabel).join(", ")}). Ask a Super admin.` : null;
}

export const LAST_SUPER_ADMIN_TEXT = "This is the last Super admin with access. Make someone else Super admin first.";

/** Would this change leave no enabled Super admin? (Removing, disabling or downgrading the last one is refused.) */
export function leavesNoSuperAdmin(staff: readonly StaffLike[], change: { userId: string; roleId?: string; disabled?: boolean; removed?: boolean }): boolean {
  const live = (list: readonly StaffLike[]) => list.filter((s) => s.roleId === SUPER_ADMIN && !s.disabled).length;
  if (live(staff) === 0) return false;
  const after = staff
    .filter((s) => !(change.removed && s.userId === change.userId))
    .map((s) => (s.userId === change.userId ? { ...s, roleId: change.roleId ?? s.roleId, disabled: change.disabled ?? s.disabled } : s));
  return live(after) === 0;
}

export const ROLE_NAME_MAX = 40;
export const ROLE_DESCRIPTION_MAX = 200;

/** Checks a role edit (create when `role` is null). Returns the refusal text, or null. */
export function roleEditProblem(actor: readonly string[], role: RoleLike | null, patch: { name?: string; description?: string; permissions?: readonly string[] }): string | null {
  if (patch.name !== undefined) {
    const n = patch.name.trim();
    if (n.length < 2 || n.length > ROLE_NAME_MAX) return `A role name has 2 to ${ROLE_NAME_MAX} characters.`;
    if (role?.builtIn && n !== role.name) return "Built-in roles keep their names. Make a custom role instead.";
  }
  if (patch.description !== undefined && patch.description.length > ROLE_DESCRIPTION_MAX) return `Keep the description under ${ROLE_DESCRIPTION_MAX} characters.`;
  if (patch.permissions !== undefined) {
    if (role?.id === SUPER_ADMIN) return "Super admin always has every permission; it can't be changed.";
    return grantProblem(actor, patch.permissions, role ? role.permissions : []);
  }
  return null;
}

export function roleDeleteProblem(role: RoleLike, staffCount: number): string | null {
  if (role.builtIn) return "Built-in roles can't be deleted.";
  if (staffCount > 0) return `Move its ${staffCount} staff member${staffCount === 1 ? "" : "s"} to another role first.`;
  return null;
}
