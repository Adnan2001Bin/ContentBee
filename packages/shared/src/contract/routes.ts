/* The route table (specs/backend/api.md §2). Each area is added in the chunk that switches it to the real API.
   B3: auth (Better Auth's own endpoints, listed so the client and the tests know them), session, invites, members,
   workspace (core) and clients. */
import { z } from "zod";
import { defineRoute, type RouteDef } from "./define";
import {
  AcceptInviteInputSchema,
  ClientCreateInputSchema,
  ClientWorkspaceSchema,
  ClientsOverviewSchema,
  EmailOutSchema,
  IdOutSchema,
  InviteInputSchema,
  MemberSchema,
  PauseInputSchema,
  SessionSchema,
  SetModeInputSchema,
  SetRoleInputSchema,
  SetRoleOutSchema,
  WorkspacePatchSchema,
  WorkspaceSchema,
} from "./schemas";

/** Emails sent on someone's behalf (invites, resends): security.md §5. */
const EMAIL_LIMIT = { max: 5, window: "1 hour" } as const;

/* ---------- auth: served by Better Auth under /v1/auth (the API wraps it with rate limits, password rules and our error shape) ---------- */
const AuthUser = z.object({ user: z.object({ id: z.string(), name: z.string(), email: z.string() }).loose() }).loose();
const Ok = z.object({ status: z.boolean() }).loose();

export const authRoutes = [
  defineRoute({
    id: "auth.logIn", area: "auth", method: "POST", path: "/v1/auth/sign-in/email", access: "public", external: "better-auth",
    in: z.object({ email: z.string(), password: z.string() }), out: AuthUser, errors: ["invalid", "rate_limited"],
  }),
  defineRoute({
    id: "auth.signUp", area: "auth", method: "POST", path: "/v1/auth/sign-up/email", access: "public", external: "better-auth",
    in: z.object({ name: z.string(), email: z.string(), password: z.string(), timezone: z.string().optional(), locale: z.string().optional(), invite: z.string().optional() }),
    out: AuthUser, errors: ["invalid", "conflict", "rate_limited"],
  }),
  defineRoute({
    id: "auth.sendLink", area: "auth", method: "POST", path: "/v1/auth/request-password-reset", access: "public", external: "better-auth",
    in: z.object({ email: z.string(), redirectTo: z.string().optional() }), out: Ok, errors: ["rate_limited"],
  }),
  defineRoute({
    id: "auth.resetPassword", area: "auth", method: "POST", path: "/v1/auth/reset-password", access: "public", external: "better-auth",
    in: z.object({ newPassword: z.string(), token: z.string() }), out: Ok, errors: ["invalid", "rate_limited"],
  }),
  defineRoute({
    id: "auth.logOut", area: "auth", method: "POST", path: "/v1/auth/sign-out", access: "public", external: "better-auth",
    out: z.object({ success: z.boolean() }).loose(), errors: [],
  }),
] as const;

/* ---------- account level: signed in, no workspace needed ---------- */
export const sessionRoutes = [
  defineRoute({ id: "session.me", area: "session", method: "GET", path: "/v1/session", access: "member", scope: "account", out: SessionSchema, errors: ["unauthenticated"] }),
  defineRoute({
    id: "invites.accept", area: "invites", method: "POST", path: "/v1/invites/accept", access: "member", scope: "account",
    in: AcceptInviteInputSchema, out: z.object({ workspaceId: z.string(), member: MemberSchema }), errors: ["unauthenticated", "not_found", "conflict"],
  }),
  defineRoute({ id: "clients.list", area: "clients", method: "GET", path: "/v1/clients", access: "member", scope: "account", out: z.array(ClientWorkspaceSchema), errors: ["unauthenticated"] }),
] as const;

/* ---------- workspace level: X-Workspace + a role ---------- */
export const memberRoutes = [
  defineRoute({ id: "members.list", area: "members", method: "GET", path: "/v1/members", access: "member", out: z.array(MemberSchema), errors: ["unauthenticated", "permission_denied"] }),
  defineRoute({
    id: "members.invite", limit: EMAIL_LIMIT, area: "members", method: "POST", path: "/v1/members/invites", access: "manage",
    in: InviteInputSchema, out: MemberSchema, errors: ["unauthenticated", "permission_denied", "invalid", "conflict", "plan_limit", "rate_limited"],
  }),
  defineRoute({ id: "members.resend", limit: EMAIL_LIMIT, area: "members", method: "POST", path: "/v1/members/:id/resend", access: "manage", out: EmailOutSchema, errors: ["unauthenticated", "permission_denied", "not_found", "conflict", "rate_limited"] }),
  defineRoute({ id: "members.setRole", area: "members", method: "PATCH", path: "/v1/members/:id", access: "manage", in: SetRoleInputSchema, out: SetRoleOutSchema, errors: ["unauthenticated", "permission_denied", "not_found", "invalid"] }),
  defineRoute({ id: "members.remove", area: "members", method: "DELETE", path: "/v1/members/:id", access: "manage", out: MemberSchema, errors: ["unauthenticated", "permission_denied", "not_found", "invalid"] }),
  defineRoute({ id: "members.transferOwnership", area: "members", method: "POST", path: "/v1/members/:id/transfer-ownership", access: "manage", out: MemberSchema, errors: ["unauthenticated", "permission_denied", "not_found", "invalid"] }),
  /** Unlinks Telegram (linking is by a code from the bot, B9). The owner, or the member themself. */
  defineRoute({ id: "members.setTelegram", area: "members", method: "DELETE", path: "/v1/members/:id/telegram", access: "member", out: MemberSchema, errors: ["unauthenticated", "permission_denied", "not_found"] }),
] as const;

export const workspaceRoutes = [
  defineRoute({ id: "workspace.get", area: "workspace", method: "GET", path: "/v1/workspace", access: "member", out: WorkspaceSchema, errors: ["unauthenticated", "permission_denied"] }),
  defineRoute({ id: "workspace.update", area: "workspace", method: "PATCH", path: "/v1/workspace", access: "manage", in: WorkspacePatchSchema, out: WorkspaceSchema, errors: ["unauthenticated", "permission_denied", "invalid"] }),
  defineRoute({ id: "workspace.setMode", area: "workspace", method: "PUT", path: "/v1/workspace/modes/:platform", access: "publish", in: SetModeInputSchema, out: WorkspaceSchema, errors: ["unauthenticated", "permission_denied", "invalid"] }),
  defineRoute({ id: "workspace.pause", area: "workspace", method: "POST", path: "/v1/workspace/pause", access: "publish", in: PauseInputSchema, out: WorkspaceSchema, errors: ["unauthenticated", "permission_denied", "invalid"] }),
  defineRoute({ id: "workspace.resume", area: "workspace", method: "DELETE", path: "/v1/workspace/pause", access: "publish", out: WorkspaceSchema, errors: ["unauthenticated", "permission_denied"] }),
] as const;

export const clientRoutes = [
  defineRoute({ id: "clients.overview", area: "clients", method: "GET", path: "/v1/clients/overview", access: "member", out: ClientsOverviewSchema, errors: ["unauthenticated", "permission_denied"] }),
  defineRoute({ id: "clients.create", area: "clients", method: "POST", path: "/v1/clients", access: "manage", in: ClientCreateInputSchema, out: WorkspaceSchema, errors: ["unauthenticated", "permission_denied", "invalid", "plan_limit"] }),
] as const;

export const b3Routes: readonly RouteDef[] = [...authRoutes, ...sessionRoutes, ...memberRoutes, ...workspaceRoutes, ...clientRoutes];

export { IdOutSchema };
