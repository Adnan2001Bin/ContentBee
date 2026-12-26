/* Connecting accounts through the official login (api.md §2.7, security.md §6). B7 runs it against the mock adapter;
   B8 swaps in the Meta adapters. The login state is stored hashed and used once; the accounts the platform returns
   (with their tokens) are kept encrypted in a pending connection for 15 minutes until the owner picks one; the picked
   account's token is encrypted again, bound to that account. The browser never sees a token. */
import { createHash } from "node:crypto";
import { accountsRepo, billingRepo, notificationsRepo, systemRepo, withSystem, withWorkspace } from "@contentbee/db";
import { BRAND } from "@contentbee/shared/brand";
import { trialRefusedText } from "@contentbee/shared/rules/billing";
import { registry } from "@contentbee/shared/platforms/registry";
import { browserOnly } from "@contentbee/shared/rules/browser-route";
import type { ConnectedAccount, PlatformId } from "@contentbee/shared/platforms/types";
import { connectedWithSecret } from "./connected";
import { accountAad, openJson, pendingAad, seal, sealJson } from "./crypto";
import { here, type Engine, type Here } from "./deps";
import { flush, holdQueued, outbox, releaseOnHold, type Outbox } from "./publish";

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
  // (LI1) no official login here: its accounts are linked from the ContentBee extension's list
  if (browserOnly(m)) throw new EngineError("invalid", `${m.name} connects through your own browser (Settings → Accounts).`);
  const res = await e.adapters.get(platform).connect(h.s.workspaceId);
  await accountsRepo.addState(h.s, { stateHash: hashState(res.state), platform, memberId, expiresAt: new Date(h.now.getTime() + CONNECT_MS) });
  return res;
}

export async function completeConnect(e: Engine, h: Here, platform: PlatformId, state: string, code: string): Promise<Candidate[]> {
  const stateHash = hashState(state);
  const taken = await accountsRepo.takeState(h.s, stateHash, platform, h.now);
  if (!taken) throw new EngineError("invalid", "This login link has expired. Please try connecting again.");
  const accounts = await platformLogin(e, platform, state, code);
  return savePending(e, h, platform, stateHash, taken.memberId, accounts);
}

/** The same, for the API: the state is used up in its own transaction first (so a refused or failed login can't be
 *  tried again with it), and the platform calls (the code exchange) run outside any database transaction. */
export async function completeConnectIn(e: Engine, workspaceId: string, platform: PlatformId, state: string, code: string): Promise<Candidate[]> {
  const stateHash = hashState(state);
  const taken = await withWorkspace(e.db, workspaceId, async (s) => accountsRepo.takeState(s, stateHash, platform, (await here(s, e)).now));
  if (!taken) throw new EngineError("invalid", "This login link has expired. Please try connecting again.");
  const accounts = await platformLogin(e, platform, state, code);
  return withWorkspace(e.db, workspaceId, async (s) => savePending(e, await here(s, e), platform, stateHash, taken.memberId, accounts));
}

async function platformLogin(e: Engine, platform: PlatformId, state: string, code: string): Promise<ConnectedAccount[]> {
  try {
    return await e.adapters.get(platform).handleCallback(code, state);
  } catch (err) {
    if ((err as Error).name === "PermissionDeniedError") throw new EngineError("permission_denied", `You didn't allow ${BRAND.name} to post on ${nameOf(platform)}. Nothing was connected.`);
    e.log.warn({ err: { name: (err as Error).name, message: (err as Error).message }, platform }, "platform login failed");
    throw new EngineError("invalid", "The login didn't finish. Please try connecting again.");
  }
}

async function savePending(e: Engine, h: Here, platform: PlatformId, stateHash: string, memberId: string, accounts: ConnectedAccount[]): Promise<Candidate[]> {
  const sealed = sealJson(e.tokenKeys, accounts, pendingAad(h.s.workspaceId, stateHash));
  const pendingId = await accountsRepo.addPending(h.s, { platform, memberId, stateHash, sealed, expiresAt: new Date(h.now.getTime() + CONNECT_MS) });
  return accounts.map(({ secret: _secret, ownerId: _owner, ...a }) => ({ ...a, pendingId }));
}

/** Saves the picked account; on-hold posts for the platform go back on the schedule (`back` = their titles). */
export async function addAccount(e: Engine, h: Here, input: { platform: PlatformId; pendingId: string; externalId: string }, memberId: string, out: Outbox) {
  const sealed = await accountsRepo.takePending(h.s, input.pendingId, input.platform, h.now);
  if (!sealed) throw new EngineError("not_found", "This login has expired. Please connect again.");
  const candidates = openJson<ConnectedAccount[]>(e.tokenKeys, sealed, pendingAad(h.s.workspaceId, sealed.stateHash));
  const pick = candidates.find((c) => c.id === input.externalId);
  if (!pick) throw new EngineError("not_found", "That account isn't in this login any more. Please connect again.");
  // (B11a) one free trial per Facebook Page (and per account on any platform)
  if (!(await billingRepo.claimAccountForTrial(h.s, input.platform, pick.id))) throw new EngineError("conflict", trialRefusedText("page"));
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
      platformUserId: pick.ownerId ?? null,
      access: pick.secret?.access ? seal(e.tokenKeys, pick.secret.access, aad) : null,
      refresh: pick.secret?.refresh ? seal(e.tokenKeys, pick.secret.refresh, aad) : null,
    },
    h.now,
  );
  const back = await releaseOnHold(h, input.platform, out);
  out.events.push({ type: "account.updated", accountId: account.id });
  return { account, back };
}

/** Disconnect: revoke at the platform where it can (a failure there never blocks it), forget the tokens, and put
 *  queued jobs for the platform on hold. */
export async function disconnectAccount(e: Engine, h: Here, id: string, out: Outbox) {
  const acc = await accountsRepo.get(h.s, id);
  if (!acc) throw new EngineError("not_found", "That account is already disconnected.");
  // (X1) an account linked through the browser has no token to revoke
  await (acc.link === "browser" ? Promise.resolve() : e.adapters.get(acc.platform).disconnect(await connectedWithSecret(e, h.s, acc, h.now)))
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
  // (X1) linked from the person's own browser: there is no access here that could end or be refreshed
  if (acc.link === "browser") throw new EngineError("invalid", `${nameOf(acc.platform)} is linked through your own browser, so there is nothing to refresh.`);
  const t = await e.adapters
    .get(acc.platform)
    .refresh(await connectedWithSecret(e, h.s, acc, h.now))
    .catch(() => null);
  if (!t || t.state !== "ok") throw new EngineError("invalid", `${nameOf(acc.platform)} needs a new login. Use Reconnect.`);
  await accountsRepo.refreshed(h.s, id, t.expiresAt ? new Date(t.expiresAt) : null, h.now);
  const back = await releaseOnHold(h, acc.platform, out);
  out.events.push({ type: "account.updated", accountId: id });
  return { account: (await accountsRepo.get(h.s, id))!, back };
}

/** (B8) A platform's data-deletion or deauthorize request for one of its users (security.md §7): every account that
 *  login connected, in every workspace, is disconnected and its tokens are wiped; for a deletion, the profile copy and
 *  the numbers we pulled are deleted too. Queued posts for it wait on hold, and the workspace is told. Returns how
 *  many accounts it touched. */
export async function forgetPlatformUser(e: Engine, platforms: string[], platformUserId: string, kind: "deletion" | "deauthorize"): Promise<number> {
  const refs = await withSystem(e.systemDb, (s) => systemRepo.accountsByPlatformUser(s, platforms, platformUserId));
  let n = 0;
  for (const ref of refs) {
    const out = outbox();
    await withWorkspace(e.db, ref.workspaceId, async (s) => {
      const h = await here(s, e);
      const acc = await accountsRepo.get(s, ref.accountId);
      if (acc) {
        await accountsRepo.disconnect(s, acc.id, h.now);
        await holdQueued(e, h, acc.platform, out);
        await notificationsRepo.add(s, { kind: "token_expiring", text: `${nameOf(acc.platform)} access was removed on ${nameOf(acc.platform)}. Connect it again to keep posting there.`, link: "/app/accounts", at: h.now });
        out.events.push({ type: "account.updated", accountId: acc.id }, { type: "notification.created" });
        out.notices.push({ kind: "reconnect", platform: acc.platform });
      }
      if (kind === "deletion") await accountsRepo.forget(s, ref.accountId, h.now);
      else await accountsRepo.disconnect(s, ref.accountId, h.now);
    });
    await flush(e, ref.workspaceId, out);
    n++;
  }
  return n;
}
