/* Telegram (B9, data-model.md §3.9): one-time link codes, the chat links of members, and the message log of what the
   bot sent and received. All of it belongs to one workspace; the webhook finds the workspace first with the named
   system queries (systemRepo.telegram*), then works here. */
import { and, count, desc, eq, gt, gte, inArray, isNull, like, lt, sql } from "drizzle-orm";
import { uuidv7 } from "@contentbee/config";
import { approvals, members, telegramLinkCodes, telegramLinks, telegramMessages } from "../schema";
import type { ScopedTx } from "../scope";

export type LinkRow = typeof telegramLinks.$inferSelect;
export type MessageRow = typeof telegramMessages.$inferSelect;
export type MessageInsert = Omit<typeof telegramMessages.$inferInsert, "id" | "workspaceId">;
export type Done = { tone: "ok" | "no" | "info"; text: string; at: string };

/* ---------- link codes ---------- */

/** Live codes one member may hold at once (one per open tab or device). */
export const LIVE_CODES = 5;

/** A new code for this member (only the hash is stored). Older unused codes keep working until they expire, so a
    second tab showing the page doesn't break the first; past LIVE_CODES the oldest stop working. */
export async function addCode(s: ScopedTx, memberId: string, codeHash: string, expiresAt: Date, now: Date): Promise<void> {
  const live = await s.tx
    .select({ codeHash: telegramLinkCodes.codeHash })
    .from(telegramLinkCodes)
    .where(and(eq(telegramLinkCodes.workspaceId, s.workspaceId), eq(telegramLinkCodes.memberId, memberId), isNull(telegramLinkCodes.usedAt), gt(telegramLinkCodes.expiresAt, now)))
    .orderBy(desc(telegramLinkCodes.createdAt));
  const drop = live.slice(LIVE_CODES - 1).map((r) => r.codeHash);
  if (drop.length) await s.tx.update(telegramLinkCodes).set({ usedAt: now }).where(and(eq(telegramLinkCodes.workspaceId, s.workspaceId), inArray(telegramLinkCodes.codeHash, drop)));
  await s.tx.insert(telegramLinkCodes).values({ codeHash, workspaceId: s.workspaceId, memberId, expiresAt });
}

/** Uses a code once: returns the member it was for, or null when it is unknown, used or expired. */
export async function useCode(s: ScopedTx, codeHash: string, now: Date): Promise<{ memberId: string } | null> {
  const [row] = await s.tx
    .update(telegramLinkCodes)
    .set({ usedAt: now })
    .where(and(eq(telegramLinkCodes.workspaceId, s.workspaceId), eq(telegramLinkCodes.codeHash, codeHash), isNull(telegramLinkCodes.usedAt), gt(telegramLinkCodes.expiresAt, now)))
    .returning({ memberId: telegramLinkCodes.memberId });
  if (!row) return null;
  // linked: the member's other codes have done their job
  await s.tx
    .update(telegramLinkCodes)
    .set({ usedAt: now })
    .where(and(eq(telegramLinkCodes.workspaceId, s.workspaceId), eq(telegramLinkCodes.memberId, row.memberId), isNull(telegramLinkCodes.usedAt)));
  return row;
}

/* ---------- links ---------- */

/** Links a member to a chat. An earlier link of the same member is revoked first (one active link per member). */
export async function link(s: ScopedTx, memberId: string, tgUserId: number, tgChatId: number, now: Date): Promise<LinkRow> {
  await s.tx
    .update(telegramLinks)
    .set({ revokedAt: now })
    .where(and(eq(telegramLinks.workspaceId, s.workspaceId), eq(telegramLinks.memberId, memberId), isNull(telegramLinks.revokedAt)));
  const [row] = await s.tx.insert(telegramLinks).values({ id: uuidv7(), workspaceId: s.workspaceId, memberId, tgUserId, tgChatId, verifiedAt: now }).returning();
  return row;
}

/** The member's active link, if any. */
export async function linkOf(s: ScopedTx, memberId: string): Promise<LinkRow | null> {
  const [row] = await s.tx
    .select()
    .from(telegramLinks)
    .where(and(eq(telegramLinks.workspaceId, s.workspaceId), eq(telegramLinks.memberId, memberId), isNull(telegramLinks.revokedAt)));
  return row ?? null;
}

/** Active links of active members, with the member's role (who gets a notice). */
export function activeLinks(s: ScopedTx): Promise<(LinkRow & { role: string; name: string; email: string })[]> {
  return s.tx
    .select({ l: telegramLinks, role: members.role, name: members.name, email: members.email })
    .from(telegramLinks)
    .innerJoin(members, and(eq(members.workspaceId, telegramLinks.workspaceId), eq(members.id, telegramLinks.memberId)))
    .where(and(eq(telegramLinks.workspaceId, s.workspaceId), isNull(telegramLinks.revokedAt), eq(members.status, "active")))
    .then((rows) => rows.map((r) => ({ ...r.l, role: r.role, name: r.name, email: r.email })));
}

/** Ends a link (the bot was blocked, or the chat was linked again elsewhere). */
export async function revoke(s: ScopedTx, linkId: string, now: Date): Promise<boolean> {
  const rows = await s.tx
    .update(telegramLinks)
    .set({ revokedAt: now })
    .where(and(eq(telegramLinks.workspaceId, s.workspaceId), eq(telegramLinks.id, linkId), isNull(telegramLinks.revokedAt)))
    .returning({ id: telegramLinks.id });
  return rows.length > 0;
}

/** Records that a report (`daily` / `weekly`) for `key` (its day) went to this chat. False = it was already sent. */
export async function markReport(s: ScopedTx, linkId: string, kind: string, key: string): Promise<boolean> {
  const rows = await s.tx
    .update(telegramLinks)
    .set({ reportsSent: sql`${telegramLinks.reportsSent} || jsonb_build_object(${kind}::text, ${key}::text)` })
    .where(and(eq(telegramLinks.workspaceId, s.workspaceId), eq(telegramLinks.id, linkId), sql`coalesce(${telegramLinks.reportsSent} ->> ${kind}::text, '') <> ${key}`))
    .returning({ id: telegramLinks.id });
  return rows.length > 0;
}

/* ---------- messages ---------- */

export async function addMessage(s: ScopedTx, m: MessageInsert): Promise<MessageRow> {
  const [row] = await s.tx.insert(telegramMessages).values({ id: uuidv7(), workspaceId: s.workspaceId, ...m }).returning();
  return row;
}

export async function getMessage(s: ScopedTx, id: string): Promise<MessageRow | null> {
  const [row] = await s.tx.select().from(telegramMessages).where(and(eq(telegramMessages.workspaceId, s.workspaceId), eq(telegramMessages.id, id)));
  return row ?? null;
}

/** The member's chat log, oldest first (the last `limit` messages). */
export async function messages(s: ScopedTx, memberId: string, limit = 200): Promise<MessageRow[]> {
  const rows = await s.tx
    .select()
    .from(telegramMessages)
    .where(and(eq(telegramMessages.workspaceId, s.workspaceId), eq(telegramMessages.memberId, memberId)))
    .orderBy(desc(telegramMessages.at), desc(telegramMessages.id))
    .limit(limit);
  return rows.reverse();
}

export async function setTgMessageId(s: ScopedTx, id: string, tgMessageId: number): Promise<void> {
  await s.tx.update(telegramMessages).set({ tgMessageId }).where(and(eq(telegramMessages.workspaceId, s.workspaceId), eq(telegramMessages.id, id)));
}

/** Claims a message's buttons for one tap: sets `done` only if nothing was pressed yet. Null = already answered
 *  (a repeated or simultaneous tap). */
export async function claim(s: ScopedTx, id: string, done: Done): Promise<MessageRow | null> {
  const [row] = await s.tx
    .update(telegramMessages)
    .set({ done })
    .where(and(eq(telegramMessages.workspaceId, s.workspaceId), eq(telegramMessages.id, id), isNull(telegramMessages.done)))
    .returning();
  return row ?? null;
}

/** Overwrites the line a pressed message shows (the outcome, or the error that undid the claim). */
export async function setDone(s: ScopedTx, id: string, done: Done | null): Promise<void> {
  await s.tx.update(telegramMessages).set({ done }).where(and(eq(telegramMessages.workspaceId, s.workspaceId), eq(telegramMessages.id, id)));
}

/** Open previews of a post (buttons not pressed yet), for marking them all answered at once. */
export async function openPreviews(s: ScopedTx, postId: string): Promise<MessageRow[]> {
  return s.tx
    .select()
    .from(telegramMessages)
    .where(and(eq(telegramMessages.workspaceId, s.workspaceId), eq(telegramMessages.postId, postId), eq(telegramMessages.kind, "preview"), isNull(telegramMessages.done)));
}

/** Whether this member was already reminded about a post since `since` (the "going out soon" reminder, once). */
export async function remindedSince(s: ScopedTx, memberId: string, postId: string, since: Date): Promise<boolean> {
  const [row] = await s.tx
    .select({ id: telegramMessages.id })
    .from(telegramMessages)
    .where(and(eq(telegramMessages.workspaceId, s.workspaceId), eq(telegramMessages.memberId, memberId), eq(telegramMessages.linkPostId, postId), like(telegramMessages.text, "⏰%"), gte(telegramMessages.at, since)))
    .limit(1);
  return !!row;
}

/* ---------- reports ---------- */

/** Approvals made through one channel in [from, to) (the daily report's "approved on Telegram"). */
export async function approvalsVia(s: ScopedTx, via: string, from: Date, to: Date): Promise<number> {
  const [row] = await s.tx
    .select({ n: count() })
    .from(approvals)
    .where(and(eq(approvals.workspaceId, s.workspaceId), eq(approvals.via, via), eq(approvals.action, "approve"), gte(approvals.at, from), lt(approvals.at, to)));
  return Number(row?.n ?? 0);
}
