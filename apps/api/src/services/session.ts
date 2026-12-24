/* The signed-in person (api.md §2.1): who they are, their member in the active workspace and every workspace they
   belong to (the agency switcher). The client names the active workspace in X-Workspace; without one (or a wrong one)
   the first workspace is used. */
import { membersRepo, systemRepo, withSystem, withWorkspace, workspacesRepo } from "@contentbee/db";
import type { z } from "zod";
import type { SessionSchema } from "@contentbee/shared/contract";
import type { Role } from "@contentbee/shared/types";
import { HttpError } from "../errors";
import type { Ctx } from "../plugins/contract";
import type { ServiceDeps } from "./common";
import { createSetupWorkspace } from "./provision";
import { sessionAccess } from "./billing";
import { toMember, tzOf } from "./views";

type Session = z.infer<typeof SessionSchema>;
type Status = Session["workspace"]["status"];

/** Last activity is written at most this often (it is a hint, not a log). */
const ACTIVE_EVERY_MS = 5 * 60_000;

export async function me(deps: ServiceDeps, ctx: Ctx): Promise<Session> {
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
    return { member: toMember(views[i], ws ? tzOf(ws) : "UTC", i), billing: await sessionAccess(s) };
  });

  return {
    user: ctx.user,
    member: member.member,
    workspace: { id: active.workspaceId, name: active.name, status: active.status as Status, billing: member.billing },
    workspaces: list.map((m) => ({ id: m.workspaceId, name: m.name, role: m.role as Role, status: m.status as Status })),
  };
}
