/* Notifications and the audit log (api.md §2.2). Times leave as workspace wall times. */
import { auditRepo, notificationsRepo, withWorkspace, workspacesRepo } from "@contentbee/db";
import { instantToWallTime } from "@contentbee/shared/rules/format";
import type { AuditEvent, Notification } from "@contentbee/shared/types";
import type { WorkspaceCtx } from "../plugins/contract";
import type { ServiceDeps } from "./common";
import { tzOf } from "./views";

const VIA = new Set(["web", "telegram", "ai", "autopilot", "system"]);
const KINDS = new Set(["approval_waiting", "publishing", "token_expiring", "publish_failed", "published", "posts_planned", "trends_stopped", "media_needed"]);

export function toAudit(a: auditRepo.AuditRow, tz: string): AuditEvent {
  const what = (a.detail as { what?: unknown }).what;
  return {
    id: a.id,
    at: instantToWallTime(a.at, tz),
    who: a.actorLabel,
    via: (VIA.has(a.via) ? a.via : "system") as AuditEvent["via"],
    what: typeof what === "string" ? what : a.action,
  };
}

function toNotification(n: notificationsRepo.NotificationRow, tz: string): Notification {
  return { id: n.id, kind: (KINDS.has(n.kind) ? n.kind : "publishing") as Notification["kind"], text: n.text, at: instantToWallTime(n.at, tz), read: n.readAt != null };
}

async function zone(s: Parameters<typeof workspacesRepo.getCurrent>[0]) {
  const w = await workspacesRepo.getCurrent(s);
  return w ? tzOf(w) : "UTC";
}

export function notifications(deps: ServiceDeps, ctx: WorkspaceCtx): Promise<Notification[]> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const tz = await zone(s);
    return (await notificationsRepo.list(s, 50, ctx.member.id)).map((n) => toNotification(n, tz));
  });
}

export function markAllRead(deps: ServiceDeps, ctx: WorkspaceCtx): Promise<Notification[]> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    await notificationsRepo.markAllRead(s, deps.clock.now(), ctx.member.id);
    const tz = await zone(s);
    return (await notificationsRepo.list(s, 50, ctx.member.id)).map((n) => toNotification(n, tz));
  });
}

export function auditLog(deps: ServiceDeps, ctx: WorkspaceCtx, limit = 200): Promise<AuditEvent[]> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const tz = await zone(s);
    return (await auditRepo.list(s, limit)).map((a) => toAudit(a, tz));
  });
}
