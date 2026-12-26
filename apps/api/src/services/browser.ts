/* (X1) The browser route's app side (Settings → Accounts): the route setting with its one-time risk notice, pairing
   codes, the paired browsers with presence, "Disconnect this browser", "Pause browser posting", account scans and
   linking an account the extension found. Every change writes an audit line.

   (LI1) A platform is opened, listed and linked only after the workspace accepted the notice that covers it: its own one
   when its manifest asks for one (`browser.notice`; kept per platform with who and when), else the general one. */
import { randomInt } from "node:crypto";
import type { BrowserRouteConfig } from "@contentbee/config";
import { billingRepo, accountsRepo, browserRepo, withSystem, withWorkspace, workspacesRepo, type ScopedTx } from "@contentbee/db";
import { flush, here as engineHere, outbox, releaseOnHold, sha256, toSocialAccount, wakeBrowserWaiting, type Engine } from "@contentbee/engine";
import { BRAND } from "@contentbee/shared/brand";
import type { BrowserStatus } from "@contentbee/shared/contract";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { extensionKnows, formatPairCode, PAIR_ALPHABET, PAIR_CODE_MINUTES, PLATFORM_MIN_VERSION, type BrowserPlatform } from "@contentbee/shared/rules/browser-protocol";
import { accountLabelFor, browserPlatforms, deviceOnline, deviceOutdated, mayLookAt, needsNotice, noticeAccepted, routeOf, scannable } from "@contentbee/shared/rules/browser-route";
import { browserTexts, fill } from "@contentbee/shared/rules/browser-texts";
import { instantToWallTime } from "@contentbee/shared/rules/format";
import type { SocialAccount } from "@contentbee/shared/types";
import type { BrowserGateway } from "../browser/gateway";
import { trialRefusedText } from "@contentbee/shared/rules/billing";
import { HttpError } from "../errors";
import type { WorkspaceCtx } from "../plugins/contract";
import { audit, type ServiceDeps } from "./common";

export const DEFAULT_BROWSER_CONFIG: BrowserRouteConfig = { defaultRoute: "api", enabled: true, dailyCap: 3, graceMs: 2 * 3600_000, minExtensionVersion: "1.0.0", rotateMs: 7 * 864e5 };

function cfg(d: ServiceDeps): BrowserRouteConfig {
  return d.engine?.browser?.config ?? DEFAULT_BROWSER_CONFIG;
}
function eng(d: ServiceDeps): Engine {
  if (!d.engine) throw new Error("The publishing engine is not configured.");
  return d.engine;
}
const pname = (p: string) => (registry.has(p) ? registry.manifest(p as PlatformId).name : p);
/** The notice comes first: (LI1) a platform's own one, else the general one. */
const noticeFirst = (p?: string) => new HttpError("invalid", `Read the notice about ${p && needsNotice(p) ? pname(p) : "posting from your browser"} and tick “I understand” first.`, { understood: "required" });

export async function statusIn(d: ServiceDeps, s: ScopedTx): Promise<BrowserStatus> {
  const c = cfg(d);
  const w = await workspacesRepo.getCurrent(s);
  if (!w) throw new HttpError("not_found", "This workspace is gone.");
  const tz = w.timezone || "UTC";
  const wall = (x: Date | string | null) => (x ? instantToWallTime(new Date(x), tz) : null);
  const nowMs = (d.engine?.leaseClock ?? d.clock).now().getTime();
  const rows = await browserRepo.devices(s);
  const accounts = await accountsRepo.list(s);
  const platforms = browserPlatforms();
  const devices = rows.map((r) => ({
    id: r.id,
    name: r.name,
    browser: r.browser,
    extVersion: r.extVersion,
    online: deviceOnline(r, nowMs),
    outdated: deviceOutdated(r.extVersion, c.minExtensionVersion),
    lastSeenAt: wall(r.lastSeenAt),
    pairedAt: wall(r.pairedAt)!,
    loggedIn: Object.fromEntries(Object.entries((r.loggedIn ?? {}) as Record<string, boolean>).filter(([p]) => noticeAccepted(p, w))),
    accountsAt: wall(r.accountsAt),
  }));
  const byKey = new Map<string, BrowserStatus["candidates"][number]>();
  for (const r of rows)
    for (const a of r.accounts as browserRepo.DeviceAccount[]) {
      // (LI1) a browser may serve several workspaces: what it found on a platform shows only where the notice was accepted
      if (!platforms.includes(a.platform as PlatformId) || !noticeAccepted(a.platform, w)) continue;
      const k = `${a.platform}:${a.id}`;
      const have = byKey.get(k);
      if (have) have.deviceIds.push(r.id);
      else byKey.set(k, { platform: a.platform as PlatformId, id: a.id, name: a.name, handle: a.handle ?? "", avatarUrl: a.avatarUrl ?? null, deviceIds: [r.id], linked: accounts.some((x) => x.platform === a.platform && x.externalId === a.id), accountType: a.type ?? null });
    }
  const online = rows.filter((r) => deviceOnline(r, nowMs));
  const health = platforms.map((p) => {
    const acc = accounts.find((a) => a.platform === p) ?? null;
    let state: BrowserStatus["health"][number]["state"];
    if (!acc) state = "noAccount";
    else if (!c.enabled) state = "off";
    else if (w.browserPaused) state = "paused";
    else if (!online.length) state = "noBrowser";
    else if (online.some((r) => (r.accounts as browserRepo.DeviceAccount[]).some((a) => a.platform === p && a.id === acc.externalId))) state = "ok";
    else if (online.every((r) => (r.loggedIn as Record<string, boolean>)?.[p] === false)) state = "loggedOut";
    else state = "notFound";
    return { platform: p, accountId: acc?.id ?? null, state };
  });
  const jobs = (await browserRepo.recentJobs(s, 10)).map((j) => ({ id: j.id, kind: j.kind as "publish", platform: j.platform, state: j.state, errorCode: j.errorCode, at: wall(j.createdAt)! }));
  return {
    route: routeOf(w.publishRoute, c.defaultRoute),
    setting: (w.publishRoute as "api" | "browser" | null) ?? null,
    defaultRoute: c.defaultRoute,
    ackAt: wall(w.browserAckAt),
    notices: Object.fromEntries(Object.entries(w.platformNotices).map(([p, n]) => [p, wall(n.at)!])),
    paused: w.browserPaused,
    switchedOff: !c.enabled,
    minVersion: c.minExtensionVersion,
    dailyCap: c.dailyCap,
    platforms,
    devices,
    candidates: [...byKey.values()],
    health,
    jobs,
  };
}

export function status(d: ServiceDeps, ctx: WorkspaceCtx) {
  return withWorkspace(d.db, ctx.workspaceId, (s) => statusIn(d, s));
}

export async function setRoute(d: ServiceDeps, ctx: WorkspaceCtx, input: { route: "api" | "browser" | null; understood?: boolean }, gateway: BrowserGateway | null = null) {
  let first = false;
  const res = await withWorkspace(d.db, ctx.workspaceId, async (s) => {
    const w = await workspacesRepo.getCurrent(s);
    if (!w) throw new HttpError("not_found", "This workspace is gone.");
    const now = d.clock.now();
    const effective = routeOf(input.route, cfg(d).defaultRoute);
    if (effective === "browser" && !w.browserAckAt && !input.understood) throw new HttpError("invalid", "Read the notice and tick “I understand” first.", { understood: "required" });
    first = !!input.understood && !w.browserAckAt;
    await workspacesRepo.update(s, { publishRoute: input.route, ...(first ? { browserAckAt: now, browserAckBy: ctx.member.id } : {}) });
    if (first) await audit(s, ctx, "browser.ack", "Accepted the risks of posting from the browser");
    await audit(s, ctx, "browser.route", `Publishing route: ${input.route === null ? `${BRAND.name}'s default (${cfg(d).defaultRoute})` : input.route === "browser" ? `your browser (${BRAND.name} extension)` : "official connection"}`);
    return statusIn(d, s);
  });
  // (LI1) a browser paired before this notice (for a platform with its own one) looks at the other platforms now
  if (first && gateway) await look(d, ctx, gateway, gateway.connectedIn(ctx.workspaceId)).catch(() => 0);
  if (res.route === "browser" && d.engine) await wakeBrowserWaiting(d.engine, ctx.workspaceId).catch(() => 0);
  return res;
}

/** Asks these browsers what they can post to, everywhere the workspace lets them look by themselves. */
async function look(d: ServiceDeps, ctx: WorkspaceCtx, gateway: BrowserGateway, ids: string[]): Promise<number> {
  const rights = await rightsOf(d, ctx);
  let started = 0;
  for (const id of ids) if (await gateway.scan(id, ctx.workspaceId, scannable([rights], gateway.versionOf(id)))) started++;
  return started;
}

/** (LI1) The notices this workspace accepted and the platforms it has an account on. */
function rightsOf(d: ServiceDeps, ctx: WorkspaceCtx) {
  return withWorkspace(d.db, ctx.workspaceId, async (s) => {
    const w = await workspacesRepo.getCurrent(s);
    return { browserAckAt: w?.browserAckAt ?? null, platformNotices: w?.platformNotices ?? {}, connected: (await accountsRepo.list(s)).map((a) => a.platform) };
  });
}

/** (LI1) "I understand" on a platform's own notice: from now on the extension may open that platform for this
 *  workspace. The latest acceptance is kept; the audit has them all. */
export async function acceptNotice(d: ServiceDeps, ctx: WorkspaceCtx, input: { platform: PlatformId }) {
  if (!browserPlatforms().includes(input.platform) || !needsNotice(input.platform)) throw new HttpError("invalid", `${pname(input.platform)} has no notice of its own.`);
  return withWorkspace(d.db, ctx.workspaceId, async (s) => {
    const w = await workspacesRepo.getCurrent(s);
    if (!w) throw new HttpError("not_found", "This workspace is gone.");
    await workspacesRepo.update(s, { platformNotices: { ...w.platformNotices, [input.platform]: { at: d.clock.now().toISOString(), by: ctx.member.id } } });
    await audit(s, ctx, "browser.notice", `Accepted the risks of using ${pname(input.platform)} from the browser`);
    return statusIn(d, s);
  });
}

/** A one-time code: 8 characters without look-alikes (~1e12 codes), hashed, 10 minutes, one use. */
export async function pairCode(d: ServiceDeps, ctx: WorkspaceCtx) {
  return withWorkspace(d.db, ctx.workspaceId, async (s) => {
    const w = await workspacesRepo.getCurrent(s);
    // (LI1) a platform's own notice is enough to pair a browser for it (the other platforms still need the general one)
    if (!w || (!w.browserAckAt && !Object.keys(w.platformNotices).length)) throw noticeFirst();
    let raw = "";
    for (let i = 0; i < 8; i++) raw += PAIR_ALPHABET[randomInt(PAIR_ALPHABET.length)];
    const now = d.clock.now();
    const expiresAt = new Date(now.getTime() + PAIR_CODE_MINUTES * 60_000);
    await browserRepo.addPairCode(s, { codeHash: sha256(raw), memberId: ctx.member.id, expiresAt });
    await audit(s, ctx, "browser.code", "Showed a code to connect a browser");
    return { code: formatPairCode(raw), expiresAt: instantToWallTime(expiresAt, w.timezone || "UTC") };
  });
}

export async function disconnect(d: ServiceDeps, ctx: WorkspaceCtx, deviceId: string, gateway: BrowserGateway | null) {
  const name = await withWorkspace(d.db, ctx.workspaceId, async (s) => {
    const dev = (await browserRepo.devices(s)).find((x) => x.id === deviceId);
    if (!dev || !(await browserRepo.revokeLink(s, deviceId, d.clock.now()))) throw new HttpError("not_found", "That browser is already disconnected.");
    await audit(s, ctx, "browser.disconnect", `Disconnected a browser: ${dev.name}`, { type: "browser_device", id: deviceId });
    return dev.name;
  });
  await withSystem(d.db, (s) => browserRepo.revokeDeviceIfUnused(s, deviceId, d.clock.now()));
  await gateway?.refresh(deviceId);
  void name;
  return { id: deviceId };
}

export async function pause(d: ServiceDeps, ctx: WorkspaceCtx, paused: boolean, gateway: BrowserGateway | null) {
  const res = await withWorkspace(d.db, ctx.workspaceId, async (s) => {
    await workspacesRepo.update(s, { browserPaused: paused });
    await audit(s, ctx, "browser.pause", paused ? "Paused browser posting" : "Resumed browser posting");
    return statusIn(d, s);
  });
  for (const id of gateway ? gateway.connectedIn(ctx.workspaceId) : []) await gateway!.refresh(id);
  if (!paused && d.engine) {
    await wakeBrowserWaiting(d.engine, ctx.workspaceId).catch(() => 0);
    gateway?.wake();
  }
  return res;
}

/** Asks the online browsers what they can post to. (LI1) With a platform: only there (the connect dialog; its notice
 *  must be accepted). Without: everywhere the workspace may look by itself, so a platform with its own notice only
 *  while an account of it is connected. */
export async function scan(d: ServiceDeps, ctx: WorkspaceCtx, gateway: BrowserGateway | null, input: { platform?: PlatformId } = {}) {
  const only = input.platform;
  if (only && !browserPlatforms().includes(only)) throw new HttpError("invalid", `${pname(only)} can't be linked through the browser.`);
  const rights = await rightsOf(d, ctx);
  if (only ? !noticeAccepted(only, rights) : !browserPlatforms().some((p) => mayLookAt(p, rights))) throw noticeFirst(only);
  const ids = gateway ? gateway.connectedIn(ctx.workspaceId) : [];
  if (!ids.length) throw new HttpError("invalid", `No browser with the ${BRAND.name} extension is online. Open Chrome or Brave with the extension, then try again.`);
  const able = only ? ids.filter((id) => extensionKnows(only, gateway!.versionOf(id))) : ids;
  if (only && !able.length) throw new HttpError("invalid", fill(browserTexts().connect.updateBody, { platform: pname(only), min: PLATFORM_MIN_VERSION[only as BrowserPlatform] ?? "" }), { extension: "update" });
  let started = 0;
  if (only) for (const id of able) started += Number(await gateway!.scan(id, ctx.workspaceId, [only]));
  else started = await look(d, ctx, gateway!, able);
  await withWorkspace(d.db, ctx.workspaceId, (s) => audit(s, ctx, "browser.scan", only ? `Asked the browser for its ${pname(only)} accounts` : "Asked the browser for its Pages and accounts"));
  return { started };
}

/** Links an account one of this workspace's browsers found. One account per platform (another one is replaced). */
export async function link(d: ServiceDeps, ctx: WorkspaceCtx, input: { platform: PlatformId; externalId: string }): Promise<SocialAccount & { back: string[] }> {
  if (!browserPlatforms().includes(input.platform)) throw new HttpError("invalid", `${pname(input.platform)} can't be linked through the browser.`);
  const e = eng(d);
  const out = outbox();
  const res = await withWorkspace(d.db, ctx.workspaceId, async (s) => {
    const h = await engineHere(s, e);
    if (!noticeAccepted(input.platform, await workspacesRepo.getCurrent(s))) throw noticeFirst(input.platform);
    const found = (await browserRepo.devices(s)).flatMap((r) => r.accounts as browserRepo.DeviceAccount[]).find((a) => a.platform === input.platform && a.id === input.externalId);
    if (!found) throw new HttpError("not_found", "Your browser didn't list that account. Look again, then pick it.");
    // (B11a) one free trial per Facebook Page (and per account on any platform)
    if (!(await billingRepo.claimAccountForTrial(s, input.platform, found.id))) throw new HttpError("conflict", trialRefusedText("page"), { trial: "page" });
    const account = await accountsRepo.upsert(
      s,
      {
        platform: input.platform,
        externalId: found.id,
        name: found.name,
        handle: found.handle ?? "",
        accountType: accountLabelFor(registry.manifest(input.platform), found.type),
        followers: 0,
        tokenExpiresAt: null,
        scopes: [],
        connectedBy: ctx.member.id,
        access: null,
        refresh: null,
        link: "browser",
        avatarUrl: found.avatarUrl ?? null,
      },
      h.now,
    );
    const back = await releaseOnHold(h, input.platform, out);
    out.events.push({ type: "account.updated", accountId: account.id });
    await audit(s, ctx, "account.connect", `Linked ${pname(input.platform)} through the browser: ${account.name}`, { type: "account", id: account.id });
    return { ...toSocialAccount(account, h.tz, h.now), back };
  });
  await flush(e, ctx.workspaceId, out);
  return res;
}
