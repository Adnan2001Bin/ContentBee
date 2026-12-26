/* (R4, reach playbook) A warning when the posting rhythm drops: the last 7 days had half the usual weekly posts or
   fewer and the coming week isn't making up for it (shared/rules/playbook.ts rhythmCheck). One notice in the app and on
   Telegram, at most once a week per workspace (an audit row `playbook.rhythm` keeps it to that). Facts and a way out,
   never a promise. */
import { and, eq, gte } from "drizzle-orm";
import { auditRepo, notificationsRepo, postsRepo, schema, systemRepo, withSystem, withWorkspace, type ScopedTx } from "@contentbee/db";
import { BRAND } from "@contentbee/shared/brand";
import { RHYTHM_ACTION, rhythmCheck, rhythmText, type Rhythm } from "@contentbee/shared/rules/playbook";
import type { Engine } from "./deps";
import { flush, outbox } from "./publish";

const DAY = 864e5;

async function warnedSince(s: ScopedTx, since: Date): Promise<boolean> {
  const [row] = await s.tx
    .select({ id: schema.auditEvents.id })
    .from(schema.auditEvents)
    .where(and(eq(schema.auditEvents.workspaceId, s.workspaceId), eq(schema.auditEvents.action, RHYTHM_ACTION), gte(schema.auditEvents.at, since)))
    .limit(1);
  return !!row;
}

/** One workspace: the rhythm, and the warning when it dropped (not twice within 7 days). */
export async function rhythmFor(e: Engine, workspaceId: string): Promise<Rhythm & { warned: boolean }> {
  const out = outbox();
  const r = await withWorkspace(e.db, workspaceId, async (s) => {
    const now = e.clock.now();
    const published = await postsRepo.list(s, { from: new Date(now.getTime() - 35 * DAY), to: now, statuses: ["published"] });
    const upcoming = await postsRepo.list(s, { from: now, to: new Date(now.getTime() + 7 * DAY), statuses: ["approved", "scheduled", "review", "publishing"] });
    const rh = rhythmCheck({ now: now.getTime(), published: published.map((p) => p.scheduledAt?.getTime() ?? 0).filter(Boolean), upcoming: upcoming.length });
    if (!rh.drop || (await warnedSince(s, new Date(now.getTime() - 7 * DAY)))) return { ...rh, warned: false };
    const text = rhythmText(rh);
    await notificationsRepo.add(s, { kind: "rhythm_drop", text, link: "/app/calendar", at: now });
    await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: "system", action: RHYTHM_ACTION, targetType: "workspace", targetId: workspaceId, detail: { what: `Posting slowed down: ${rh.last7} in the last 7 days, usually about ${Math.round(rh.usual)} a week, ${rh.upcoming} lined up` } });
    out.events.push({ type: "notification.created" });
    out.notices.push({ kind: "rhythm_drop", text });
    return { ...rh, warned: true };
  });
  await flush(e, workspaceId, out);
  return r;
}

/** Every active workspace (the worker's hourly maintenance). Returns how many were warned. */
export async function rhythmSweep(e: Engine): Promise<{ checked: number; warned: number }> {
  const now = e.clock.now();
  const all = await withSystem(e.systemDb, (s) => systemRepo.researchCandidates(s, now));
  let warned = 0;
  for (const w of all.filter((x) => x.active)) {
    try {
      if ((await rhythmFor(e, w.workspaceId)).warned) warned++;
    } catch (err) {
      e.log.error({ err, workspaceId: w.workspaceId }, "rhythm check failed for a workspace");
    }
  }
  return { checked: all.length, warned };
}
