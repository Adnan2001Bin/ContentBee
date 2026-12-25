/* (LI1) Which platforms a workspace works with. Most platforms belong to every workspace from the start (the app plans
   for them before they are connected). A platform its manifest marks `optIn` is for some businesses only: it joins once
   the workspace has an account there, so a shop that never connects it sees no posts, filters or settings for it.
   Pure; the lists come from the registry and nothing here names a platform. */
import { registry } from "../platforms/registry";
import type { PlatformId, PlatformManifest } from "../platforms/types";

type Item = Pick<PlatformManifest, "id" | "optIn">;

/** The platforms new posts, plans, campaigns and settings use, in display order. `connected`: the platforms the
 *  workspace has an account on (one that needs a new login still counts). A workspace whose only accounts are on opt-in
 *  platforms works with those alone: nothing is planned for platforms it doesn't use. */
export function workspacePlatforms(connected: readonly string[], enabled: readonly Item[] = registry.enabled()): PlatformId[] {
  const has = (m: Item) => connected.includes(m.id);
  const joined = enabled.filter((m) => m.optIn && has(m));
  const onlyJoined = joined.length > 0 && !enabled.some((m) => !m.optIn && has(m));
  return (onlyJoined ? joined : enabled.filter((m) => !m.optIn || has(m))).map((m) => m.id);
}

/** The platforms a list of the workspace's data needs (filters, legends, charts): the ones it works with, and every
 *  other one its data still has (posts made before an account was disconnected). */
export function platformsInUse(connected: readonly string[], seen: readonly string[], enabled: readonly Item[] = registry.enabled()): PlatformId[] {
  const works = workspacePlatforms(connected, enabled);
  return enabled.filter((m) => works.includes(m.id) || seen.includes(m.id)).map((m) => m.id);
}
