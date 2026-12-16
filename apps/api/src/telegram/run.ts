/* One queued Telegram update's run (A6 fix, telegram/queue.ts): handle.ts and chat.ts mark how far it got, so a retry
   never applies an action twice. Outside a queued run (nothing stored) the marks do nothing. */
import { AsyncLocalStorage } from "node:async_hooks";

export type UpdateRun = {
  updateId: number;
  /** How far an earlier try of this update got. */
  stage: string | null;
  /** Before anything changes (a caption, a time, a new post): a later try won't act again. */
  acting(): Promise<void>;
  /** The member's message is in the chat log (a later try doesn't log it twice). */
  heard(): Promise<void>;
};

export const runs = new AsyncLocalStorage<UpdateRun>();
export const currentRun = () => runs.getStore() ?? null;
/** Marks the run as acting (a no-op outside a queued run). */
export const beforeActing = () => currentRun()?.acting() ?? Promise.resolve();
/** The idempotency key for what this update creates (a new post), or none outside a queued run. */
export const runKey = () => {
  const r = currentRun();
  return r ? `telegram-update-${r.updateId}` : undefined;
};
