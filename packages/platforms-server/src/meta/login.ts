/* Facebook Login (manual flow, checked 2026-12-13), shared by the Facebook and Instagram plug-ins:
   1. the login dialog with our `state` (random, stored hashed and used once by the engine);
   2. the code → a short-lived user token → a long-lived user token (about 60 days), on the server only;
   3. the Pages the person manages, each with its own Page token (Page tokens from a long-lived user token don't
      expire; Meta can still end them, which a call then reports as error 190 → "reconnect").
   The tokens go back to the engine, which encrypts them at once; they are never logged. */
import { randomBytes } from "node:crypto";
import { OAUTH_DENIED_CODE, PermissionDeniedError } from "@contentbee/shared/platforms/errors";
import type { PlatformManifest, TokenStatus } from "@contentbee/shared/platforms/types";
import type { Graph } from "./graph";

export type MetaLoginConfig = {
  /** Where Meta sends the person back (must be listed in the app's Valid OAuth Redirect URIs). */
  redirectUri: (platform: string) => string;
  /** A Facebook Login for Business configuration id. When set, Meta takes the permissions from it (Meta recommends
   *  leaving `scope` out then). */
  configId?: string;
};

export type MetaPage = {
  id: string;
  name: string;
  access_token: string;
  tasks?: string[];
  followers_count?: number;
  fan_count?: number;
  username?: string;
  instagram_business_account?: { id: string; username?: string; name?: string; followers_count?: number };
};

export type MetaLogin = { userId: string; pages: MetaPage[] };

const PAGE_FIELDS = "id,name,access_token,tasks,followers_count,fan_count,username,instagram_business_account{id,username,name,followers_count}";

export function connectUrl(graph: Graph, cfg: MetaLoginConfig, manifest: PlatformManifest) {
  const state = randomBytes(32).toString("base64url");
  const redirectUrl = graph.dialogUrl({
    client_id: graph.appId,
    redirect_uri: cfg.redirectUri(manifest.id),
    state,
    response_type: "code",
    ...(cfg.configId ? { config_id: cfg.configId } : { scope: manifest.oauth.scopes.join(",") }),
  });
  return { redirectUrl, state };
}

/** Code → long-lived user token → the person's Pages. Refuses when the person said no, or unticked a permission
 *  this platform needs to post. */
export async function finishLogin(graph: Graph, cfg: MetaLoginConfig, manifest: PlatformManifest, code: string): Promise<MetaLogin> {
  if (!code || code === OAUTH_DENIED_CODE) throw new PermissionDeniedError(manifest.name);
  const short = await graph.exchange<{ access_token: string }>({ redirect_uri: cfg.redirectUri(manifest.id), code });
  const long = await graph.exchange<{ access_token: string }>({ grant_type: "fb_exchange_token", fb_exchange_token: short.access_token });
  const token = long.access_token;
  const perms = await graph.get<{ data: { permission: string; status: string }[] }>("me/permissions", {}, token);
  const granted = new Set(perms.data.filter((p) => p.status === "granted").map((p) => p.permission));
  if (manifest.oauth.scopes.some((s) => !granted.has(s))) throw new PermissionDeniedError(manifest.name);
  const me = await graph.get<{ id: string }>("me", { fields: "id" }, token);
  const pages: MetaPage[] = [];
  let after: string | undefined;
  for (let i = 0; i < 10; i++) {
    const res = await graph.get<{ data: MetaPage[]; paging?: { cursors?: { after?: string }; next?: string } }>("me/accounts", { fields: PAGE_FIELDS, limit: 100, after }, token);
    pages.push(...res.data);
    after = res.paging?.next ? res.paging.cursors?.after : undefined;
    if (!after) break;
  }
  return { userId: me.id, pages };
}

/** Is the stored token still good? (debug_token with the app's own token.) Page tokens have no end date (`expires_at`
 *  0), so `expiresAt` is null for them. */
export async function tokenStatus(graph: Graph, token: string | undefined): Promise<TokenStatus> {
  if (!token) return { state: "expired", expiresAt: null };
  const res = await graph.get<{ data: { is_valid: boolean; expires_at?: number } }>("debug_token", { input_token: token }, graph.appToken());
  const ends = res.data.expires_at ? new Date(res.data.expires_at * 1000).toISOString() : null;
  return { state: res.data.is_valid ? "ok" : "expired", expiresAt: ends };
}
