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
    expect(checkAdminRoutes([{ ...bare, permission: "billing.refund" } as never])[0]).toMatch(/not a grantable permission/);
    expect(checkAdminRoutes([{ ...bare, permission: "self" } as never])[0]).toMatch(/only for the staff member's own/);
  });
});

describe("(AD2) the business pages' routes", () => {
  it("changes need the managing permission and a reason; reading needs the viewing one", async () => {
    const { adminRoutes } = await import("./index");
    const by = (id: string) => adminRoutes.find((r) => r.id === id)!;
    const reads = { "admin.subscriptions": "billing.view", "admin.subscription": "billing.view", "admin.plans": "plans.manage", "admin.ai": "ai.view", "admin.system": "system.view", "admin.jobs": "system.view", "admin.settings": "settings.manage" };
    for (const [id, permission] of Object.entries(reads)) expect(by(id), id).toMatchObject({ method: "GET", permission });
    const writes = {
      "admin.extendTrial": "billing.manage", "admin.cancelPlan": "billing.manage", "admin.resumePlan": "billing.manage", "admin.refundInvoice": "billing.manage", "admin.grantPosts": "billing.manage",
      "admin.updatePlan": "plans.manage", "admin.resetPlan": "plans.manage", "admin.updateTrial": "plans.manage", "admin.resetTrial": "plans.manage",
      "admin.retryJob": "system.manage", "admin.removeJob": "system.manage",
      "admin.updateSettings": "settings.manage", "admin.createAnnouncement": "settings.manage", "admin.updateAnnouncement": "settings.manage", "admin.deleteAnnouncement": "settings.manage",
    };
    for (const [id, permission] of Object.entries(writes)) {
      const r = by(id);
      expect(r.permission, id).toBe(permission);
      expect(r.method, id).not.toBe("GET");
      const shape = (r.in as unknown as { shape: Record<string, z.ZodType> }).shape;
      expect(shape.reason.safeParse("ok").success, `${id}: a short reason`).toBe(false);
      expect(shape.reason.safeParse("asked by the customer").success, id).toBe(true);
    }
  });

  it("the inputs refuse what the rules can't mean", async () => {
    const { AdminAiQuerySchema, AdminSubscriptionsQuerySchema, AnnouncementInputSchema, ExtendTrialInputSchema, GrantPostsInputSchema, PlanEditInputSchema, RefundInputSchema, SettingsPatchSchema } = await import("./index");
    const reason = "asked by the customer";
    expect(ExtendTrialInputSchema.safeParse({ days: 7, reason }).success).toBe(true);
    for (const days of [0, 61, 1.5]) expect(ExtendTrialInputSchema.safeParse({ days, reason }).success, `${days}`).toBe(false);
    expect(GrantPostsInputSchema.safeParse({ posts: 501, reason }).success).toBe(false);
    expect(RefundInputSchema.safeParse({ invoice: "txn_1", reason }).success).toBe(true);
    expect(RefundInputSchema.safeParse({ invoice: "txn_1", amount: -5, reason }).success).toBe(false);
    expect(AdminSubscriptionsQuerySchema.parse({})).toEqual({ status: "all", page: 1 });
    expect(AdminSubscriptionsQuerySchema.safeParse({ status: "vip" }).success).toBe(false);
    expect(AdminAiQuerySchema.safeParse({ from: "last week" }).success).toBe(false);
    expect(PlanEditInputSchema.safeParse({ month: 19, year: 190, posts: 30, workspaces: 1, seats: 2, gates: ["made_up"], features: ["x"], reason }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ switches: { browser_posting: false }, reason }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ switches: { delete_everything: true }, reason }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ switches: { browser_posting: false } }).success, "no reason").toBe(false);
    expect(AnnouncementInputSchema.parse({ text: " Hello there ", level: "info", audience: "all", startsAt: "2026-04-06T15:00:00Z", reason })).toMatchObject({ text: "Hello there", audienceId: null, endsAt: null });
    expect(AnnouncementInputSchema.safeParse({ text: "Hello", level: "loud", audience: "all", startsAt: "2026-04-06T15:00:00Z", reason }).success).toBe(false);
    expect(AnnouncementInputSchema.safeParse({ text: "Hello", level: "info", audience: "all", startsAt: "tomorrow", reason }).success).toBe(false);
  });

  it("customers' browsers get the public settings and the banners, never the hidden AI cap", async () => {
    const { AnnouncementSchema, PublicSettingsSchema, routeById } = await import("./index");
    const { DEFAULT_PUBLIC_SETTINGS } = await import("../rules/system-settings");
    expect(PublicSettingsSchema.parse(DEFAULT_PUBLIC_SETTINGS)).toEqual(DEFAULT_PUBLIC_SETTINGS);
    expect(JSON.stringify(DEFAULT_PUBLIC_SETTINGS)).not.toMatch(/aiCap|usd/i);
    expect(routeById("system.settings")).toMatchObject({ access: "public", path: "/v1/public/settings" });
    expect(routeById("system.announcements")).toMatchObject({ access: "member" });
    expect(Object.keys(AnnouncementSchema.shape)).toEqual(["id", "text", "level"]);
  });
});
