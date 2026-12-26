/* The signed-in person (api.md §2.1): who they are, their member in the active workspace and every workspace they
   belong to (the agency switcher). The client names the active workspace in X-Workspace; without one (or a wrong one)
   the first workspace is used. */
import { membersRepo, systemRepo, withSystem, withWorkspace, workspacesRepo } from "@contentbee/db";
import type { z } from "zod";
import { BRAND } from "@contentbee/shared/brand";
import type { SessionSchema } from "@contentbee/shared/contract";
import type { Role } from "@contentbee/shared/types";
import { HttpError } from "../errors";
import type { Ctx } from "../plugins/contract";
import type { ServiceDeps } from "./common";
import { createSetupWorkspace } from "./provision";
import { sessionAccess } from "./billing";
import { toMember, tzOf } from "./views";
import { VIEW_AS_MEMBER } from "../plugins/contract";

type Session = z.infer<typeof SessionSchema>;
type Status = Session["workspace"]["status"];

/** Last activity is written at most this often (it is a hint, not a log). */
const ACTIVE_EVERY_MS = 5 * 60_000;

export async function me(deps: ServiceDeps, ctx: Ctx): Promise<Session> {
  if (ctx.viewAs && ctx.workspaceId) return viewAsSession(deps, ctx, ctx.workspaceId, ctx.viewAs.until);
  let list = await withSystem(deps.db, (s) => systemRepo.membershipsForUser(s, ctx.user.id));
  if (!list.length) {
    // Sign-up makes the first workspace; if that step failed (or every workspace was left), make one now.
    await createSetupWorkspace(deps, ctx.user);
    list = await withSystem(deps.db, (s) => systemRepo.membershipsForUser(s, ctx.user.id));
  }
  const active = list.find((m) => m.workspaceId === ctx.workspaceId) ?? list[0];
  if (!active) throw new HttpError("unauthenticated", "Please log in again.");

  const member = await withWorkspace(deps.db, active.workspaceId, async (s) => {
    const now = deps.clock.now();
    const row = await membersRepo.get(s, active.memberId);
    if (row && (!row.lastActiveAt || now.getTime() - row.lastActiveAt.getTime() > ACTIVE_EVERY_MS)) await membersRepo.update(s, row.id, { lastActiveAt: now });
    const views = await membersRepo.views(s);
    const i = views.findIndex((v) => v.id === active.memberId);
    const ws = await workspacesRepo.getCurrent(s);
    return { member: toMember(views[i], ws ? tzOf(ws) : "UTC", i), billing: await sessionAccess(s), suspended: !!ws?.suspendedAt };
  });

  return {
    user: ctx.user,
    member: member.member,
    workspace: { id: active.workspaceId, name: active.name, status: active.status as Status, billing: member.billing, ...(member.suspended ? { suspended: true } : {}) },
    workspaces: list.map((m) => ({ id: m.workspaceId, name: m.name, role: m.role as Role, status: m.status as Status })),
  };
}

/** (AD1) The session a staff member sees while viewing a workspace as the customer: that workspace only, as a Viewer
 *  (no write buttons; the server refuses changes anyway), nothing written (no "last active", no workspace made). */
async function viewAsSession(deps: ServiceDeps, ctx: Ctx, workspaceId: string, until: Date): Promise<Session> {
  return withWorkspace(deps.db, workspaceId, async (s) => {
    const ws = await workspacesRepo.getCurrent(s);
    if (!ws) throw new HttpError("not_found", "That workspace no longer exists.");
    const status = ws.status as Status;
    return {
      user: ctx.user,
      member: { id: VIEW_AS_MEMBER.id, name: VIEW_AS_MEMBER.label, initials: BRAND.code, color: "", role: "viewer", email: ctx.user.email, telegramLinked: false, lastActiveAt: null, invited: false },
      workspace: { id: ws.id, name: ws.name, status, billing: await sessionAccess(s), ...(ws.suspendedAt ? { suspended: true } : {}) },
      workspaces: [{ id: ws.id, name: ws.name, role: "viewer", status }],
      viewAs: { until: until.toISOString() },
    };
  });
}
