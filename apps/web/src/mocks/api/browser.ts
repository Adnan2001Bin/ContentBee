/* (X1) The browser route in the demo: the same functions as the real API (Settings → Accounts), with a fake extension
   that "pairs" a couple of seconds after a code is shown, lists the workspace's Pages and accounts, and can be paused
   or disconnected. Nothing here touches a real browser or platform. */
import type { BrowserStatus } from "@contentbee/shared/contract";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { formatPairCode, PAIR_ALPHABET, PAIR_CODE_MINUTES } from "@contentbee/shared/rules/browser-protocol";
import { browserPlatforms } from "@contentbee/shared/rules/browser-route";
import { instantToWallTime } from "@contentbee/shared/rules/format";
import type { SocialAccount } from "@contentbee/shared/types";
import { addAudit, getDb, me, nextId, nowWall } from "../state";
import { mockSettings } from "../system";
import { ApiError, read, write } from "./core";

/** The fake extension pairs this long (real time) after the code is shown. */
export const MOCK_PAIR_DELAY_MS = 2500;
const DEMO_DEVICE = "Chrome on this computer";

export type MockBrowser = {
  setting: "api" | "browser" | null;
  ackAt: string | null;
  paused: boolean;
  code: { code: string; at: number } | null;
  devices: { id: string; name: string; pairedAt: string; lastSeenAt: string; online: boolean; accountsAt: string | null }[];
  linked: string[];
  jobs: BrowserStatus["jobs"];
};

function state(): MockBrowser {
  const db = getDb() as ReturnType<typeof getDb> & { browser?: MockBrowser };
  db.browser ??= { setting: null, ackAt: null, paused: false, code: null, devices: [], linked: [], jobs: [] };
  return db.browser;
}

/** The fake extension's "scan": one Page or account per browser platform, named after the workspace. */
function found(): { platform: PlatformId; id: string; name: string; handle: string }[] {
  const db = getDb();
  return browserPlatforms().map((p) => {
    const acc = db.accounts.find((a) => a.platform === p);
    return { platform: p, id: `demo-${p}`, name: acc?.name ?? db.workspace.name, handle: acc?.handle ?? "" };
  });
}

/** The fake extension: a pending code turns into a paired browser after a short wait. */
function tick() {
  const b = state();
  if (b.code && Date.now() - b.code.at >= MOCK_PAIR_DELAY_MS) {
    b.code = null;
    const at = nowWall();
    b.devices.push({ id: nextId("dev"), name: DEMO_DEVICE, pairedAt: at, lastSeenAt: at, online: true, accountsAt: at });
    b.jobs.unshift({ id: nextId("bj"), kind: "listAccounts", platform: null, state: "done", errorCode: null, at });
    addAudit(DEMO_DEVICE, "system", `Connected a browser: ${DEMO_DEVICE} (chrome, extension 1.0.0)`);
  }
}

function view(): BrowserStatus {
  tick();
  const b = state();
  const db = getDb();
  const route = b.setting ?? "api";
  const devices = b.devices.map((d) => ({ id: d.id, name: d.name, browser: "chrome", extVersion: "1.0.0", online: d.online, outdated: false, lastSeenAt: d.lastSeenAt, pairedAt: d.pairedAt, loggedIn: { facebook: true, instagram: true }, accountsAt: d.accountsAt }));
  const online = devices.some((d) => d.online);
  // (AD2) staff can switch posting from customers' browsers off
  const off = !mockSettings().switches.browser_posting;
  return {
    route,
    setting: b.setting,
    defaultRoute: "api",
    ackAt: b.ackAt,
    paused: b.paused,
    switchedOff: off,
    minVersion: "1.0.0",
    dailyCap: 3,
    platforms: browserPlatforms(),
    devices,
    candidates: devices.length ? found().map((c) => ({ ...c, avatarUrl: null, deviceIds: devices.map((d) => d.id), linked: b.linked.includes(`${c.platform}:${c.id}`) })) : [],
    health: browserPlatforms().map((p) => {
      const acc = db.accounts.find((a) => a.platform === p);
      const state: BrowserStatus["health"][number]["state"] = !acc ? "noAccount" : off ? "off" : b.paused ? "paused" : !online ? "noBrowser" : "ok";
      return { platform: p, accountId: acc?.id ?? null, state };
    }),
    jobs: b.jobs.slice(0, 10),
  };
}

export const browserApi = {
  status: () => read("page", view, view),
  setRoute: (input: { route: "api" | "browser" | null; understood?: boolean }) =>
    write(() => {
      const b = state();
      if (input.route === "browser" && !b.ackAt && !input.understood) throw new ApiError("Read the notice and tick “I understand” first.", "invalid");
      if (input.understood && !b.ackAt) {
        b.ackAt = nowWall();
        addAudit(me().name, "web", "Accepted the risks of posting from the browser");
      }
      b.setting = input.route;
      addAudit(me().name, "web", `Publishing route: ${input.route === "browser" ? "your browser (ContentBee extension)" : input.route === "api" ? "official connection" : "ContentBee's default (api)"}`);
      return view();
    }),
  pairCode: () =>
    write(() => {
      const b = state();
      if (!b.ackAt) throw new ApiError("Read the notice about posting from your browser and tick “I understand” first.", "invalid");
      let raw = "";
      for (let i = 0; i < 8; i++) raw += PAIR_ALPHABET[Math.floor(Math.random() * PAIR_ALPHABET.length)];
      b.code = { code: raw, at: Date.now() };
      addAudit(me().name, "web", "Showed a code to connect a browser");
      return { code: formatPairCode(raw), expiresAt: instantToWallTime(new Date(getDb().nowMs + PAIR_CODE_MINUTES * 60_000), getDb().workspace.region.timezone) };
    }),
  disconnect: (id: string) =>
    write(() => {
      const b = state();
      const d = b.devices.find((x) => x.id === id);
      if (!d) throw new ApiError("That browser is already disconnected.", "not_found");
      b.devices = b.devices.filter((x) => x.id !== id);
      addAudit(me().name, "web", `Disconnected a browser: ${d.name}`);
      return { id };
    }),
  pause: (paused: boolean) =>
    write(() => {
      state().paused = paused;
      addAudit(me().name, "web", paused ? "Paused browser posting" : "Resumed browser posting");
      return view();
    }),
  scan: () =>
    write(() => {
      const b = state();
      const on = b.devices.filter((d) => d.online);
      if (!on.length) throw new ApiError("No browser with the ContentBee extension is online. Open Chrome or Brave with the extension, then try again.", "invalid");
      const at = nowWall();
      for (const d of on) d.accountsAt = at;
      b.jobs.unshift({ id: nextId("bj"), kind: "listAccounts", platform: null, state: "done", errorCode: null, at });
      addAudit(me().name, "web", "Asked the browser for its Pages and accounts");
      return { started: on.length };
    }),
  link: (input: { platform: PlatformId; externalId: string }) =>
    write((): SocialAccount & { back: string[] } => {
      const b = state();
      const db = getDb();
      const c = found().find((x) => x.platform === input.platform && x.id === input.externalId);
      if (!c || !b.devices.length) throw new ApiError("Your browser didn't list that account. Look again, then pick it.", "not_found");
      const m = registry.manifest(input.platform);
      const old = db.accounts.find((a) => a.platform === input.platform);
      const acc: SocialAccount = { id: old?.id ?? nextId("acc"), platform: input.platform, name: c.name, handle: c.handle, accountType: m.accountLabel, followers: old?.followers ?? 0, health: "connected", tokenExpiresAt: old?.tokenExpiresAt ?? nowWall(), lastPostAt: old?.lastPostAt ?? null, link: "browser", avatarUrl: null };
      db.accounts = [...db.accounts.filter((a) => a.platform !== input.platform), acc];
      b.linked = [...b.linked.filter((k) => !k.startsWith(`${input.platform}:`)), `${input.platform}:${c.id}`];
      addAudit(me().name, "web", `Linked ${m.name} through the browser: ${c.name}`);
      return { ...acc, back: [] };
    }),
};
