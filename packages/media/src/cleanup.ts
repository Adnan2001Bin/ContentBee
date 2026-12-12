/* Maintenance (jobs.md §6): deletes files nobody can use any more, objects first, then their rows, and expired public
   links. Runs from the worker on a timer (B7 moves it to the BullMQ maintenance queue). Safe to run twice at once:
   deleting an object or a row that is already gone is a no-op. */
import type { Clock } from "@contentbee/config";
import { systemRepo, withSystem, type Db } from "@contentbee/db";
import type { ObjectStore } from "./store";

const HOUR = 3600_000;
const DAY = 24 * HOUR;

/** How long each kind of garbage is kept before it is deleted. */
export const KEEP = { stale: DAY, rejected: 7 * DAY, removed: DAY, variants: 7 * DAY } as const;

export type CleanupResult = { files: number; objects: number; links: number };

export async function cleanupMedia(deps: { db: Db; store: ObjectStore; clock: Clock }, batch = 500): Promise<CleanupResult> {
  const now = deps.clock.now().getTime();
  const cut = { stale: new Date(now - KEEP.stale), rejected: new Date(now - KEEP.rejected), removed: new Date(now - KEEP.removed), variants: new Date(now - KEEP.variants) };
  const garbage = await withSystem(deps.db, (s) => systemRepo.mediaGarbage(s, cut, batch));
  // A pending upload's bytes live at its storage key; a processed file's raw upload is already gone.
  const keys = [...new Set(garbage.flatMap((g) => [g.storageKey, g.storageKey.replace(/\/media\/([^/.]+)\.[a-z0-9]+$/, "/upload/$1")]))];
  await deps.store.delete(keys);
  const files = await withSystem(deps.db, (s) => systemRepo.deleteMedia(s, garbage));
  const links = await withSystem(deps.db, (s) => systemRepo.deleteExpiredLinks(s, new Date(now)));
  return { files, objects: keys.length, links };
}
