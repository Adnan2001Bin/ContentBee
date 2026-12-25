/* (AD1) Registers the admin route table (shared/contract/admin.ts) behind the staff gate (gate.ts). Like the workspace
   contract: a route without a handler fails start-up and so does a handler for a route that isn't in the table. The
   gate runs before the body is read, so a non-staff caller gets the plain 404 before any validation answer. CSRF and
   Origin checks (plugins/csrf.ts) and the global rate limit apply as everywhere; some routes add a stricter limit,
   counted per staff member. */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ZodTypeProvider } from "@fastify/type-provider-zod";
import { z } from "zod";
import {
  adminRoutes, type AdminAiQuerySchema, type AdminJobsQuerySchema, type AdminRouteDef, type AdminSubscriptionsQuerySchema, type AnnouncementInputSchema, type ExtendTrialInputSchema, type GrantPostsInputSchema,
  type JobActionInputSchema, type PlanEditInputSchema, type RefundInputSchema, type SettingsPatchSchema, type TrialEditInputSchema,
} from "@contentbee/shared/contract";
import { HttpError } from "../errors";
import * as Ai from "./ai";
import * as Billing from "./billing";
import { staffGate, type AdminDeps, type StaffCtx } from "./gate";
import * as Plans from "./plans";
import * as A from "./services";
import * as Settings from "./settings";
import * as System from "./system";

type Args = { body: unknown; query: unknown; params: Record<string, string> };
type AdminHandler = (c: StaffCtx, a: Args) => Promise<unknown>;
/** The body or query, already checked by the route's schema. */
type In<S extends z.ZodType> = z.infer<S>;

/** User ids (Better Auth: uuidv7 here, but any id it makes) and role ids; anything else can't exist. */
const ID = /^[A-Za-z0-9_-]{2,64}$/;

const reason = (b: unknown) => (b as { reason: string }).reason;

export function adminHandlers(d: AdminDeps): Record<string, AdminHandler> {
  return {
    "admin.me": (c) => A.me(d, c),
    "admin.twoFactorSetup": (c, a) => A.twoFactorSetup(d, c, a.body as { password?: string }),
    "admin.twoFactorConfirm": (c, a) => A.twoFactorConfirm(d, c, a.body as { code: string }),
    "admin.twoFactorVerify": (c, a) => A.twoFactorVerify(d, c, a.body as { code: string }),
    "admin.overview": () => A.overview(d),
    "admin.users": (_c, a) => A.users(d, a.query as { q?: string; page: number }),
    "admin.user": (_c, a) => A.user(d, a.params.id),
    "admin.suspendUser": (c, a) => A.suspendUser(d, c, a.params.id, reason(a.body)),
    "admin.restoreUser": (c, a) => A.restoreUser(d, c, a.params.id, reason(a.body)),
    "admin.exportUser": (c, a) => A.exportUser(d, c, a.params.id, reason(a.body)),
    "admin.deleteUser": (c, a) => A.deleteUser(d, c, a.params.id, a.body as { reason: string; confirmEmail: string }),
    "admin.workspaces": (_c, a) => A.workspaces(d, a.query as { q?: string; page: number }),
    "admin.workspace": (_c, a) => A.workspace(d, a.params.id),
    "admin.suspendWorkspace": (c, a) => A.suspendWorkspace(d, c, a.params.id, reason(a.body)),
    "admin.restoreWorkspace": (c, a) => A.restoreWorkspace(d, c, a.params.id, reason(a.body)),
    "admin.startViewAs": (c, a) => A.startViewAs(d, c, a.params.id, reason(a.body)),
    "admin.endViewAs": (c) => A.endViewAs(d, c),
    // (AD2)
    "admin.subscriptions": (_c, a) => Billing.subscriptions(d, a.query as In<typeof AdminSubscriptionsQuerySchema>),
    "admin.subscription": (_c, a) => Billing.subscription(d, a.params.id),
    "admin.extendTrial": (c, a) => Billing.extendTrial(d, c, a.params.id, a.body as In<typeof ExtendTrialInputSchema>),
    "admin.cancelPlan": (c, a) => Billing.cancelPlan(d, c, a.params.id, reason(a.body)),
    "admin.resumePlan": (c, a) => Billing.resumePlan(d, c, a.params.id, reason(a.body)),
    "admin.refundInvoice": (c, a) => Billing.refundInvoice(d, c, a.params.id, a.body as In<typeof RefundInputSchema>),
    "admin.grantPosts": (c, a) => Billing.grantPosts(d, c, a.params.id, a.body as In<typeof GrantPostsInputSchema>),
    "admin.plans": () => Plans.plans(d),
    "admin.updatePlan": (c, a) => Plans.updatePlan(d, c, a.params.id, a.body as In<typeof PlanEditInputSchema>),
    "admin.resetPlan": (c, a) => Plans.resetPlan(d, c, a.params.id, reason(a.body)),
    "admin.updateTrial": (c, a) => Plans.updateTrial(d, c, a.body as In<typeof TrialEditInputSchema>),
    "admin.resetTrial": (c, a) => Plans.resetTrial(d, c, reason(a.body)),
    "admin.ai": (_c, a) => Ai.aiUsage(d, a.query as In<typeof AdminAiQuerySchema>),
    "admin.system": () => System.system(d),
    "admin.jobs": (_c, a) => System.jobs(d, a.query as In<typeof AdminJobsQuerySchema>),
    "admin.retryJob": (c, a) => System.retryJob(d, c, a.body as In<typeof JobActionInputSchema>),
    "admin.removeJob": (c, a) => System.removeJob(d, c, a.body as In<typeof JobActionInputSchema>),
    "admin.settings": () => Settings.settings(d),
    "admin.updateSettings": (c, a) => Settings.updateSettings(d, c, a.body as In<typeof SettingsPatchSchema>),
    "admin.createAnnouncement": (c, a) => Settings.createAnnouncement(d, c, a.body as In<typeof AnnouncementInputSchema>),
    "admin.updateAnnouncement": (c, a) => Settings.updateAnnouncement(d, c, a.params.id, a.body as In<typeof AnnouncementInputSchema>),
    "admin.deleteAnnouncement": (c, a) => Settings.deleteAnnouncement(d, c, a.params.id, reason(a.body)),

    "admin.staff": () => A.staffList(d),
    "admin.addStaff": (c, a) => A.addStaff(d, c, a.body as { email: string; roleId: string; reason: string }),
    "admin.setStaffRole": (c, a) => A.setStaffRole(d, c, a.params.id, a.body as { roleId: string; reason: string }),
    "admin.disableStaff": (c, a) => A.disableStaff(d, c, a.params.id, reason(a.body)),
    "admin.enableStaff": (c, a) => A.enableStaff(d, c, a.params.id, reason(a.body)),
    "admin.resetStaffTwoFactor": (c, a) => A.resetStaffTwoFactor(d, c, a.params.id, reason(a.body)),
    "admin.createRole": (c, a) => A.createRole(d, c, a.body as { name: string; description: string; permissions: string[]; reason: string }),
    "admin.updateRole": (c, a) => A.updateRole(d, c, a.params.id, a.body as { name?: string; description?: string; permissions?: string[]; reason: string }),
    "admin.deleteRole": (c, a) => A.deleteRole(d, c, a.params.id, reason(a.body)),
    "admin.audit": (_c, a) => A.auditLog(d, a.query as { staff?: string; action?: string; target?: string; from?: string; to?: string; page: number }),
  };
}

export async function registerAdmin(app: FastifyInstance, d: AdminDeps, table: readonly AdminRouteDef[] = adminRoutes) {
  const handlers = adminHandlers(d);
  const missing = table.filter((r) => !handlers[r.id]).map((r) => r.id);
  if (missing.length) throw new Error(`Admin routes without a handler: ${missing.join(", ")}`);
  const extra = Object.keys(handlers).filter((id) => !table.some((r) => r.id === id));
  if (extra.length) throw new Error(`Admin handlers for routes that are not in the table: ${extra.join(", ")}`);

  const r = app.withTypeProvider<ZodTypeProvider>();
  for (const route of table) {
    if (typeof route.permission !== "string") throw new Error(`Admin route ${route.id} has no permission`);
    const hasBody = route.method === "POST" || route.method === "PUT" || route.method === "PATCH";
    const schema: Record<string, unknown> = route.file ? {} : { response: { 200: route.out } };
    if (route.in) schema[hasBody ? "body" : "querystring"] = route.in;
    else if (hasBody) schema.body = z.object({}).strict().optional();
    r.route({
      method: route.method,
      url: route.path,
      schema,
      ...(route.limit ? { config: { rateLimit: { max: route.limit.max, timeWindow: route.limit.window, keyGenerator: (req: FastifyRequest) => `${route.id}:${req.staff?.user.id ?? req.ip}` } } } : {}),
      onRequest: async (req: FastifyRequest, reply: FastifyReply) => {
        req.staff = await staffGate(d, route, req, reply);
      },
      handler: async (req, reply) => {
        const params = (req.params ?? {}) as Record<string, string>;
        if (params.id !== undefined && !ID.test(params.id)) throw new HttpError("not_found", "That no longer exists.");
        const c = { ...req.staff!, reply };
        const out = await handlers[route.id](c, { body: req.body, query: req.query, params });
        if (route.file) {
          const f = out as { body: Buffer; mime: string; filename: string };
          const name = f.filename.replace(/[^A-Za-z0-9._-]/g, "_");
          return reply.header("cache-control", "private, no-store").header("x-content-type-options", "nosniff").header("content-disposition", `attachment; filename="${name}"`).type(f.mime).send(f.body);
        }
        // admin answers are never cached anywhere
        reply.header("cache-control", "private, no-store");
        return out;
      },
    });
  }
}

declare module "fastify" {
  interface FastifyRequest {
    staff?: StaffCtx;
  }
}
