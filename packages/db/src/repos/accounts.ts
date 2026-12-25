/* Connected social accounts, OAuth states and pending connections (B7; data-model.md §3.4). Tokens are stored only as
   ciphertext (the caller encrypts); nothing here returns them except `secrets`, which only the engine and the account
   service call when they talk to the platform. */
import { and, asc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { uuidv7 } from "@contentbee/config";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { workspacePlatforms } from "@contentbee/shared/rules/workspace-platforms";
import { accountMetricsDaily, oauthStates, pendingConnections, postMetrics, posts, postVersions, publishJobs, socialAccounts } from "../schema";
import type { ScopedTx } from "../scope";

export type AccountRow = typeof socialAccounts.$inferSelect;
/** An account without its token columns and the platform user id (what pages and logs may see). */
export type AccountView = Omit<AccountRow, "tokenCiphertext" | "tokenNonce" | "refreshCiphertext" | "refreshNonce" | "platformUserId">;
export type SealedToken = { ciphertext: Buffer; nonce: Buffer; keyId: string };

const view = {
  id: socialAccounts.id,
  workspaceId: socialAccounts.workspaceId,
  platform: socialAccounts.platform,
  externalId: socialAccounts.externalId,
  name: socialAccounts.name,
  handle: socialAccounts.handle,
  accountType: socialAccounts.accountType,
  followers: socialAccounts.followers,
  status: socialAccounts.status,
  tokenKeyId: socialAccounts.tokenKeyId,
  tokenExpiresAt: socialAccounts.tokenExpiresAt,
  scopes: socialAccounts.scopes,
  lastPostAt: socialAccounts.lastPostAt,
  lastCheckedAt: socialAccounts.lastCheckedAt,
  connectedBy: socialAccounts.connectedBy,
  link: socialAccounts.link,
  avatarUrl: socialAccounts.avatarUrl,
  disconnectedAt: socialAccounts.disconnectedAt,
  createdAt: socialAccounts.createdAt,
  updatedAt: socialAccounts.updatedAt,
};

const live = (s: ScopedTx) => and(eq(socialAccounts.workspaceId, s.workspaceId), isNull(socialAccounts.disconnectedAt));

/** Connected accounts (not disconnected), oldest first. */
export function list(s: ScopedTx): Promise<AccountView[]> {
  return s.tx.select(view).from(socialAccounts).where(live(s)).orderBy(asc(socialAccounts.createdAt), asc(socialAccounts.id));
}

export async function get(s: ScopedTx, id: string): Promise<AccountView | null> {
  const [row] = await s.tx.select(view).from(socialAccounts).where(and(live(s), eq(socialAccounts.id, id)));
  return row ?? null;
}

/** The connected account for a platform (one per platform per workspace). */
export async function forPlatform(s: ScopedTx, platform: string): Promise<AccountView | null> {
  const [row] = await s.tx.select(view).from(socialAccounts).where(and(live(s), eq(socialAccounts.platform, platform)));
  return row ?? null;
}

/** (LI1) The platforms this workspace works with: new posts, plans and defaults use these (rules/workspace-platforms.ts). */
export async function workPlatforms(s: ScopedTx): Promise<PlatformId[]> {
  return workspacePlatforms((await list(s)).map((a) => a.platform));
}

/** The encrypted tokens of an account, for the code that calls the platform. */
export async function secrets(s: ScopedTx, id: string): Promise<{ access: SealedToken | null; refresh: SealedToken | null } | null> {
  const [r] = await s.tx
    .select({ c: socialAccounts.tokenCiphertext, n: socialAccounts.tokenNonce, k: socialAccounts.tokenKeyId, rc: socialAccounts.refreshCiphertext, rn: socialAccounts.refreshNonce })
    .from(socialAccounts)
    .where(and(eq(socialAccounts.workspaceId, s.workspaceId), eq(socialAccounts.id, id)));
  if (!r) return null;
  return {
    access: r.c && r.n && r.k ? { ciphertext: r.c, nonce: r.n, keyId: r.k } : null,
    refresh: r.rc && r.rn && r.k ? { ciphertext: r.rc, nonce: r.rn, keyId: r.k } : null,
  };
}

export type AccountUpsert = {
  platform: string;
  externalId: string;
  name: string;
  handle: string;
  accountType: string;
  followers: number;
  tokenExpiresAt: Date | null;
  scopes: string[];
  connectedBy: string | null;
  /** The platform's id for the person who logged in (data-deletion callbacks). */
  platformUserId?: string | null;
  access: SealedToken | null;
  refresh: SealedToken | null;
  /** (X1) "browser": picked from the extension's list (no token). Default "oauth". */
  link?: "oauth" | "browser";
  avatarUrl?: string | null;
};

/** Saves a picked account. The same account again (same platform + external id) keeps its row (its jobs point at it);
 *  another account for the platform replaces the old one (disconnected first: one per platform). */
export async function upsert(s: ScopedTx, a: AccountUpsert, now: Date): Promise<AccountView> {
  const tokens = {
    tokenCiphertext: a.access?.ciphertext ?? null,
    tokenNonce: a.access?.nonce ?? null,
    tokenKeyId: a.access?.keyId ?? null,
    refreshCiphertext: a.refresh?.ciphertext ?? null,
    refreshNonce: a.refresh?.nonce ?? null,
  };
  const fields = { name: a.name, handle: a.handle, accountType: a.accountType, followers: a.followers, tokenExpiresAt: a.tokenExpiresAt, scopes: a.scopes, status: "connected", lastCheckedAt: now, platformUserId: a.platformUserId ?? null, link: a.link ?? "oauth", avatarUrl: a.avatarUrl ?? null, ...tokens };
  const current = await forPlatform(s, a.platform);
  if (current && current.externalId === a.externalId) {
    await s.tx.update(socialAccounts).set({ ...fields, updatedAt: now }).where(and(eq(socialAccounts.workspaceId, s.workspaceId), eq(socialAccounts.id, current.id)));
    return (await get(s, current.id))!;
  }
  if (current) await disconnect(s, current.id, now);
  const id = uuidv7();
  await s.tx.insert(socialAccounts).values({ id, workspaceId: s.workspaceId, platform: a.platform, externalId: a.externalId, connectedBy: a.connectedBy, ...fields });
  return (await get(s, id))!;
}

/** Marks an account disconnected and forgets its tokens. */
export async function disconnect(s: ScopedTx, id: string, now: Date): Promise<boolean> {
  const rows = await s.tx
    .update(socialAccounts)
    .set({ disconnectedAt: now, tokenCiphertext: null, tokenNonce: null, refreshCiphertext: null, refreshNonce: null, updatedAt: now })
    .where(and(live(s), eq(socialAccounts.id, id)))
    .returning({ id: socialAccounts.id });
  return rows.length > 0;
}

/** (B8) A platform data-deletion request: the account is disconnected, its tokens and the profile we copied are wiped,
 *  and the numbers we pulled from the platform for it are deleted. Posts and their texts are the workspace's own and
 *  stay. Returns false when there was nothing of it left. */
export async function forget(s: ScopedTx, id: string, now: Date): Promise<boolean> {
  const rows = await s.tx
    .update(socialAccounts)
    .set({
      disconnectedAt: sql`coalesce(${socialAccounts.disconnectedAt}, ${now})`,
      tokenCiphertext: null,
      tokenNonce: null,
      tokenKeyId: null,
      refreshCiphertext: null,
      refreshNonce: null,
      tokenExpiresAt: null,
      name: "Removed account",
      handle: "",
      followers: 0,
      platformUserId: null,
      updatedAt: now,
    })
    .where(and(eq(socialAccounts.workspaceId, s.workspaceId), eq(socialAccounts.id, id)))
    .returning({ platform: socialAccounts.platform });
  if (!rows.length) return false;
  const jobs = s.tx.select({ id: publishJobs.id }).from(publishJobs).where(and(eq(publishJobs.workspaceId, s.workspaceId), eq(publishJobs.socialAccountId, id)));
  await s.tx.delete(postMetrics).where(and(eq(postMetrics.workspaceId, s.workspaceId), inArray(postMetrics.jobId, jobs)));
  await s.tx.update(publishJobs).set({ firstResults: null }).where(and(eq(publishJobs.workspaceId, s.workspaceId), eq(publishJobs.socialAccountId, id)));
  await s.tx.delete(accountMetricsDaily).where(and(eq(accountMetricsDaily.workspaceId, s.workspaceId), eq(accountMetricsDaily.platform, rows[0].platform)));
  return true;
}

export async function setStatus(s: ScopedTx, id: string, status: "connected" | "needs_reconnect", now: Date): Promise<void> {
  await s.tx.update(socialAccounts).set({ status, lastCheckedAt: now, updatedAt: now }).where(and(eq(socialAccounts.workspaceId, s.workspaceId), eq(socialAccounts.id, id)));
}

/** After a token refresh: connected again, with the new end of access (and new tokens when the platform gave them). */
export async function refreshed(s: ScopedTx, id: string, expiresAt: Date | null, now: Date, access?: SealedToken | null): Promise<void> {
  await s.tx
    .update(socialAccounts)
    .set({ status: "connected", tokenExpiresAt: expiresAt, lastCheckedAt: now, updatedAt: now, ...(access ? { tokenCiphertext: access.ciphertext, tokenNonce: access.nonce, tokenKeyId: access.keyId } : {}) })
    .where(and(eq(socialAccounts.workspaceId, s.workspaceId), eq(socialAccounts.id, id)));
}

export async function touchLastPost(s: ScopedTx, id: string, at: Date): Promise<void> {
  await s.tx.update(socialAccounts).set({ lastPostAt: at }).where(and(eq(socialAccounts.workspaceId, s.workspaceId), eq(socialAccounts.id, id)));
}

/** Upcoming posts on a platform (approved, scheduled or on hold), soonest first: the ones a login is needed for. */
export function upcomingOn(s: ScopedTx, platform: string, statuses: string[]) {
  return s.tx
    .select({ id: posts.id, title: posts.title, status: posts.status, scheduledAt: posts.scheduledAt })
    .from(posts)
    .innerJoin(postVersions, and(eq(postVersions.workspaceId, posts.workspaceId), eq(postVersions.postId, posts.id), eq(postVersions.platform, platform)))
    .where(and(eq(posts.workspaceId, s.workspaceId), isNull(posts.deletedAt), inArray(posts.status, statuses)))
    .orderBy(asc(posts.scheduledAt), asc(posts.id));
}

/* ---------- official login: state and pending connection ---------- */

export async function addState(s: ScopedTx, row: { stateHash: string; platform: string; memberId: string; expiresAt: Date }): Promise<void> {
  await s.tx.insert(oauthStates).values({ ...row, workspaceId: s.workspaceId });
}

/** Uses up a login state: it must be this workspace's, for this platform, unused and not expired. Returns who started it. */
export async function takeState(s: ScopedTx, stateHash: string, platform: string, now: Date): Promise<{ memberId: string } | null> {
  const [row] = await s.tx
    .update(oauthStates)
    .set({ usedAt: now })
    .where(and(eq(oauthStates.workspaceId, s.workspaceId), eq(oauthStates.stateHash, stateHash), eq(oauthStates.platform, platform), isNull(oauthStates.usedAt), gt(oauthStates.expiresAt, now)))
    .returning({ memberId: oauthStates.memberId });
  return row ?? null;
}

export async function addPending(s: ScopedTx, row: { platform: string; memberId: string; stateHash: string; sealed: SealedToken; expiresAt: Date }): Promise<string> {
  const id = uuidv7();
  await s.tx.insert(pendingConnections).values({
    id,
    workspaceId: s.workspaceId,
    platform: row.platform,
    memberId: row.memberId,
    stateHash: row.stateHash,
    candidatesCiphertext: row.sealed.ciphertext,
    candidatesNonce: row.sealed.nonce,
    keyId: row.sealed.keyId,
    expiresAt: row.expiresAt,
  });
  return id;
}

/** Uses up a pending connection (one pick per login). */
export async function takePending(s: ScopedTx, id: string, platform: string, now: Date): Promise<(SealedToken & { stateHash: string }) | null> {
  const [row] = await s.tx
    .update(pendingConnections)
    .set({ usedAt: now })
    .where(and(eq(pendingConnections.workspaceId, s.workspaceId), eq(pendingConnections.id, id), eq(pendingConnections.platform, platform), isNull(pendingConnections.usedAt), gt(pendingConnections.expiresAt, now)))
    .returning({ ciphertext: pendingConnections.candidatesCiphertext, nonce: pendingConnections.candidatesNonce, keyId: pendingConnections.keyId, stateHash: pendingConnections.stateHash });
  return row ?? null;
}
