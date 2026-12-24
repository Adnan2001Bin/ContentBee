/* (AD1) The admin permission catalog, the built-in roles and the role rules. */
import { describe, expect, it } from "vitest";
import {
  ADMIN_PAGES, ADMIN_PERMISSIONS, ALL_PERMISSIONS, BUILT_IN_ROLES, COMING_PERMISSIONS, LAST_SUPER_ADMIN_TEXT, PERMISSION_GROUPS, SUPER_ADMIN,
  grantProblem, isAdminPermission, isComingPermission, leavesNoSuperAdmin, outranksProblem, permissionLabel, roleDeleteProblem, roleEditProblem, rolePermissions,
  type StaffLike,
} from "../admin-permissions";

describe("permission catalog", () => {
  it("has the AD1 keys, each with a label, a group and a description", () => {
    expect(ALL_PERMISSIONS).toEqual([
      "overview.view", "users.view", "users.suspend", "workspaces.view", "workspaces.view_as", "workspaces.suspend",
      "staff.view", "staff.manage", "roles.manage", "audit.view", "privacy.export", "privacy.delete",
    ]);
    const groups = new Set(PERMISSION_GROUPS.map((g) => g.id));
    for (const p of [...ADMIN_PERMISSIONS, ...COMING_PERMISSIONS]) {
      expect(p.label.length, p.key).toBeGreaterThan(3);
      expect(p.description.length, p.key).toBeGreaterThan(10);
      expect(groups.has(p.group), p.key).toBe(true);
      expect(p.key).toMatch(/^[a-z_]+\.[a-z_]+$/);
    }
    expect(new Set(ALL_PERMISSIONS).size).toBe(ALL_PERMISSIONS.length);
  });

  it("lists the AD2 keys as coming, never grantable", () => {
    expect(COMING_PERMISSIONS.map((p) => p.key)).toEqual(["billing.view", "billing.refund", "plans.edit", "ai_costs.view", "jobs.retry", "settings.edit"]);
    for (const p of COMING_PERMISSIONS) {
      expect(p.coming).toBe("AD2");
      expect(isComingPermission(p.key)).toBe(true);
      expect(isAdminPermission(p.key)).toBe(false);
    }
    expect(grantProblem([...ALL_PERMISSIONS], ["billing.view"])).toMatch(/comes later/);
    expect(grantProblem([...ALL_PERMISSIONS], ["made.up"])).toMatch(/no permission called/);
    expect(permissionLabel("users.suspend")).toBe("Suspend users");
  });

  it("every admin page needs a grantable permission", () => {
    for (const p of ADMIN_PAGES) expect(isAdminPermission(p.permission), p.id).toBe(true);
  });
});

describe("built-in roles", () => {
  const role = (id: string) => BUILT_IN_ROLES.find((r) => r.id === id)!;
  const perms = (id: string) => rolePermissions({ id, permissions: role(id).permissions === "all" ? [] : (role(id).permissions as string[]) });

  it("Super admin has everything (computed, so new permissions are included)", () => {
    expect(role(SUPER_ADMIN).permissions).toBe("all");
    expect(rolePermissions({ id: SUPER_ADMIN, permissions: [] })).toEqual(ALL_PERMISSIONS);
  });

  it("Support, Billing and Read-only have the documented keys", () => {
    expect(perms("support")).toEqual(["overview.view", "users.view", "workspaces.view", "workspaces.view_as", "audit.view"]);
    expect(perms("billing")).toEqual(["overview.view", "users.view", "workspaces.view"]);
    expect(perms("read_only")).toEqual(ALL_PERMISSIONS.filter((k) => k.endsWith(".view")));
    expect(perms("read_only")).not.toContain("workspaces.view_as");
  });

  it("a stored key that isn't grantable grants nothing", () => {
    expect(rolePermissions({ id: "custom", permissions: ["users.view", "billing.view", "nonsense"] })).toEqual(["users.view"]);
  });
});

describe("nobody can grant a permission they don't have", () => {
  const support = ["overview.view", "users.view", "workspaces.view", "workspaces.view_as", "audit.view"];
  it("refuses keys the actor lacks, allows keys they have", () => {
    expect(grantProblem(support, ["users.view", "audit.view"])).toBeNull();
    expect(grantProblem(support, ["users.view", "users.suspend"])).toMatch(/don't have yourself: Suspend users/);
  });
  it("keeping keys a role already had is not granting", () => {
    expect(grantProblem(support, ["users.view", "users.suspend"], ["users.suspend"])).toBeNull();
  });
  it("a more powerful staff member can't be managed", () => {
    expect(outranksProblem(support, ["users.view"])).toBeNull();
    expect(outranksProblem(support, [...ALL_PERMISSIONS])).toMatch(/can do things yours can't/);
  });
});

describe("the last enabled Super admin", () => {
  const staff: StaffLike[] = [
    { userId: "a", roleId: SUPER_ADMIN, disabled: false },
    { userId: "b", roleId: SUPER_ADMIN, disabled: true },
    { userId: "c", roleId: "support", disabled: false },
  ];
  it("can't be disabled, downgraded or removed", () => {
    expect(leavesNoSuperAdmin(staff, { userId: "a", disabled: true })).toBe(true);
    expect(leavesNoSuperAdmin(staff, { userId: "a", roleId: "support" })).toBe(true);
    expect(leavesNoSuperAdmin(staff, { userId: "a", removed: true })).toBe(true);
    expect(LAST_SUPER_ADMIN_TEXT).toMatch(/last Super admin/);
  });
  it("others can change while one stays", () => {
    expect(leavesNoSuperAdmin(staff, { userId: "c", disabled: true })).toBe(false);
    expect(leavesNoSuperAdmin(staff, { userId: "b", roleId: "support" })).toBe(false);
    const two = [...staff, { userId: "d", roleId: SUPER_ADMIN, disabled: false }];
    expect(leavesNoSuperAdmin(two, { userId: "a", disabled: true })).toBe(false);
    // Enabling the disabled one is never refused
    expect(leavesNoSuperAdmin(staff, { userId: "b", disabled: false })).toBe(false);
  });
});

describe("role edits", () => {
  const all = [...ALL_PERMISSIONS];
  const superRole = { id: SUPER_ADMIN, name: "Super admin", permissions: [], builtIn: true };
  const supportRole = { id: "support", name: "Support", permissions: ["users.view"], builtIn: true };
  const custom = { id: "x", name: "Moderators", permissions: ["users.view"], builtIn: false };
  it("Super admin's permissions are fixed", () => {
    expect(roleEditProblem(all, superRole, { permissions: ["users.view"] })).toMatch(/always has every permission/);
    expect(roleEditProblem(all, superRole, { description: "The owners" })).toBeNull();
  });
  it("built-in roles keep their names; custom roles can be renamed", () => {
    expect(roleEditProblem(all, supportRole, { name: "Helpers" })).toMatch(/keep their names/);
    expect(roleEditProblem(all, custom, { name: "Helpers" })).toBeNull();
    expect(roleEditProblem(all, null, { name: "x" })).toMatch(/2 to 40/);
  });
  it("new or edited permissions follow the grant rule", () => {
    expect(roleEditProblem(["users.view"], null, { name: "Viewers", permissions: ["users.view", "audit.view"] })).toMatch(/don't have yourself/);
    expect(roleEditProblem(["users.view"], custom, { permissions: [] })).toBeNull();
  });
  it("built-in roles and roles in use can't be deleted", () => {
    expect(roleDeleteProblem(supportRole, 0)).toMatch(/can't be deleted/);
    expect(roleDeleteProblem(custom, 2)).toMatch(/Move its 2 staff members/);
    expect(roleDeleteProblem(custom, 0)).toBeNull();
  });
});
