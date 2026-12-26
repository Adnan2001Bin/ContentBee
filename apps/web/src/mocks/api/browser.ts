/* (X1) The browser route in the demo: the same functions as the real API (Settings → Accounts), with a fake extension
   that "pairs" a couple of seconds after a code is shown, lists the workspace's Pages and accounts, and can be paused
   or disconnected. (LI1) A platform is listed only after the notice that covers it was accepted, and one with a notice of
   its own after someone asked to look there, like the real API. Nothing here touches a real browser or platform. */
import { BRAND } from "@contentbee/shared/brand";
import type { BrowserStatus } from "@contentbee/shared/contract";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { formatPairCode, PAIR_ALPHABET, PAIR_CODE_MINUTES } from "@contentbee/shared/rules/browser-protocol";
import { accountLabelFor, browserPlatforms, mayLookAt, needsNotice, noticeAccepted } from "@contentbee/shared/rules/browser-route";
import { instantToWallTime } from "@contentbee/shared/rules/format";
import type { SocialAccount } from "@contentbee/shared/types";
import { addAudit, getDb, me, nextId, nowWall } from "../state";
import { mockSettings } from "../system";
import { ApiError, read, write } from "./core";

/** The fake extension pairs this long (real time) after the code is shown. */
export const MOCK_PAIR_DELAY_MS = 2500;
/** A look on one platform (the connect dialog) takes this long (real time). */
export const MOCK_LOOK_MS = 1200;
const DEMO_DEVICE = "Chrome on this computer";
const MOCK_EXTENSION = "1.0.26";

export type MockBrowser = {
  setting: "api" | "browser" | null;
  ackAt: string | null;
  paused: boolean;
  code: { code: string; at: number } | null;
  devices: { id: string; name: string; pairedAt: string; lastSeenAt: string; online: boolean; accountsAt: string | null }[];
  linked: string[];
  jobs: BrowserStatus["jobs"];
  /** (LI1) Platform → when its own notice was accepted (wall time). */
  notices: Record<string, string>;
  /** (LI1) The platforms with their own notice someone asked to look on. */
  looked: PlatformId[];
  /** (LI1) A look that is still running (real time it began). */
  look: { platform: PlatformId; at: number; jobId: string } | null;
};

function state(): MockBrowser {
  const db = getDb() as ReturnType<typeof getDb> & { browser?: MockBrowser };
  db.browser ??= { setting: null, ackAt: null, paused: false, code: null, devices: [], linked: [], jobs: [], notices: {}, looked: [], look: null };
  // a demo saved before these existed
  db.browser.notices ??= {};
  db.browser.looked ??= [];
  db.browser.look ??= null;
  return db.browser;
}

const pname = (p: PlatformId) => registry.manifest(p).name;
const noticeFirst = (p?: PlatformId) => new ApiError(`Read the notice about ${p && needsNotice(p) ? pname(p) : "posting from your browser"} and tick “I understand” first.`, "invalid");
/** (LI1) The notices this workspace accepted and the platforms it has an account on (the shared rules decide with them). */
const rights = () => ({ browserAckAt: state().ackAt, platformNotices: state().notices, connected: getDb().accounts.map((a) => a.platform) as string[] });
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** The fake extension's "scan": one Page or account per browser platform, named after the workspace. (LI1) Where a
 *  business may post as more than one kind of account, one of each (a person's own is named after the member). */
type Found = Pick<BrowserStatus["candidates"][number], "platform" | "id" | "name" | "handle"> & { accountType: "page" | "profile" | null };
function found(): Found[] {
  const db = getDb();
  return browserPlatforms().flatMap((p): Found[] => {
    if (registry.manifest(p).accountLabels)
      return (["page", "profile"] as const).map((type) => {
        const name = type === "profile" ? me().name : db.workspace.name;
        return { platform: p, id: `demo-${p}-${type}`, name, handle: slug(name), accountType: type };
      });
    const acc = db.accounts.find((a) => a.platform === p);
    return [{ platform: p, id: `demo-${p}`, name: acc?.name ?? db.workspace.name, handle: acc?.handle ?? "", accountType: null }];
  });
}
/** Where the fake extension has looked: after the notice that covers a platform; one with its own notice when asked to. */
const seen = (p: PlatformId) => noticeAccepted(p, rights()) && (!needsNotice(p) || state().looked.includes(p));
const listed = () => found().filter((c) => seen(c.platform));

/** The fake extension: a pending code turns into a paired browser after a short wait. */
function tick() {
  const b = state();
  if (b.code && Date.now() - b.code.at >= MOCK_PAIR_DELAY_MS) {
    b.code = null;
    const at = nowWall();
    b.devices.push({ id: nextId("dev"), name: DEMO_DEVICE, pairedAt: at, lastSeenAt: at, online: true, accountsAt: at });
    b.jobs.unshift({ id: nextId("bj"), kind: "listAccounts", platform: null, state: "done", errorCode: null, at });
    addAudit(DEMO_DEVICE, "system", `Connected a browser: ${DEMO_DEVICE} (chrome, extension ${MOCK_EXTENSION})`);
  }
  if (b.look && Date.now() - b.look.at >= MOCK_LOOK_MS) {
    const { platform, jobId } = b.look;
    b.look = null;
    b.jobs = b.jobs.map((j) => (j.id === jobId ? { ...j, state: "done" } : j));
    if (!b.looked.includes(platform)) b.looked.push(platform);
    for (const d of b.devices) if (d.online) d.accountsAt = nowWall();
  }
}

function view(): BrowserStatus {
  tick();
  const b = state();
  const db = getDb();
  const route = b.setting ?? "api";
  const devices = b.devices.map((d) => ({ id: d.id, name: d.name, browser: "chrome", extVersion: MOCK_EXTENSION, online: d.online, outdated: false, lastSeenAt: d.lastSeenAt, pairedAt: d.pairedAt, loggedIn: Object.fromEntries(browserPlatforms().filter(seen).map((p) => [p, true])), accountsAt: d.accountsAt }));
  const online = devices.some((d) => d.online);
  // (AD2) staff can switch posting from customers' browsers off
  const off = !mockSettings().switches.browser_posting;
  return {
    route,
    setting: b.setting,
    defaultRoute: "api",
    ackAt: b.ackAt,
    notices: { ...b.notices },
    paused: b.paused,
    switchedOff: off,
    minVersion: "1.0.0",
    dailyCap: 3,
    platforms: browserPlatforms(),
    devices,
    candidates: devices.length ? listed().map((c) => ({ ...c, avatarUrl: null, deviceIds: devices.map((d) => d.id), linked: db.accounts.some((a) => a.platform === c.platform) && b.linked.includes(`${c.platform}:${c.id}`) })) : [],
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
      addAudit(me().name, "web", `Publishing route: ${input.route === "browser" ? `your browser (${BRAND.name} extension)` : input.route === "api" ? "official connection" : `${BRAND.name}'s default (api)`}`);
      return view();
    }),
  /** (LI1) "I understand" on a platform's own notice: from now on the extension may open that platform. */
  acceptNotice: (input: { platform: PlatformId; understood: true }) =>
    write(() => {
      if (!browserPlatforms().includes(input.platform) || !needsNotice(input.platform)) throw new ApiError(`${pname(input.platform)} has no notice of its own.`, "invalid");
      state().notices[input.platform] = nowWall();
      addAudit(me().name, "web", `Accepted the risks of using ${pname(input.platform)} from the browser`);
      return view();
    }),
  pairCode: () =>
    write(() => {
      const b = state();
      // (LI1) a platform's own notice is enough to pair a browser for it
      if (!b.ackAt && !Object.keys(b.notices).length) throw noticeFirst();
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
  /** Asks the browser for its accounts: everywhere it may look by itself, or (LI1) on one platform (the connect dialog). */
  scan: (input?: { platform?: PlatformId }) =>
    write(() => {
      const b = state();
      const only = input?.platform;
      if (only && !browserPlatforms().includes(only)) throw new ApiError(`${pname(only)} can't be linked through the browser.`, "invalid");
      if (only ? !noticeAccepted(only, rights()) : !browserPlatforms().some((p) => mayLookAt(p, rights()))) throw noticeFirst(only);
      const on = b.devices.filter((d) => d.online);
      if (!on.length) throw new ApiError(`No browser with the ${BRAND.name} extension is online. Open Chrome or Brave with the extension, then try again.`, "invalid");
      const at = nowWall();
      if (only) {
        const jobId = nextId("bj");
        b.look = { platform: only, at: Date.now(), jobId };
        b.jobs.unshift({ id: jobId, kind: "listAccounts", platform: only, state: "sent", errorCode: null, at });
        addAudit(me().name, "web", `Asked the browser for its ${pname(only)} accounts`);
        return { started: on.length };
      }
      for (const d of on) d.accountsAt = at;
      b.jobs.unshift({ id: nextId("bj"), kind: "listAccounts", platform: null, state: "done", errorCode: null, at });
      addAudit(me().name, "web", "Asked the browser for its Pages and accounts");
      return { started: on.length };
    }),
  link: (input: { platform: PlatformId; externalId: string }) =>
    write((): SocialAccount & { back: string[] } => {
      const b = state();
      const db = getDb();
      if (!browserPlatforms().includes(input.platform)) throw new ApiError(`${pname(input.platform)} can't be linked through the browser.`, "invalid");
      if (!noticeAccepted(input.platform, rights())) throw noticeFirst(input.platform);
      const c = listed().find((x) => x.platform === input.platform && x.id === input.externalId);
      if (!c || !b.devices.length) throw new ApiError("Your browser didn't list that account. Look again, then pick it.", "not_found");
      const m = registry.manifest(input.platform);
      const old = db.accounts.find((a) => a.platform === input.platform);
      const acc: SocialAccount = { id: old?.id ?? nextId("acc"), platform: input.platform, name: c.name, handle: c.handle, accountType: accountLabelFor(m, c.accountType), followers: old?.followers ?? 0, health: "connected", tokenExpiresAt: old?.tokenExpiresAt ?? nowWall(), lastPostAt: old?.lastPostAt ?? null, link: "browser", avatarUrl: null };
      db.accounts = [...db.accounts.filter((a) => a.platform !== input.platform), acc];
      b.linked = [...b.linked.filter((k) => !k.startsWith(`${input.platform}:`)), `${input.platform}:${c.id}`];
      addAudit(me().name, "web", `Linked ${m.name} through the browser: ${c.name}`);
      return { ...acc, back: [] };
    }),
};
