/* (AD2) Announcement banners (shared/rules/announcements.ts). Only as cb_system: the admin services write them, and the
   customer route asks for the ones meant for its own workspace, so no workspace can read a banner made for another. */
import { uuidv7 } from "@contentbee/config";
import { and, desc, eq, gt, isNull, lte, or } from "drizzle-orm";
import { announcements } from "../schema";
import type { SystemTx } from "../scope";

export type AnnouncementRow = typeof announcements.$inferSelect;
export type AnnouncementFields = Pick<AnnouncementRow, "text" | "level" | "audience" | "audienceId" | "startsAt" | "endsAt">;

/** Every banner, the newest start first. */
export function list(s: SystemTx, limit = 100): Promise<AnnouncementRow[]> {
  return s.tx.select().from(announcements).orderBy(desc(announcements.startsAt), desc(announcements.id)).limit(limit);
}

export async function byId(s: SystemTx, id: string): Promise<AnnouncementRow | null> {
  const [r] = await s.tx.select().from(announcements).where(eq(announcements.id, id));
  return r ?? null;
}

export async function create(s: SystemTx, a: AnnouncementFields, now: Date): Promise<AnnouncementRow> {
  const [r] = await s.tx.insert(announcements).values({ id: uuidv7(), ...a, createdAt: now, updatedAt: now }).returning();
  return r;
}

export async function update(s: SystemTx, id: string, a: AnnouncementFields, now: Date): Promise<AnnouncementRow | null> {
  const [r] = await s.tx.update(announcements).set({ ...a, updatedAt: now }).where(eq(announcements.id, id)).returning();
  return r ?? null;
}

export async function remove(s: SystemTx, id: string): Promise<boolean> {
  return (await s.tx.delete(announcements).where(eq(announcements.id, id)).returning({ id: announcements.id })).length > 0;
}

/** The banners that are live now for this workspace: for everyone, for its plan, or for it alone. */
export function liveFor(s: SystemTx, who: { workspaceId: string; planId: string }, now: Date): Promise<AnnouncementRow[]> {
  return s.tx
    .select()
    .from(announcements)
    .where(
      and(
        lte(announcements.startsAt, now),
        or(isNull(announcements.endsAt), gt(announcements.endsAt, now)),
        or(
          eq(announcements.audience, "all"),
          and(eq(announcements.audience, "plan"), eq(announcements.audienceId, who.planId)),
          and(eq(announcements.audience, "workspace"), eq(announcements.audienceId, who.workspaceId)),
        ),
      ),
    )
    .orderBy(desc(announcements.startsAt))
    .limit(50);
}
