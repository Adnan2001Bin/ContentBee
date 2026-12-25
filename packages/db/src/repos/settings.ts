/* (AD2) Product-wide settings staff change in the admin area: one JSON value per key in `admin_settings`, turned into
   the settings in force by shared/rules/system-settings.ts (a missing or broken value = the code default). Everyone may
   read them (cb_app too); only the admin services write them (cb_system). `settingsReader` is for code that asks often
   or can't wait: a small copy in memory, read again every few seconds. */
import { TRIAL, type TrialSettings } from "@contentbee/shared/rules/billing";
import { DEFAULT_SETTINGS, settingsFrom, trialFrom, type SettingKey, type SystemSettings } from "@contentbee/shared/rules/system-settings";
import { eq } from "drizzle-orm";
import type { Db } from "../client";
import { adminSettings } from "../schema";
import { withSystem, type ScopedTx, type SystemTx } from "../scope";

/** The settings in force. */
export async function load(s: ScopedTx | SystemTx): Promise<SystemSettings> {
  return settingsFrom(await s.tx.select({ key: adminSettings.key, value: adminSettings.value }).from(adminSettings));
}

/** The free trial's settings in force (length, limits, the hidden AI cap, reminders). */
export async function trial(s: ScopedTx | SystemTx): Promise<TrialSettings> {
  const [r] = await s.tx.select({ value: adminSettings.value }).from(adminSettings).where(eq(adminSettings.key, "trial" satisfies SettingKey));
  return r ? trialFrom(r.value) : TRIAL;
}

/** When a setting was last changed (null: never, the code default is in force). */
export async function changedAt(s: SystemTx, key: SettingKey): Promise<Date | null> {
  const [r] = await s.tx.select({ at: adminSettings.updatedAt }).from(adminSettings).where(eq(adminSettings.key, key));
  return r?.at ?? null;
}

export async function put(s: SystemTx, key: SettingKey, value: unknown, by: string | null, now: Date): Promise<void> {
  await s.tx
    .insert(adminSettings)
    .values({ key, value, updatedAt: now, updatedBy: by })
    .onConflictDoUpdate({ target: adminSettings.key, set: { value, updatedAt: now, updatedBy: by } });
}

/** Back to the code default. */
export async function clear(s: SystemTx, key: SettingKey): Promise<boolean> {
  return (await s.tx.delete(adminSettings).where(eq(adminSettings.key, key)).returning({ key: adminSettings.key })).length > 0;
}

/* ---------- a copy in memory ---------- */

export type SettingsReader = {
  /** The last settings read, without waiting (the code defaults before the first read). */
  current(): SystemSettings;
  /** The settings, read again when the copy is older than `ttlMs`. When the database can't be reached: the last ones. */
  get(): Promise<SystemSettings>;
  /** Reads them now (this process just changed them). */
  refresh(): Promise<SystemSettings>;
  /** Reads them now and then every `ttlMs`, so `current()` is never older (a long-running process). */
  start(): Promise<void>;
  stop(): void;
};

export const SETTINGS_TTL_MS = 15_000;

export function settingsReader(db: Db, opts: { ttlMs?: number; now?: () => number; onError?: (err: unknown) => void } = {}): SettingsReader {
  const ttl = opts.ttlMs ?? SETTINGS_TTL_MS;
  const now = opts.now ?? Date.now;
  let copy = DEFAULT_SETTINGS;
  let readAt = Number.NEGATIVE_INFINITY;
  let started = 0;
  let kept = 0;
  let running: Promise<SystemSettings> | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  const read = async () => {
    const mine = ++started;
    try {
      const next = await withSystem(db, load);
      // a slow read that started before a newer one never overwrites it
      if (mine > kept) {
        kept = mine;
        copy = next;
        readAt = now();
      }
    } catch (err) {
      opts.onError?.(err);
    }
    return copy;
  };
  const get = () => {
    if (now() - readAt < ttl) return Promise.resolve(copy);
    running ??= read().finally(() => (running = null));
    return running;
  };
  return {
    current: () => copy,
    get,
    refresh: read,
    start: async () => {
      await read();
      timer ??= setInterval(() => void read(), ttl);
      timer.unref?.();
    },
    stop: () => {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
