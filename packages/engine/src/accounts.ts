/* Connecting accounts through the official login (api.md §2.7, security.md §6). B7 runs it against the mock adapter;
   B8 swaps in the Meta adapters. The login state is stored hashed and used once; the accounts the platform returns
   (with their tokens) are kept encrypted in a pending connection for 15 minutes until the owner picks one; the picked
   account's token is encrypted again, bound to that account. The browser never sees a token. */
import { createHash } from "node:crypto";
import { accountsRepo } from "@contentbee/db";
import { registry } from "@contentbee/shared/platforms/registry";
import type { AccountType, ConnectedAccount, PlatformId } from "@contentbee/shared/platforms/types";
import { accountAad, open, openJson, pendingAad, seal, sealJson } from "./crypto";
import type { Engine, Here } from "./deps";
import { holdQueued, releaseOnHold, type Outbox } from "./publish";

export const CONNECT_MS = 15 * 60_000;

export class EngineError extends Error {
  constructor(
    readonly code: "invalid" | "not_found" | "permission_denied" | "conflict",
    message: string,
  ) {
    super(message);
    this.name = "EngineError";
  }
}

const hashState = (state: string) => createHash("sha256").update(state).digest("hex");
const nameOf = (p: string) => (registry.has(p) ? registry.manifest(p).name : p);

/** An account as the picker shows it (no tokens). */
export type Candidate = Omit<ConnectedAccount, "secret"> & { pendingId: string };

export async function startConnect(e: Engine, h: Here, platform: PlatformId, memberId: string): Promise<{ redirectUrl: string; state: string }> {
  const m = registry.manifest(platform);
  if (m.status !== "enabled" && m.status !== "beta") throw new EngineError("invalid", `${m.name} is coming soon.`);
  const res = await e.adapters.get(platform).connect(h.s.workspaceId);
  await accountsRepo.addState(h.s, { stateHash: hashState(res.state), platform, memberId, expiresAt: new Date(h.now.getTime() + CONNECT_MS) });
  return res;
}

export async function completeConnect(e: Engine, h: Here, platform: PlatformId, state: string, code: string): Promise<Candidate[]> {
  const stateHash = hashState(state);
  const taken = await accountsRepo.takeState(h.s, stateHash, platform, h.now);
  if (!taken) throw new EngineError("invalid", "This login link has expired. Please try connecting again.");
  let accounts: ConnectedAccount[];
  try {
    accounts = await e.adapters.get(platform).handleCallback(code, state);
  } catch (err) {
    if ((err as Error).name === "PermissionDeniedError") throw new EngineError("permission_denied", `You didn't allow ContentBee to post on ${nameOf(platform)}. Nothing was connected.`);
    throw new EngineError("invalid", "The login didn't finish. Please try connecting again.");
  }
  const sealed = sealJson(e.tokenKeys, accounts, pendingAad(h.s.workspaceId, stateHash));
  const pendingId = await accountsRepo.addPending(h.s, { platform, memberId: taken.memberId, stateHash, sealed, expiresAt: new Date(h.now.getTime() + CONNECT_MS) });
  return accounts.map(({ secret: _secret, ...a }) => ({ ...a, pendingId }));
}

/** Saves the picked account; on-hold posts for the platform go back on the schedule (`back` = their titles). */
export async function addAccount(e: Engine, h: Here, input: { platform: PlatformId; pendingId: string; externalId: string }, memberId: string, out: Outbox) {
  const sealed = await accountsRepo.takePending(h.s, input.pendingId, input.platform, h.now);
  if (!sealed) throw new EngineError("not_found", "This login has expired. Please connect again.");
  const candidates = openJson<ConnectedAccount[]>(e.tokenKeys, sealed, pendingAad(h.s.workspaceId, sealed.stateHash));
  const pick = candidates.find((c) => c.id === input.externalId);
  if (!pick) throw new EngineError("not_found", "That account isn't in this login any more. Please connect again.");
  const aad = accountAad(h.s.workspaceId, input.platform, pick.id);
  const account = await accountsRepo.upsert(
    h.s,
    {
      platform: input.platform,
      externalId: pick.id,
      name: pick.name,
      handle: pick.handle,
      accountType: registry.manifest(input.platform).accountLabel,
      followers: pick.followers,
      tokenExpiresAt: pick.token.expiresAt ? new Date(pick.token.expiresAt) : null,
      scopes: registry.manifest(input.platform).oauth.scopes,
      connectedBy: memberId,
      access: pick.secret?.access ? seal(e.tokenKeys, pick.secret.access, aad) : null,
      refresh: pick.secret?.refresh ? seal(e.tokenKeys, pick.secret.refresh, aad) : null,
    },
    h.now,
  );
  const back = await releaseOnHold(h, input.platform, out);
  out.events.push({ type: "account.updated", accountId: account.id });
  return { account, back };
}

function asConnected(e: Engine, a: accountsRepo.AccountView, secret: string | null): ConnectedAccount {
  return {
    id: a.externalId,
    platform: a.platform as PlatformId,
    name: a.name,
    handle: a.handle,
    accountType: (registry.has(a.platform) ? registry.manifest(a.platform).accountTypes[0] : "page") as AccountType,
    followers: a.followers,
    token: { state: a.status === "connected" ? "ok" : "expired", expiresAt: a.tokenExpiresAt?.toISOString() ?? null },
    ...(secret ? { secret: { access: secret } } : {}),
  };
}

async function secretOf(e: Engine, h: Here, a: accountsRepo.AccountView): Promise<string | null> {
  const s = await accountsRepo.secrets(h.s, a.id);
  if (!s?.access) return null;
  try {
    return open(e.tokenKeys, s.access, accountAad(h.s.workspaceId, a.platform, a.externalId));
  } catch {
    return null; // a key that is gone: the owner must reconnect
  }
}

/** Disconnect: revoke at the platform where it can (a failure there never blocks it), forget the tokens, and put
 *  queued jobs for the platform on hold. */
export async function disconnectAccount(e: Engine, h: Here, id: string, out: Outbox) {
  const acc = await accountsRepo.get(h.s, id);
  if (!acc) throw new EngineError("not_found", "That account is already disconnected.");
  await e.adapters
    .get(acc.platform)
    .disconnect(asConnected(e, acc, await secretOf(e, h, acc)))
    .catch((err) => e.log.warn({ err, platform: acc.platform }, "revoke at the platform failed"));
  await accountsRepo.disconnect(h.s, id, h.now);
  await holdQueued(e, h, acc.platform, out);
  out.events.push({ type: "account.updated", accountId: id });
  return acc;
}

/** Refresh access without a new login (when the platform allows it). */
export async function refreshAccount(e: Engine, h: Here, id: string, out: Outbox) {
  const acc = await accountsRepo.get(h.s, id);
  if (!acc) throw new EngineError("not_found", "That account isn't connected.");
  const t = await e.adapters
    .get(acc.platform)
    .refresh(asConnected(e, acc, await secretOf(e, h, acc)))
    .catch(() => null);
  if (!t || t.state !== "ok") throw new EngineError("invalid", `${nameOf(acc.platform)} needs a new login. Use Reconnect.`);
  await accountsRepo.refreshed(h.s, id, t.expiresAt ? new Date(t.expiresAt) : null, h.now);
  const back = await releaseOnHold(h, acc.platform, out);
  out.events.push({ type: "account.updated", accountId: id });
  return { account: (await accountsRepo.get(h.s, id))!, back };
}
