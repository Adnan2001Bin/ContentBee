/* (X1) The browser route: paired browsers (global devices + per-workspace links), pairing codes and browser jobs.
   Workspace functions take a ScopedTx (RLS); the socket gateway and pairing, which start from a device token or a code
   and don't know the workspace yet, use the named system functions at the bottom (cb_system). Only hashes of tokens and
   codes are stored. */
import { and, asc, eq, gt, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { uuidv7 } from "@contentbee/config";
import { browserDeviceLinks, browserDevices, browserJobs, browserPairCodes, members, socialAccounts, workspaces } from "../schema";
import type { ScopedTx, SystemTx } from "../scope";

export type DeviceRow = typeof browserDevices.$inferSelect;
export type DeviceView = Omit<DeviceRow, "tokenHash" | "prevTokenHash">;
export type JobRow = typeof browserJobs.$inferSelect;
/** One account a browser can post to, from its last scan. `assetId`: the platform's second id when its tools need one
 *  (Facebook: the Page's Business Suite asset id). `type` (LI1): a page the person manages or their own profile, on a
 *  platform that has both. */
export type DeviceAccount = { platform: string; id: string; name: string; handle: string; type?: "page" | "profile"; assetId?: string; avatarUrl?: string };

const deviceView = {
  id: browserDevices.id,
  name: browserDevices.name,
  browser: browserDevices.browser,
  extVersion: browserDevices.extVersion,
  tokenRotatedAt: browserDevices.tokenRotatedAt,
  createdByUserId: browserDevices.createdByUserId,
  lastSeenAt: browserDevices.lastSeenAt,
  connected: browserDevices.connected,
  connectedAt: browserDevices.connectedAt,
  accounts: browserDevices.accounts,
  loggedIn: browserDevices.loggedIn,
  accountsAt: browserDevices.accountsAt,
  revokedAt: browserDevices.revokedAt,
  createdAt: browserDevices.createdAt,
  updatedAt: browserDevices.updatedAt,
};

/* ---------- workspace side ---------- */

export async function addPairCode(s: ScopedTx, row: { codeHash: string; memberId: string; expiresAt: Date }): Promise<void> {
  await s.tx.insert(browserPairCodes).values({ ...row, workspaceId: s.workspaceId });
}

/** The browsers that serve this workspace (live links of live devices), with who paired them. */
export function devices(s: ScopedTx): Promise<(DeviceView & { linkId: string; pairedBy: string; pairedAt: Date })[]> {
  return s.tx
    .select({ ...deviceView, linkId: browserDeviceLinks.id, pairedBy: browserDeviceLinks.memberId, pairedAt: browserDeviceLinks.createdAt })
    .from(browserDeviceLinks)
    .innerJoin(browserDevices, eq(browserDevices.id, browserDeviceLinks.deviceId))
    .where(and(eq(browserDeviceLinks.workspaceId, s.workspaceId), isNull(browserDeviceLinks.revokedAt), isNull(browserDevices.revokedAt)))
    .orderBy(asc(browserDeviceLinks.createdAt), asc(browserDevices.id));
}

/** "Disconnect this browser" (for this workspace). */
export async function revokeLink(s: ScopedTx, deviceId: string, now: Date): Promise<boolean> {
  const rows = await s.tx
    .update(browserDeviceLinks)
    .set({ revokedAt: now })
    .where(and(eq(browserDeviceLinks.workspaceId, s.workspaceId), eq(browserDeviceLinks.deviceId, deviceId), isNull(browserDeviceLinks.revokedAt)))
    .returning({ id: browserDeviceLinks.id });
  return rows.length > 0;
}

export type NewJob = { kind: string; key: string; platform?: string | null; socialAccountId?: string | null; deviceId?: string | null; body: unknown; expiresAt: Date };

/** A job for the workspace's browsers. The same (kind, key) is one row: an existing one is returned as it is. */
export async function createJob(s: ScopedTx, j: NewJob): Promise<{ row: JobRow; fresh: boolean }> {
  const inserted = await s.tx
    .insert(browserJobs)
    .values({ id: uuidv7(), workspaceId: s.workspaceId, kind: j.kind, key: j.key, platform: j.platform ?? null, socialAccountId: j.socialAccountId ?? null, deviceId: j.deviceId ?? null, body: j.body, expiresAt: j.expiresAt })
    .onConflictDoNothing()
    .returning();
  if (inserted[0]) return { row: inserted[0], fresh: true };
  const [row] = await s.tx.select().from(browserJobs).where(and(eq(browserJobs.workspaceId, s.workspaceId), eq(browserJobs.kind, j.kind), eq(browserJobs.key, j.key)));
  return { row, fresh: false };
}

export async function getJob(s: ScopedTx, id: string): Promise<JobRow | null> {
  const [row] = await s.tx.select().from(browserJobs).where(and(eq(browserJobs.workspaceId, s.workspaceId), eq(browserJobs.id, id)));
  return row ?? null;
}

export async function jobByKey(s: ScopedTx, kind: string, key: string): Promise<JobRow | null> {
  const [row] = await s.tx.select().from(browserJobs).where(and(eq(browserJobs.workspaceId, s.workspaceId), eq(browserJobs.kind, kind), eq(browserJobs.key, key)));
  return row ?? null;
}

/** A pending job nobody took in time. */
export async function expireJob(s: ScopedTx, id: string, now: Date): Promise<boolean> {
  const rows = await s.tx
    .update(browserJobs)
    .set({ state: "expired", finishedAt: now })
    .where(and(eq(browserJobs.workspaceId, s.workspaceId), eq(browserJobs.id, id), eq(browserJobs.state, "pending")))
    .returning({ id: browserJobs.id });
  return rows.length > 0;
}

/** Sends a finished-without-answer job out again (expired, failed before posting, a newer try): pending, fresh deadline. */
export async function reopenJob(s: ScopedTx, id: string, patch: { body?: unknown; deviceId?: string | null; expiresAt: Date }): Promise<JobRow | null> {
  const [row] = await s.tx
    .update(browserJobs)
    .set({ state: "pending", result: null, errorCode: null, errorMessage: null, errorStage: null, step: null, sentAt: null, finishedAt: null, expiresAt: patch.expiresAt, ...(patch.body !== undefined ? { body: patch.body } : {}), ...(patch.deviceId !== undefined ? { deviceId: patch.deviceId } : {}) })
    .where(and(eq(browserJobs.workspaceId, s.workspaceId), eq(browserJobs.id, id), inArray(browserJobs.state, ["expired", "failed", "cancelled", "done"])))
    .returning();
  return row ?? null;
}

/** (X1 round 9) Post-mode browser jobs of one publish job (its key, or its later dispatches `<key>:d<n>`) that may have
 *  posted: taken by a browser, answered "posted", or stopped after the post button. */
export async function maybePosted(s: ScopedTx, baseKey: string): Promise<JobRow[]> {
  return s.tx
    .select()
    .from(browserJobs)
    .where(
      and(
        eq(browserJobs.workspaceId, s.workspaceId),
        eq(browserJobs.kind, "publish"),
        sql`${browserJobs.body}->>'mode' = 'post'`,
        or(eq(browserJobs.key, baseKey), sql`${browserJobs.key} like ${`${baseKey}:d%`}`),
        or(inArray(browserJobs.state, ["sent", "done"]), and(eq(browserJobs.state, "failed"), eq(browserJobs.errorStage, "after_submit"))),
      ),
    );
}

/** Browser posts made for an account since a time (the daily cap). */
export async function postsSince(s: ScopedTx, socialAccountId: string, since: Date): Promise<number> {
  const [r] = await s.tx
    .select({ n: sql<number>`count(*)::int` })
    .from(browserJobs)
    .where(
      and(
        eq(browserJobs.workspaceId, s.workspaceId),
        eq(browserJobs.kind, "publish"),
        eq(browserJobs.socialAccountId, socialAccountId),
        gte(browserJobs.createdAt, since),
        sql`${browserJobs.body}->>'mode' = 'post'`,
        or(eq(browserJobs.state, "done"), eq(browserJobs.state, "sent"), eq(browserJobs.state, "pending")),
      ),
    );
  return r?.n ?? 0;
}

/** The latest jobs (the Accounts page's "last jobs" and the audit view). */
export function recentJobs(s: ScopedTx, limit = 10): Promise<JobRow[]> {
  return s.tx
    .select()
    .from(browserJobs)
    .where(eq(browserJobs.workspaceId, s.workspaceId))
    .orderBy(sql`${browserJobs.createdAt} desc`)
    .limit(limit);
}

/* ---------- system side (pairing and the socket gateway) ---------- */

/** Uses up a pairing code: unused, not expired. Returns the workspace and the member who made it. */
export async function takePairCode(s: SystemTx, codeHash: string, now: Date): Promise<{ workspaceId: string; memberId: string } | null> {
  const [row] = await s.tx
    .update(browserPairCodes)
    .set({ usedAt: now })
    .where(and(eq(browserPairCodes.codeHash, codeHash), isNull(browserPairCodes.usedAt), gt(browserPairCodes.expiresAt, now)))
    .returning({ workspaceId: browserPairCodes.workspaceId, memberId: browserPairCodes.memberId });
  return row ?? null;
}

/** The member who made a code (role, status, user) as of now. */
export async function memberOf(s: SystemTx, workspaceId: string, memberId: string): Promise<{ role: string; status: string; userId: string | null } | null> {
  const [row] = await s.tx.select({ role: members.role, status: members.status, userId: members.userId }).from(members).where(and(eq(members.workspaceId, workspaceId), eq(members.id, memberId)));
  return row ?? null;
}

/** A live device by its token's hash. The previous hash still works within `prevGraceMs` of a rotation. */
export async function deviceByToken(s: SystemTx, hash: string, now: Date, prevGraceMs: number): Promise<{ device: DeviceView; viaPrev: boolean } | null> {
  const [row] = await s.tx
    .select({ ...deviceView, tokenHash: browserDevices.tokenHash })
    .from(browserDevices)
    .where(and(isNull(browserDevices.revokedAt), or(eq(browserDevices.tokenHash, hash), and(eq(browserDevices.prevTokenHash, hash), gt(browserDevices.tokenRotatedAt, new Date(now.getTime() - prevGraceMs))))));
  if (!row) return null;
  const { tokenHash, ...device } = row;
  return { device, viaPrev: tokenHash !== hash };
}

export async function createDevice(s: SystemTx, d: { id: string; name: string; browser: string; extVersion: string; tokenHash: string; createdByUserId: string | null; now: Date }): Promise<void> {
  await s.tx.insert(browserDevices).values({ id: d.id, name: d.name, browser: d.browser, extVersion: d.extVersion, tokenHash: d.tokenHash, tokenRotatedAt: d.now, createdByUserId: d.createdByUserId });
}

/** Links a device to a workspace (again, if it was disconnected there before). */
export async function linkDevice(s: SystemTx, l: { workspaceId: string; deviceId: string; memberId: string }): Promise<void> {
  await s.tx
    .insert(browserDeviceLinks)
    .values({ id: uuidv7(), ...l })
    .onConflictDoNothing();
}

export type DeviceWorkspace = { workspaceId: string; name: string; paused: boolean; route: string | null; memberId: string; role: string; memberStatus: string };

/** The workspaces a device serves (live links), with the workspace's browser switches and the pairing member's role. */
export function deviceWorkspaces(s: SystemTx, deviceId: string): Promise<DeviceWorkspace[]> {
  return s.tx
    .select({ workspaceId: workspaces.id, name: workspaces.name, paused: workspaces.browserPaused, route: workspaces.publishRoute, memberId: members.id, role: members.role, memberStatus: members.status })
    .from(browserDeviceLinks)
    .innerJoin(workspaces, eq(workspaces.id, browserDeviceLinks.workspaceId))
    .innerJoin(members, and(eq(members.workspaceId, browserDeviceLinks.workspaceId), eq(members.id, browserDeviceLinks.memberId)))
    .where(and(eq(browserDeviceLinks.deviceId, deviceId), isNull(browserDeviceLinks.revokedAt), sql`${workspaces.status} <> 'deletion_pending'`))
    .orderBy(asc(browserDeviceLinks.createdAt));
}

/** What a workspace allows a browser: "Pause browser posting", and the notices it accepted (rules/browser-route.ts
 *  `noticeAccepted` says which platform each one covers). */
export type BrowserConsent = { paused: boolean; browserAckAt: Date | null; platformNotices: Record<string, { at: string; by: string | null }> };

/** What each of these workspaces allows, read fresh (the gateway never trusts a copy taken when the browser connected: a
 *  pause, a resume or an accepted notice made anywhere must count at once). */
export async function consents(s: SystemTx, workspaceIds: string[]): Promise<Map<string, BrowserConsent>> {
  if (!workspaceIds.length) return new Map();
  const rows = await s.tx.select({ id: workspaces.id, paused: workspaces.browserPaused, browserAckAt: workspaces.browserAckAt, platformNotices: workspaces.platformNotices }).from(workspaces).where(inArray(workspaces.id, workspaceIds));
  return new Map(rows.map(({ id, ...c }) => [id, c]));
}

/** (LI1) The same with the platforms each has an account on: where their browser may look by itself (`scannable`). */
export async function lookRights(s: SystemTx, workspaceIds: string[]): Promise<(BrowserConsent & { connected: string[] })[]> {
  const all = await consents(s, workspaceIds);
  if (!all.size) return [];
  const rows = await s.tx
    .selectDistinct({ id: socialAccounts.workspaceId, platform: socialAccounts.platform })
    .from(socialAccounts)
    .where(and(inArray(socialAccounts.workspaceId, workspaceIds), isNull(socialAccounts.disconnectedAt)));
  return [...all].map(([id, c]) => ({ ...c, connected: rows.filter((r) => r.id === id).map((r) => r.platform) }));
}

export async function setPresence(s: SystemTx, deviceId: string, p: { connected?: boolean; lastSeenAt: Date; connectedAt?: Date; extVersion?: string; browser?: string }): Promise<void> {
  await s.tx.update(browserDevices).set(p).where(eq(browserDevices.id, deviceId));
}

/** Saves what an account scan found. (LI1) `scanned`: the platforms it looked at; what an earlier scan found on the
 *  others stays. `full`: it looked everywhere the browser may look by itself (then the list counts as fresh and the
 *  browser isn't asked again soon; a look at one platform doesn't make the rest known). */
export async function setDeviceAccounts(s: SystemTx, deviceId: string, accounts: DeviceAccount[], loggedIn: Record<string, boolean>, at: Date, o: { scanned: readonly string[]; full: boolean }): Promise<void> {
  const [cur] = await s.tx.select({ accounts: browserDevices.accounts, loggedIn: browserDevices.loggedIn }).from(browserDevices).where(eq(browserDevices.id, deviceId)).for("update");
  if (!cur) return;
  const kept = (cur.accounts as DeviceAccount[]).filter((a) => !o.scanned.includes(a.platform));
  const keptLogins = Object.fromEntries(Object.entries((cur.loggedIn ?? {}) as Record<string, boolean>).filter(([p]) => !o.scanned.includes(p)));
  await s.tx
    .update(browserDevices)
    .set({ accounts: [...kept, ...accounts], loggedIn: { ...keptLogins, ...loggedIn }, ...(o.full ? { accountsAt: at } : {}) })
    .where(eq(browserDevices.id, deviceId));
}

/** A new token: the old hash stays valid for a short grace (the extension saves the new one and says so). */
export async function rotateToken(s: SystemTx, deviceId: string, newHash: string, now: Date): Promise<void> {
  await s.tx
    .update(browserDevices)
    .set({ prevTokenHash: sql`${browserDevices.tokenHash}`, tokenHash: newHash, tokenRotatedAt: now })
    .where(eq(browserDevices.id, deviceId));
}
export async function clearPrevToken(s: SystemTx, deviceId: string): Promise<void> {
  await s.tx.update(browserDevices).set({ prevTokenHash: null }).where(eq(browserDevices.id, deviceId));
}

/** A whole device is revoked when no workspace uses it any more (its token then stops working everywhere). */
export async function revokeDeviceIfUnused(s: SystemTx, deviceId: string, now: Date): Promise<boolean> {
  const [live] = await s.tx.select({ n: sql<number>`count(*)::int` }).from(browserDeviceLinks).where(and(eq(browserDeviceLinks.deviceId, deviceId), isNull(browserDeviceLinks.revokedAt)));
  if ((live?.n ?? 0) > 0) return false;
  await s.tx.update(browserDevices).set({ revokedAt: now, connected: false }).where(and(eq(browserDevices.id, deviceId), isNull(browserDevices.revokedAt)));
  return true;
}

/** Jobs waiting for a browser in these workspaces that this device may take (not for another device), oldest first,
 *  trend reads last. */
export function pendingFor(s: SystemTx, workspaceIds: string[], deviceId: string, now: Date, limit = 20): Promise<JobRow[]> {
  if (!workspaceIds.length) return Promise.resolve([]);
  return s.tx
    .select()
    .from(browserJobs)
    .where(and(inArray(browserJobs.workspaceId, workspaceIds), eq(browserJobs.state, "pending"), gt(browserJobs.expiresAt, now), or(isNull(browserJobs.deviceId), eq(browserJobs.deviceId, deviceId))))
    // (R1) trend reads (and R2 insights reads) come after everything else: publishing (and its checks, metrics, scans)
    // has priority
    .orderBy(sql`(${browserJobs.kind} in ('readTrends', 'readInsights', 'readComments'))`, asc(browserJobs.createdAt))
    .limit(limit);
}

/** Hands a pending job to a device (only one taker). */
export async function claimJob(s: SystemTx, id: string, deviceId: string, now: Date): Promise<JobRow | null> {
  const [row] = await s.tx
    .update(browserJobs)
    .set({ state: "sent", deviceId, sentAt: now })
    .where(and(eq(browserJobs.id, id), eq(browserJobs.state, "pending")))
    .returning();
  return row ?? null;
}

export async function jobForDevice(s: SystemTx, id: string, deviceId: string): Promise<JobRow | null> {
  const [row] = await s.tx.select().from(browserJobs).where(and(eq(browserJobs.id, id), eq(browserJobs.deviceId, deviceId)));
  return row ?? null;
}

/** A device's answer (only for a job it holds, once). */
export async function finishJob(s: SystemTx, id: string, deviceId: string, patch: { state: "done" | "failed"; result?: unknown; errorCode?: string | null; errorMessage?: string | null; errorStage?: string | null; now: Date }): Promise<JobRow | null> {
  const [row] = await s.tx
    .update(browserJobs)
    .set({ state: patch.state, result: patch.result ?? null, errorCode: patch.errorCode ?? null, errorMessage: patch.errorMessage ?? null, errorStage: patch.errorStage ?? null, finishedAt: patch.now })
    .where(and(eq(browserJobs.id, id), eq(browserJobs.deviceId, deviceId), eq(browserJobs.state, "sent")))
    .returning();
  return row ?? null;
}

export async function setStep(s: SystemTx, id: string, deviceId: string, step: string, at?: Date): Promise<void> {
  // the history keeps the first 200 steps of a job (a step is at most 40 characters)
  const entry = JSON.stringify([{ at: (at ?? new Date()).toISOString(), step }]);
  await s.tx.update(browserJobs).set({ step, steps: sql`case when jsonb_array_length(${browserJobs.steps}) < 200 then ${browserJobs.steps} || ${entry}::jsonb else ${browserJobs.steps} end` }).where(and(eq(browserJobs.id, id), eq(browserJobs.deviceId, deviceId), eq(browserJobs.state, "sent")));
}

/** A device's socket closed: what it still held. A publish may have gone out, so it ends as `timeout` after the post
 *  button (the engine then looks for the post before trying again); a trend read ends (R1); anything else goes back to
 *  pending for another browser. */
export async function releaseDevice(s: SystemTx, deviceId: string, now: Date): Promise<number> {
  const held = await s.tx.select({ id: browserJobs.id, kind: browserJobs.kind }).from(browserJobs).where(and(eq(browserJobs.deviceId, deviceId), eq(browserJobs.state, "sent")));
  for (const j of held) {
    // (R4) a reply may have gone out too: the same `timeout` after the button (a check comes before any second try)
    if (j.kind === "publish" || j.kind === "postReply")
      await s.tx
        .update(browserJobs)
        .set({ state: "failed", errorCode: "timeout", errorStage: "after_submit", errorMessage: "The browser closed while it was posting.", finishedAt: now })
        .where(and(eq(browserJobs.id, j.id), eq(browserJobs.state, "sent")));
    else if (j.kind === "readTrends" || j.kind === "readComments")
      // (R1) a trend read never moves on to another browser at once (human pace): it ends, the planner reads later
      await s.tx
        .update(browserJobs)
        .set({ state: "failed", errorCode: "cancelled", errorStage: "before_submit", errorMessage: "The browser closed while it was reading.", finishedAt: now })
        .where(and(eq(browserJobs.id, j.id), eq(browserJobs.state, "sent")));
    else await s.tx.update(browserJobs).set({ state: "pending", deviceId: null, sentAt: null }).where(and(eq(browserJobs.id, j.id), eq(browserJobs.state, "sent")));
  }
  return held.length;
}

/** (R4) Approved replies no browser took in time end as expired (returned: the engine tells the comment). Runs before
 *  `expireJobs`. */
export function expireReplies(s: SystemTx, now: Date): Promise<JobRow[]> {
  return s.tx
    .update(browserJobs)
    .set({ state: "expired", finishedAt: now })
    .where(and(eq(browserJobs.kind, "postReply"), eq(browserJobs.state, "pending"), lt(browserJobs.expiresAt, now)))
    .returning();
}

/** Pending jobs past their deadline end as expired (no browser took them in time). */
export async function expireJobs(s: SystemTx, now: Date): Promise<number> {
  const rows = await s.tx
    .update(browserJobs)
    .set({ state: "expired", finishedAt: now })
    .where(and(eq(browserJobs.state, "pending"), lt(browserJobs.expiresAt, now)))
    .returning({ id: browserJobs.id });
  return rows.length;
}

/** (R1) Trend reads a browser took long ago and never answered end as a timeout (nothing waits on them, so without
 *  this the planner would wait for ever). */
export async function timeoutTrendReads(s: SystemTx, sentBefore: Date, now: Date): Promise<number> {
  const rows = await s.tx
    .update(browserJobs)
    .set({ state: "failed", errorCode: "timeout", errorStage: "before_submit", errorMessage: "The browser didn't finish reading in time.", finishedAt: now })
    .where(and(inArray(browserJobs.kind, ["readTrends", "readInsights", "readComments"]), eq(browserJobs.state, "sent"), lt(browserJobs.sentAt, sentBefore)))
    .returning({ id: browserJobs.id });
  return rows.length;
}

/** (R4) Replies a browser took long ago and never answered end as a timeout AFTER the button (the reply may be on the
 *  page: the comment helper looks with a `check` job before any second try). Returns them (the engine updates each
 *  comment). */
export function timeoutReplies(s: SystemTx, sentBefore: Date, now: Date): Promise<JobRow[]> {
  return s.tx
    .update(browserJobs)
    .set({ state: "failed", errorCode: "timeout", errorStage: "after_submit", errorMessage: "The browser didn't answer in time after typing the reply.", finishedAt: now })
    .where(and(eq(browserJobs.kind, "postReply"), eq(browserJobs.state, "sent"), lt(browserJobs.sentAt, sentBefore)))
    .returning();
}

/** Devices whose sockets were left marked connected by a stopped API (their last message is older than `before`). */
export async function markStale(s: SystemTx, before: Date): Promise<number> {
  const rows = await s.tx
    .update(browserDevices)
    .set({ connected: false })
    .where(and(eq(browserDevices.connected, true), or(isNull(browserDevices.lastSeenAt), lt(browserDevices.lastSeenAt, before))))
    .returning({ id: browserDevices.id });
  return rows.length;
}
