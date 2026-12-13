/* A stored account as an adapter gets it: the platform's own id, the token state, and (server only) the opened token. */
import { accountsRepo, type ScopedTx } from "@contentbee/db";
import { registry } from "@contentbee/shared/platforms/registry";
import type { AccountType, ConnectedAccount, PlatformId } from "@contentbee/shared/platforms/types";
import { accountCanPost } from "@contentbee/shared/rules/publishing";
import { accountAad, open } from "./crypto";
import type { Engine } from "./deps";

export function asConnected(a: accountsRepo.AccountView, now: Date, secret: string | null): ConnectedAccount {
  const ends = a.tokenExpiresAt?.getTime() ?? null;
  return {
    id: a.externalId,
    platform: a.platform as PlatformId,
    name: a.name,
    handle: a.handle,
    accountType: (registry.has(a.platform) ? registry.manifest(a.platform).accountTypes[0] : "page") as AccountType,
    followers: a.followers,
    token: { state: accountCanPost(a.status, ends, now.getTime()) ? "ok" : "expired", expiresAt: a.tokenExpiresAt?.toISOString() ?? null },
    ...(secret ? { secret: { access: secret } } : {}),
  };
}

/** The account's opened access token (null when there is none, or its key is gone: the owner must reconnect). */
export async function secretOf(e: Pick<Engine, "tokenKeys">, s: ScopedTx, a: accountsRepo.AccountView): Promise<string | null> {
  const sealed = await accountsRepo.secrets(s, a.id);
  if (!sealed?.access) return null;
  try {
    return open(e.tokenKeys, sealed.access, accountAad(s.workspaceId, a.platform, a.externalId));
  } catch {
    return null;
  }
}

export async function connectedWithSecret(e: Pick<Engine, "tokenKeys">, s: ScopedTx, a: accountsRepo.AccountView, now: Date): Promise<ConnectedAccount> {
  return asConnected(a, now, await secretOf(e, s, a));
}
