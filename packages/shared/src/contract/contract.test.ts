import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ROLES, can } from "../rules/roles";
import { API_ERROR_CODES, ApiErrorBodySchema, HTTP_STATUS, codeForStatus } from "./errors";
import { checkRoutes, defineRoute, rolesFor, routes } from "./index";

describe("route contract", () => {
  it("is valid", () => {
    expect(checkRoutes(routes)).toEqual([]);
  });

  it("defineRoute keeps the id and area in step", () => {
    const ok = defineRoute({ id: "posts.approve", area: "posts", method: "POST", path: "/v1/posts/:id/approve", access: "approve", out: z.object({ ok: z.boolean() }), errors: ["conflict"] });
    expect(ok.area).toBe("posts");
    expect(() => defineRoute({ id: "posts.approve", area: "members", method: "POST", path: "/v1/x", access: "member", out: z.null(), errors: ["not_found"] })).toThrow(/area/);
  });

  it("checkRoutes finds duplicates and missing error lists", () => {
    const a = defineRoute({ id: "a.one", area: "a", method: "GET", path: "/v1/a", access: "member", out: z.null(), errors: [] });
    const b = defineRoute({ id: "a.one", area: "a", method: "GET", path: "/v1/a", access: "member", out: z.null(), errors: ["not_found"] });
    const problems = checkRoutes([a, b]);
    expect(problems.some((p) => p.includes("duplicate id"))).toBe(true);
    expect(problems.some((p) => p.includes("duplicate route"))).toBe(true);
    expect(problems.some((p) => p.includes("error codes"))).toBe(true);
  });

  it("maps access rules to roles with the shared role table", () => {
    const all = ROLES.map((r) => r.id);
    expect(rolesFor("approve", can, all)).toEqual(["owner", "approver"]);
    expect(rolesFor("edit", can, all)).toEqual(["owner", "editor"]);
    expect(rolesFor("manage", can, all)).toEqual(["owner"]);
    expect(rolesFor("member", can, all)).toEqual(all);
  });
});

describe("API errors", () => {
  it("keeps the mock's original codes and adds the real API's", () => {
    for (const c of ["network", "not_found", "invalid", "permission_denied", "conflict"]) expect(API_ERROR_CODES).toContain(c);
    for (const c of ["unauthenticated", "rate_limited", "plan_limit"]) expect(API_ERROR_CODES).toContain(c);
  });

  it("has an HTTP status for every code and maps statuses back", () => {
    for (const c of API_ERROR_CODES) expect(codeForStatus(HTTP_STATUS[c])).toBe(c);
    expect(codeForStatus(400)).toBe("invalid");
    expect(codeForStatus(500)).toBe("network");
  });

  it("parses the error body", () => {
    expect(ApiErrorBodySchema.parse({ error: { code: "not_found", message: "Gone" } }).error.code).toBe("not_found");
    expect(() => ApiErrorBodySchema.parse({ error: { code: "boom", message: "x" } })).toThrow();
  });
});

describe("(AD1) admin route table", () => {
  it("is valid on its own and together with the customer table (no shared ids or paths)", async () => {
    const { adminRoutes, checkAdminRoutes } = await import("./index");
    expect(checkAdminRoutes(adminRoutes)).toEqual([]);
    expect(checkRoutes([...routes, ...adminRoutes])).toEqual([]);
    expect(routes.some((r) => r.path.startsWith("/v1/admin"))).toBe(false);
  });

  it("every admin route has exactly one permission; a route without one fails the check", async () => {
    const { adminRoutes, checkAdminRoutes, ADMIN_SELF_ROUTES } = await import("./index");
    for (const r of adminRoutes) expect(typeof r.permission, r.id).toBe("string");
    expect(adminRoutes.filter((r) => r.permission === "self").map((r) => r.id)).toEqual([...ADMIN_SELF_ROUTES]);
    const bare = { ...defineRoute({ id: "admin.oops", area: "admin", method: "GET", path: "/v1/admin/oops", access: "member", scope: "account", out: z.null(), errors: ["not_found"] }) };
    expect(checkAdminRoutes([bare as never])).toEqual(["admin.oops: no permission"]);
    expect(checkAdminRoutes([{ ...bare, permission: "billing.view" } as never])[0]).toMatch(/not a grantable permission/);
    expect(checkAdminRoutes([{ ...bare, permission: "self" } as never])[0]).toMatch(/only for the staff member's own/);
  });
});
