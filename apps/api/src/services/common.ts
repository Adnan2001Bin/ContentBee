/* Things every service needs: dependencies, the audit writer and the invite token helpers. */
import { createHash, randomBytes } from "node:crypto";
import { auditRepo, type Db, type ScopedTx } from "@contentbee/db";
import type { Clock } from "@contentbee/config";
import type { ObjectStore, Scanner } from "@contentbee/media";
import type { EmailSender } from "../email";
import type { WorkspaceCtx } from "../plugins/contract";

/** store: the object store (R2 / RustFS, or memory in tests); scanner: ClamAV when configured. */
export type ServiceDeps = { db: Db; clock: Clock; email: EmailSender; appOrigin: string; store: ObjectStore; scanner: Scanner };

export type AuditVia = "web" | "telegram" | "ai" | "autopilot" | "system";

/** Appends one audit row (security.md §3). `what` is the sentence the audit page shows. Without a member (AI, Autopilot)
 *  the row is written as "ContentBee". */
export function audit(s: ScopedTx, ctx: Partial<Pick<WorkspaceCtx, "member">>, action: string, what: string, target?: { type: string; id: string }, via: AuditVia = "web") {
  return auditRepo.append(s, {
    actorMemberId: ctx.member?.id ?? null,
    actorLabel: ctx.member?.label ?? "ContentBee",
    via,
    action,
    targetType: target?.type ?? null,
    targetId: target?.id ?? null,
    detail: { what },
  });
}

/** Invite tokens: 32 random bytes in the link; only the SHA-256 is stored (a database leak can't be used to join). */
export function newInviteToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token) };
}
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export const INVITE_DAYS = 7;
