/* Small key-value storage: chrome.storage.local in the extension, a Map in unit tests. Everything the extension keeps
   lives here (the device token, the finished job keys, the daily counts, the popup's state). */
export interface KV {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
}

export class MemoryKV implements KV {
  readonly data = new Map<string, unknown>();
  async get<T>(key: string) {
    const v = this.data.get(key);
    return v === undefined ? undefined : (structuredClone(v) as T);
  }
  async set(key: string, value: unknown) {
    this.data.set(key, structuredClone(value));
  }
  async remove(key: string) {
    this.data.delete(key);
  }
}

export const chromeKV: KV = {
  async get<T>(key: string) {
    const r = await chrome.storage.local.get(key);
    return r[key] as T | undefined;
  },
  async set(key, value) {
    await chrome.storage.local.set({ [key]: value });
  },
  async remove(key) {
    await chrome.storage.local.remove(key);
  },
};

/** Storage keys (one place, so the popup and the service worker agree). */
export const K = {
  token: "cb.token",
  deviceId: "cb.deviceId",
  status: "cb.status",
  updateMin: "cb.updateMin",
  workspaces: "cb.workspaces",
  dailyCap: "cb.dailyCap",
  serverPaused: "cb.serverPaused",
  paused: "cb.paused",
  accounts: "cb.accounts",
  log: "cb.log",
  done: "cb.done",
  counts: "cb.counts",
  dev: "cb.dev",
  /** (R1, R2 fix) Pages read (trends + insights) per budget day per platform ({ byDay: { [day]: { [platform]: n } } }); the day is the workspace day the job names. */
  trendPages: "cb.trendPages",
  /** (R2 fix) Pages read per platform per local day of THIS browser: the hard safety cap (TREND_HARD.dailyPages). */
  trendHard: "cb.trendHard",
  /** (R1) Platforms where trend reading stopped in this browser ({ [platform]: { code, at } }) until ContentBee says
   *  the owner resumed (a job's resumedAt later than the stop). */
  trendStop: "cb.trendStop",
} as const;

export type Status = "unpaired" | "connecting" | "online" | "offline" | "update" | "revoked";
export type LogEntry = { kind: string; platform: string | null; at: string; ok: boolean; code?: string; note?: string };
export type DevSettings = { fastPace?: boolean; betweenJobsMs?: number; windowMode?: "window" | "tab"; /** Dev builds only: act as if debugger mode couldn't attach (tests). */ noDebugger?: boolean; /** Dev builds only: no real mouse clicks (tests the fallback). */ noTrustedClick?: boolean };
