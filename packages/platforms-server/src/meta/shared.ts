/* Small helpers the two Meta plug-ins share. */
import type { ConnectedAccount, MediaRef, PlatformPost } from "@contentbee/shared/platforms/types";
import { GraphError } from "./graph";

/** The stored token, or a "token invalid" Graph error (the engine puts the account on hold: reconnect). */
export function tokenOf(a: ConnectedAccount | undefined): string {
  const t = a?.secret?.access;
  if (!t) throw new GraphError(401, 190, 467, null, "No stored access token for this account", null);
  return t;
}

/** Every file needs the public link the engine made in Prepare (Meta pulls files from a URL). */
export function needUrls(post: PlatformPost): Array<MediaRef & { url: string }> {
  return post.media.map((m, i) => {
    if (!m.url) throw new Error(`Media ${i + 1} of post ${post.id} has no public link`);
    return { ...m, url: m.url };
  });
}

/** Unix seconds to look back from for a post made by an earlier call (2 minutes of clock slack; 1 hour when unknown). */
export function sinceSeconds(calledAt: string | undefined, nowMs = Date.now()): number {
  const at = calledAt ? Date.parse(calledAt) : NaN;
  return Math.floor((Number.isFinite(at) ? at - 120_000 : nowMs - 3_600_000) / 1000);
}
