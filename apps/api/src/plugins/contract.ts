/* Registers the route contract (packages/shared/contract): every route gets its schemas, its access rule and the
   request path from architecture.md §4: session → workspace membership → role → Zod validation → service.
   A route in the contract without a handler fails start-up, and so does a handler for a route that is not in it. */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ZodTypeProvider } from "@fastify/type-provider-zod";
import { fromNodeHeaders } from "better-auth/node";
import { z } from "zod";
import { billingRepo, membersRepo, withWorkspace, type Db } from "@contentbee/db";
import { CHECKOUT_TEXT, READ_ONLY_TEXT } from "@contentbee/shared/rules/billing";
import type { Clock } from "@contentbee/config";
import { routes as allRoutes, type RouteDef } from "@contentbee/shared/contract";
import { can, forbiddenText } from "@contentbee/shared/rules/roles";
import type { Role } from "@contentbee/shared/types";
import type { Auth } from "../auth/better-auth";
import { HttpError } from "../errors";

export type SessionUser = { id: string; name: string; email: string; emailVerified: boolean };
export type ActiveMember = { id: string; role: Role; label: string };

/** What a handler gets: who is calling and in which workspace. */
export type Ctx = {
  user: SessionUser;
  /** Set for workspace routes (and for account routes that sent a valid X-Workspace). */
  workspaceId?: string;
  member?: ActiveMember;
  req: FastifyRequest;
};
export type WorkspaceCtx = Ctx & { workspaceId: string; member: ActiveMember };

/** `reply` is for redirect routes only (they answer with a 302 to a signed URL). */
export type HandlerArgs = { body: unknown; query: unknown; params: Record<string, string>; reply: FastifyReply };
export type Handler = (ctx: Ctx, args: HandlerArgs) => Promise<unknown>;
export type Handlers = Record<string, Handler>;

/** `billing`: (B11a) billing is set up, so a read-only workspace (or one without a card yet) refuses changes. */
export type ContractDeps = { db: Db; auth: Auth; clock: Clock; routes?: readonly RouteDef[]; billing?: boolean };

/** (B11a) Changes still allowed while a workspace is read-only (the plan ended) or has no card yet: billing itself,
 *  notifications, Telegram, the team, notification settings, the export and deleting the workspace. */
const OPEN_AREAS = new Set(["billing", "notifications", "telegram"]);
const OPEN_ROUTES = new Set(["settings.exportAll", "settings.deleteWorkspace", "settings.setNotify", "settings.setQuietHours", "members.remove", "members.setRole", "members.transferOwnership", "members.setTelegram"]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: string | undefined): v is string => !!v && UUID.test(v);

/** The signed-in user, or null. Sessions say who you are, never what you may do (security.md §3). */
export async function sessionUser(auth: Auth, req: FastifyRequest): Promise<SessionUser | null> {
  const s = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  if (!s) return null;
  return { id: s.user.id, name: s.user.name, email: s.user.email, emailVerified: s.user.emailVerified };
}

/** The caller's active membership in a workspace, read from the database on every request (a removed member loses access at once). */
export async function membership(db: Db, workspaceId: string, userId: string): Promise<ActiveMember | null> {
  if (!isUuid(workspaceId)) return null;
  const m = await withWorkspace(db, workspaceId, (s) => membersRepo.activeForUser(s, userId));
  if (!m) return null;
  return { id: m.id, role: m.role as Role, label: m.name || m.email };
}

const toFastifyPath = (p: string) => p; // Fastify uses the same `:param` syntax as the contract.

export async function registerContract(app: FastifyInstance, deps: ContractDeps, handlers: Handlers) {
  const table = (deps.routes ?? allRoutes).filter((r) => !r.external);
  const missing = table.filter((r) => !handlers[r.id]).map((r) => r.id);
  if (missing.length) throw new Error(`Routes in the contract without a handler: ${missing.join(", ")}`);
  const extra = Object.keys(handlers).filter((id) => !table.some((r) => r.id === id));
  if (extra.length) throw new Error(`Handlers for routes that are not in the contract: ${extra.join(", ")}`);

  const r = app.withTypeProvider<ZodTypeProvider>();
  for (const route of table) {
    const hasBody = route.method === "POST" || route.method === "PUT" || route.method === "PATCH";
    const schema: Record<string, unknown> = { response: { [route.accepted ? 202 : 200]: route.out } };
    if (route.in) schema[hasBody ? "body" : "querystring"] = route.in;
    // A body route without an input schema accepts an empty object only (unknown fields are refused).
    else if (hasBody) schema.body = z.object({}).strict().optional();

    r.route({
      method: route.method,
      url: toFastifyPath(route.path),
      schema,
      ...(route.bodyLimit ? { bodyLimit: route.bodyLimit } : {}),
      // Counted per person in a workspace (the rate-limit hook runs after onRequest has found them; plans cap the workspaces).
      ...(route.limit
        ? { config: { rateLimit: { max: route.limit.max, timeWindow: route.limit.window, keyGenerator: (req: FastifyRequest) => `${route.id}:${req.ctx?.user.id ?? req.ip}:${req.ctx?.workspaceId ?? ""}` } } }
        : {}),
      // Before the body is read: an unauthenticated or non-member call never reaches validation (the role matrix relies on it).
      onRequest: async (req) => {
        req.ctx = await authorize(deps, route, req);
      },
      handler: async (req, reply) => {
        const params = (req.params ?? {}) as Record<string, string>;
        // Ids are uuids; anything else cannot exist (and must not reach SQL as a bad cast).
        if (params.id !== undefined && !isUuid(params.id)) throw new HttpError("not_found", "That no longer exists.");
        const out = await handlers[route.id](req.ctx!, { body: req.body, query: req.query, params, reply });
        if (route.file) {
          // A download (CSV, PDF): private, never cached by a shared cache, never sniffed as something else.
          const f = out as { body: Buffer; mime: string; filename: string };
          const name = f.filename.replace(/[^A-Za-z0-9._-]/g, "_");
          return reply.header("cache-control", "private, no-store").header("x-content-type-options", "nosniff").header("content-disposition", `attachment; filename="${name}"`).type(f.mime).send(f.body);
        }
        if (route.accepted) return reply.code(202).send(out);
        // A bare string (posts.rewrite) is JSON like every other answer; Fastify would send it as text/plain.
        if (!route.redirect) return typeof out === "string" ? reply.type("application/json; charset=utf-8").send(JSON.stringify(out)) : out;
        // A redirect route may answer with the file itself (public media links streamed for a tunnel).
        if (out && typeof out === "object" && "body" in out && Buffer.isBuffer((out as { body: unknown }).body)) {
          const f = out as { body: Buffer; mime: string };
          return reply.header("cache-control", "private, max-age=600").header("x-content-type-options", "nosniff").type(f.mime).send(f.body);
        }
        // A short-lived signed URL: the browser may reuse the redirect for a while, never across people (private).
        return reply.header("cache-control", "private, max-age=600").redirect(String(out), 302);
      },
    });
  }
}

async function authorize(deps: ContractDeps, route: RouteDef, req: FastifyRequest): Promise<Ctx | undefined> {
  if (route.access === "public") return undefined;
  const user = await sessionUser(deps.auth, req);
  if (!user) throw new HttpError("unauthenticated", "Please log in again.");

  const header = req.headers["x-workspace"];
  const fromQuery = route.workspaceFrom === "query" ? (req.query as { w?: unknown } | undefined)?.w : undefined;
  const workspaceId = typeof header === "string" ? header : typeof fromQuery === "string" ? fromQuery : undefined;

  if (route.scope === "account") {
    // Account routes may name a workspace (the session uses it to pick the active one); a wrong one is just ignored.
    const member = workspaceId ? await membership(deps.db, workspaceId, user.id) : null;
    return { user, req, ...(member && workspaceId ? { workspaceId, member: { ...member, label: user.name || member.label } } : {}) };
  }

  if (!workspaceId) throw new HttpError("permission_denied", "Choose a workspace first.");
  const found = await membership(deps.db, workspaceId, user.id);
  if (!found) throw new HttpError("permission_denied", "You're not a member of this workspace.");
  // The audit names people by their own (account) name, like the team list does.
  const member = { ...found, label: user.name || found.label };
  if (route.access !== "member" && !can(member.role, route.access)) throw new HttpError("permission_denied", forbiddenText(member.role, route.access));
  if (deps.billing && route.method !== "GET" && !OPEN_AREAS.has(route.area) && !OPEN_ROUTES.has(route.id)) {
    const blocked = await withWorkspace(deps.db, workspaceId, (s) => billingRepo.writeBlock(s));
    if (blocked) throw new HttpError("plan_limit", blocked === "read_only" ? READ_ONLY_TEXT : CHECKOUT_TEXT, { billing: blocked });
  }
  return { user, req, workspaceId, member };
}

declare module "fastify" {
  interface FastifyRequest {
    ctx?: Ctx;
  }
}
