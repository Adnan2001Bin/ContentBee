/* (LI1: a platform added later is only named to extensions that know it, and one with its own risk notice is only
   opened for a workspace that accepted it.)
   (R4: also comment reads and approved replies, from 1.0.23; replies only from 1.0.24, fix round 1.)
   (X1) The browser route's socket gateway: the ContentBee extensions connect here (WSS in production), say hello with
   their device token, and get browser jobs one at a time. Postgres holds every job (browser_jobs); this gateway only
   hands pending ones to an online browser that may take them and writes back the answers. A job is woken at once by
   the worker (Redis pub/sub `cb:browser:wake`) or a call in this process, and a 1-second loop catches anything missed.

   Safety: only the four job kinds of the protocol exist; every message is zod-checked; answers are checked against
   their kind's schema before they are stored; a device only answers jobs it holds; every answer gets an audit line in
   its workspace. Tokens are compared by hash and replaced every BROWSER_TOKEN_ROTATE_DAYS. */
import { randomBytes } from "node:crypto";
import type { FastifyBaseLogger } from "fastify";
import type { WebSocket } from "ws";
import type { Redis } from "ioredis";
import type { BrowserRouteConfig } from "@contentbee/config";
import { auditRepo, browserRepo, withSystem, withWorkspace, type Db, type SystemTx } from "@contentbee/db";
import { BROWSER_TIMEOUT_MS, browserHousekeeping, commentsHousekeeping, dispatchReplies, replyAnswer, sha256, trendAnswer, trendTick, wakeBrowserWaiting, type Engine } from "@contentbee/engine";
import { BRAND } from "@contentbee/shared/brand";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { CLOSE, COMMENTS_MIN_VERSION, extensionKnows, REPLY_MIN_VERSION, HEARTBEAT_MS, INSIGHTS_MIN_VERSION, PROTOCOL_VERSION, parseClient, parseResult, TRENDS_MIN_VERSION, versionAtLeast, type BrowserPlatform, type ClientMsg, type JobBody, type ServerMsg } from "@contentbee/shared/rules/browser-protocol";
import { noticeAccepted, scannable } from "@contentbee/shared/rules/browser-route";
import { workspaceLabel } from "@contentbee/shared/rules/initials";
import { targetTitle } from "@contentbee/shared/rules/trends";
import { can } from "@contentbee/shared/rules/roles";
import type { Role } from "@contentbee/shared/types";

export const WAKE_CHANNEL = "cb:browser:wake";
/** The previous token still works this long after a rotation (the extension may not have saved the new one yet). */
export const PREV_TOKEN_GRACE_MS = 10 * 60_000;
const HELLO_MS = 10_000;
/** A device's account list older than this is asked for again when it connects. */
const SCAN_AGE_MS = 12 * 3600_000;
/** (LI1) At most this many account looks of one kind per browser and minute (a person who logs in and looks again at
 *  once gets a fresh look, never two at the same time). */
const SCANS_PER_MINUTE = 3;

type Conn = {
  deviceId: string;
  name: string;
  socket: WebSocket;
  workspaces: browserRepo.DeviceWorkspace[];
  busy: string | null;
  busyUntil: number;
  seenWrittenAt: number;
  /** The extension's version (R1: trend reads go only to TRENDS_MIN_VERSION+). */
  ext: string;
  /** (R1) The kind of the job it holds, and whether we already asked it to stop a trend read for a post. */
  busyKind: string | null;
  cancelAsked: boolean;
};

export type GatewayDeps = {
  db: Db;
  engine: Engine;
  config: BrowserRouteConfig;
  log: FastifyBaseLogger;
  /** A Redis connection for the wake channel (a subscribed connection can do nothing else: pass a dedicated one). */
  sub?: Redis | null;
  dispatchMs?: number;
  /** (R4) New comments on the own posts were stored: their suggested replies are made (the AI job, or code's rules). */
  onComments?: (workspaceId: string, ids: string[]) => Promise<unknown>;
};

const name = (p: string | null) => (p && registry.has(p) ? registry.manifest(p as PlatformId).name : (p ?? ""));
export const newDeviceToken = () => randomBytes(32).toString("base64url");

export class BrowserGateway {
  private conns = new Map<string, Conn>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private again = false;
  private ticks = 0;
  /** (AD2) Whether posting from browsers was on when the connected ones were last told. */
  private toldOn: boolean;

  constructor(private readonly d: GatewayDeps) {
    this.toldOn = d.config.enabled;
  }

  async start() {
    this.timer = setInterval(() => void this.dispatch(), this.d.dispatchMs ?? 1000);
    this.timer.unref?.();
    if (this.d.sub) {
      this.d.sub.on("message", () => void this.dispatch());
      await this.d.sub.subscribe(WAKE_CHANNEL).catch((err) => this.d.log.warn({ err }, "browser gateway: no wake channel"));
    }
  }

  async close() {
    if (this.timer) clearInterval(this.timer);
    for (const c of this.conns.values()) c.socket.close(1001, "server stopping");
    this.conns.clear();
    await this.d.sub?.quit().catch(() => {});
  }

  /** Something may be waiting (a new job, a resumed workspace). */
  wake() {
    void this.dispatch();
  }

  /** How many browsers are connected to this API (tests, logs). */
  get size() {
    return this.conns.size;
  }

  private now() {
    return this.d.engine.leaseClock.now();
  }

  private send(socket: WebSocket, msg: ServerMsg) {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(msg));
  }

  /** A new socket: it must say hello with a valid token within 10 seconds. */
  attach(socket: WebSocket) {
    let conn: Conn | null = null;
    let ready: Promise<unknown> | null = null;
    const hello = setTimeout(() => socket.close(CLOSE.helloTimeout, "no hello"), HELLO_MS);
    socket.on("message", (raw: Buffer) => {
      const msg = parseClient(raw.toString("utf8"));
      if (!msg) {
        if (!conn && !ready) socket.close(CLOSE.bad, "bad message");
        return;
      }
      if (!conn && ready) {
        void ready.then(() => conn && this.message(conn, msg)).catch((err) => this.d.log.error({ err }, "browser gateway: message failed"));
        return;
      }
      if (!conn) {
        if (msg.t !== "hello") return void socket.close(CLOSE.bad, "hello first");
        clearTimeout(hello);
        // messages that arrive while hello is still being handled wait for it (the welcome and the first job go
        // out before it finishes)
        ready = this.hello(socket, msg, (c) => {
          conn = c;
        }).catch((err) => {
          this.d.log.error({ err }, "browser gateway: hello failed");
          socket.close(1011, "server error");
        });
        return;
      }
      void this.message(conn, msg).catch((err) => this.d.log.error({ err, deviceId: conn?.deviceId }, "browser gateway: message failed"));
    });
    socket.on("close", () => {
      clearTimeout(hello);
      if (conn && this.conns.get(conn.deviceId) === conn) {
        this.conns.delete(conn.deviceId);
        const id = conn.deviceId;
        void withSystem(this.d.db, async (s) => {
          await browserRepo.setPresence(s, id, { connected: false, lastSeenAt: this.now() });
          await browserRepo.releaseDevice(s, id, this.now());
        }).catch((err) => this.d.log.warn({ err }, "browser gateway: presence not saved"));
      }
    });
    socket.on("error", () => {});
  }

  private async hello(socket: WebSocket, m: Extract<ClientMsg, { t: "hello" }>, onReady: (c: Conn) => void): Promise<Conn | null> {
    const cfg = this.d.config;
    if (m.v !== PROTOCOL_VERSION || !versionAtLeast(m.ext.version, cfg.minExtensionVersion)) {
      this.send(socket, { t: "update_required", min: cfg.minExtensionVersion });
      socket.close(CLOSE.update, "update required");
      return null;
    }
    const now = this.now();
    const found = await withSystem(this.d.db, (s) => browserRepo.deviceByToken(s, sha256(m.token), now, PREV_TOKEN_GRACE_MS));
    if (!found) {
      this.send(socket, { t: "revoked" });
      socket.close(CLOSE.auth, "unknown token");
      return null;
    }
    const device = found.device;
    const workspaces = await this.liveWorkspaces(device.id);
    if (!workspaces.length) {
      this.send(socket, { t: "revoked" });
      socket.close(CLOSE.auth, "no workspace");
      return null;
    }
    const old = this.conns.get(device.id);
    if (old) old.socket.close(CLOSE.replaced, "replaced");
    const conn: Conn = { deviceId: device.id, name: device.name, socket, workspaces, busy: null, busyUntil: 0, seenWrittenAt: now.getTime(), ext: m.ext.version, busyKind: null, cancelAsked: false };
    this.conns.set(device.id, conn);
    onReady(conn);
    await withSystem(this.d.db, (s) => browserRepo.setPresence(s, device.id, { connected: true, connectedAt: now, lastSeenAt: now, extVersion: m.ext.version, browser: m.ext.browser }));

    // Token rotation: a token older than the rotation age (or one that came in on the previous hash) is replaced.
    if (found.viaPrev || now.getTime() - new Date(device.tokenRotatedAt).getTime() > cfg.rotateMs) {
      const token = newDeviceToken();
      await withSystem(this.d.db, (s) => browserRepo.rotateToken(s, device.id, sha256(token), now));
      this.send(socket, { t: "rotate", token });
    }
    this.welcome(conn);
    this.d.log.info({ deviceId: device.id, workspaces: workspaces.length, ext: m.ext.version }, "browser connected");

    // What can this browser post to? Asked when it never said or said long ago, (LI1) only where it may look by itself.
    if (!device.accountsAt || now.getTime() - new Date(device.accountsAt).getTime() > SCAN_AGE_MS)
      await this.scan(device.id, workspaces[0].workspaceId, await withSystem(this.d.db, (s) => this.mayLook(s, conn))).catch(() => {});
    await this.resume(conn);
    // (R1 catch-up) trend reads missed while no browser was online: the planner may start the next one now (still paced)
    if (versionAtLeast(m.ext.version, TRENDS_MIN_VERSION)) await trendTick(this.d.engine, workspaces.map((w) => w.workspaceId)).catch((err) => this.d.log.warn({ err }, "browser gateway: trend planner failed"));
    void this.dispatch();
    return conn;
  }

  /** What the extension keeps about this connection; `paused`: posting from browsers is switched off for everyone. */
  private welcome(c: Conn) {
    const cfg = this.d.config;
    this.send(c.socket, {
      t: "welcome",
      v: PROTOCOL_VERSION,
      deviceId: c.deviceId,
      workspaces: c.workspaces.map((w) => ({ id: w.workspaceId, name: workspaceLabel(w.name), paused: w.paused })),
      heartbeatMs: HEARTBEAT_MS,
      dailyCap: cfg.dailyCap,
      paused: !cfg.enabled,
    });
  }

  /** What waited for this browser goes now: posts, and (R4) approved replies for one that knows them. */
  private async resume(c: Conn) {
    for (const w of c.workspaces) await wakeBrowserWaiting(this.d.engine, w.workspaceId).catch((err) => this.d.log.warn({ err }, "browser gateway: wake failed"));
    if (versionAtLeast(c.ext, REPLY_MIN_VERSION)) for (const w of c.workspaces) await dispatchReplies(this.d.engine, w.workspaceId).catch((err) => this.d.log.warn({ err }, "browser gateway: replies not queued"));
  }

  /** (AD2) Staff switched posting from browsers off or on: an extension keeps what its welcome said (off: it refuses
   *  every job), so each connected one is told again; switched on, what waited goes. */
  private async tellSwitch() {
    const on = this.d.config.enabled;
    if (on === this.toldOn) return;
    this.toldOn = on;
    this.d.log.info({ on, browsers: this.conns.size }, "browser posting switched");
    for (const c of [...this.conns.values()]) {
      this.welcome(c);
      if (on) await this.resume(c);
    }
  }

  /** (LI1) Where this browser may look by itself: its workspaces' accepted notices decide (rules/browser-route.ts). */
  private async mayLook(s: SystemTx, conn: Pick<Conn, "workspaces" | "ext">): Promise<PlatformId[]> {
    return scannable(await browserRepo.lookRights(s, conn.workspaces.map((w) => w.workspaceId)), conn.ext);
  }

  /** The device's workspaces whose pairing member is still active and may edit there. */
  private async liveWorkspaces(deviceId: string) {
    const all = await withSystem(this.d.db, (s) => browserRepo.deviceWorkspaces(s, deviceId));
    return all.filter((w) => w.memberStatus === "active" && can(w.role as Role, "edit"));
  }

  /** Asks one device for its Pages and accounts on these platforms (a listAccounts job pinned to it). The caller says
   *  which ones the workspace may open (rules/browser-route.ts `scannable`). A look that is still running is reused. */
  async scan(deviceId: string, workspaceId: string, platforms: PlatformId[]): Promise<boolean> {
    if (!platforms.length) return false;
    const now = this.now();
    const base = `scan:${deviceId}:${platforms.join("+")}:${Math.floor(now.getTime() / 60_000)}`;
    await withWorkspace(this.d.db, workspaceId, async (s) => {
      for (let k = 0; k < SCANS_PER_MINUTE; k++) {
        const made = await browserRepo.createJob(s, {
          kind: "listAccounts",
          key: k ? `${base}:r${k}` : base,
          deviceId,
          // one platform: the Accounts page can follow this look by it
          platform: platforms.length === 1 ? platforms[0] : null,
          body: { kind: "listAccounts", platforms: platforms as BrowserPlatform[] } satisfies JobBody,
          expiresAt: new Date(now.getTime() + BROWSER_TIMEOUT_MS.listAccounts),
        });
        if (made.fresh || made.row.state === "pending" || made.row.state === "sent") return;
      }
    });
    void this.dispatch();
    return true;
  }

  /** The connected devices of a workspace (for "scan" from the Accounts page). */
  connectedIn(workspaceId: string): string[] {
    return [...this.conns.values()].filter((c) => c.workspaces.some((w) => w.workspaceId === workspaceId)).map((c) => c.deviceId);
  }

  /** (LI1) The extension version a connected device said hello with. */
  versionOf(deviceId: string): string {
    return this.conns.get(deviceId)?.ext ?? "0.0.0";
  }

  /** A workspace disconnected a device (or a member changed): re-read its workspaces; none left → revoked. */
  async refresh(deviceId: string) {
    const conn = this.conns.get(deviceId);
    const workspaces = await this.liveWorkspaces(deviceId);
    if (!conn) return;
    if (!workspaces.length) {
      this.send(conn.socket, { t: "revoked" });
      conn.socket.close(CLOSE.auth, "revoked");
      return;
    }
    conn.workspaces = workspaces;
  }

  private async message(conn: Conn, m: ClientMsg) {
    const now = this.now();
    if (now.getTime() - conn.seenWrittenAt > 15_000) {
      conn.seenWrittenAt = now.getTime();
      // (R1) `connected` too: housekeeping marks a quiet device stale (machine asleep, a long pause), and a socket
      // that is still open and talking is online again.
      await withSystem(this.d.db, (s) => browserRepo.setPresence(s, conn.deviceId, { connected: true, lastSeenAt: now }));
    }
    switch (m.t) {
      case "ping":
        return this.send(conn.socket, { t: "pong" });
      case "rotated":
        return void (await withSystem(this.d.db, (s) => browserRepo.clearPrevToken(s, conn.deviceId)));
      case "progress":
        return void (await withSystem(this.d.db, (s) => browserRepo.setStep(s, m.jobId, conn.deviceId, m.step, now)));
      case "result":
      case "error":
        return this.answer(conn, m);
      default:
        return;
    }
  }

  private async answer(conn: Conn, m: Extract<ClientMsg, { t: "result" | "error" }>) {
    const now = this.now();
    const job = await withSystem(this.d.db, (s) => browserRepo.jobForDevice(s, m.jobId, conn.deviceId));
    if (conn.busy === m.jobId) {
      conn.busy = null;
      conn.busyKind = null;
      conn.cancelAsked = false;
    }
    if (!job || job.state !== "sent") return void this.dispatch();
    let saved: browserRepo.JobRow | null;
    let line: string;
    const on = name(job.platform);
    if (m.t === "result") {
      const data = parseResult(job.kind as JobBody["kind"], m.data);
      if (!data) {
        saved = await withSystem(this.d.db, (s) => browserRepo.finishJob(s, job.id, conn.deviceId, { state: "failed", errorCode: "internal", errorMessage: "The extension's answer couldn't be read.", errorStage: job.kind === "publish" ? "after_submit" : "before_submit", now }));
        line = `Browser “${conn.name}” sent an answer ${BRAND.name} couldn't read (${job.kind}${on ? ` on ${on}` : ""})`;
      } else {
        saved = await withSystem(this.d.db, async (s) => {
          const r = await browserRepo.finishJob(s, job.id, conn.deviceId, { state: "done", result: data, now });
          if (r && job.kind === "listAccounts") {
            const d = data as { accounts: browserRepo.DeviceAccount[]; loggedIn: Record<string, boolean> };
            // (LI1) only what was asked for; a look at some platforms keeps what is known of the others
            const scanned = (job.body as { platforms: string[] }).platforms;
            await browserRepo.setDeviceAccounts(
              s,
              conn.deviceId,
              d.accounts.filter((a) => scanned.includes(a.platform)),
              Object.fromEntries(Object.entries(d.loggedIn).filter(([p]) => scanned.includes(p))),
              now,
              { scanned, full: (await this.mayLook(s, conn)).every((p) => scanned.includes(p)) },
            );
          }
          return r;
        });
        line = describe(job, data, conn.name, on);
      }
    } else {
      saved = await withSystem(this.d.db, (s) => browserRepo.finishJob(s, job.id, conn.deviceId, { state: "failed", errorCode: m.code, errorMessage: m.message.slice(0, 300), errorStage: m.stage, now }));
      line = `Browser “${conn.name}” stopped${on ? ` on ${on}` : ""} (${job.kind}): ${m.code}${m.stage === "after_submit" ? ", after pressing Post" : ""}`;
      if (m.code === "ui_changed") this.d.log.warn({ deviceId: conn.deviceId, platform: job.platform, kind: job.kind, stage: m.stage }, "browser driver: the page looked different (ui_changed)");
    }
    // (R1) a trend read's answer: signals stored, or a stop with its notice
    // (R2) and the own insights' answer: a snapshot, or the same stop
    // (R4) comments on the own posts: stored, then their suggestions (never a reply by itself)
    if (saved?.kind === "readTrends" || saved?.kind === "readInsights" || saved?.kind === "readComments") {
      const r = await trendAnswer(this.d.engine, saved).catch((err) => (this.d.log.error({ err, jobId: saved?.id }, "browser gateway: trend answer failed"), null));
      if (r?.comments?.length && this.d.onComments) await this.d.onComments(saved.workspaceId, r.comments).catch((err) => this.d.log.error({ err, jobId: saved?.id }, "browser gateway: comment suggestions failed"));
    }
    // (R4) an approved reply's answer: replied, a check before any second try, or failed
    if (saved?.kind === "postReply") await replyAnswer(this.d.engine, saved).catch((err) => this.d.log.error({ err, jobId: saved?.id }, "browser gateway: reply answer failed"));
    if (saved)
      await withWorkspace(this.d.db, job.workspaceId, (s) =>
        auditRepo.append(s, { actorMemberId: null, actorLabel: `Browser: ${conn.name}`, via: "system", action: `browser.${job.kind}`, targetType: "browser_job", targetId: job.id, detail: { what: line } }),
      ).catch((err) => this.d.log.warn({ err }, "browser gateway: audit not written"));
    void this.dispatch();
  }

  /** One browser's next job. The pause switches and the browser's workspaces are read fresh from the database (live
   *  2026-12-22: a pause lifted outside this process left a connected browser with its hello-time copy, "paused",
   *  so nothing reached it until the extension reconnected). A pause holds posting and reading only: account scans
   *  and pings always go, like with the kill switch. */
  private async dispatchTo(conn: Conn, now: Date, refresh: boolean) {
    if (conn.socket.readyState !== conn.socket.OPEN) return; // its close handler releases what it held
    if (conn.busy && now.getTime() < conn.busyUntil) {
      // (R1) publishing has priority: a post waiting for this browser stops a trend read it is busy with
      if ((conn.busyKind === "readTrends" || conn.busyKind === "readInsights" || conn.busyKind === "readComments") && !conn.cancelAsked) {
        const ids = conn.workspaces.map((w) => w.workspaceId);
        const waiting = await withSystem(this.d.db, (s) => browserRepo.pendingFor(s, ids, conn.deviceId, now));
        if (waiting.some((j) => j.kind === "publish")) {
          conn.cancelAsked = true;
          this.send(conn.socket, { t: "cancel", jobId: conn.busy });
        }
      }
      return;
    }
    conn.busy = null;
    conn.busyKind = null;
    conn.cancelAsked = false;
    if (refresh) {
      const live = await this.liveWorkspaces(conn.deviceId);
      if (live.length) conn.workspaces = live;
    }
    const ids = conn.workspaces.map((w) => w.workspaceId);
    const { pending, consents } = await withSystem(this.d.db, async (s) => ({ pending: await browserRepo.pendingFor(s, ids, conn.deviceId, now), consents: await browserRepo.consents(s, ids) }));
    const paused = (ws: string) => !!consents.get(ws)?.paused;
    for (const w of conn.workspaces) w.paused = paused(w.workspaceId);
    const always = (kind: string) => kind === "listAccounts" || kind === "ping";
    // (R1) trend reads only to extensions that know them
    // (R2) insights reads only to 1.0.21+
    // (R4) comment reads only to 1.0.23+, approved replies only to 1.0.24+ (fix round 1: replies as the Page)
    const knows = (kind: string) => (kind === "readTrends" ? versionAtLeast(conn.ext, TRENDS_MIN_VERSION) : kind === "readInsights" ? versionAtLeast(conn.ext, INSIGHTS_MIN_VERSION) : kind === "readComments" ? versionAtLeast(conn.ext, COMMENTS_MIN_VERSION) : kind === "postReply" ? versionAtLeast(conn.ext, REPLY_MIN_VERSION) : true);
    // (LI1) nor any job that names a platform the extension doesn't know (it would refuse the whole message)
    const knowsPlatforms = (j: browserRepo.JobRow) => [j.platform, ...(j.kind === "listAccounts" ? (j.body as { platforms: string[] }).platforms : [])].every((p) => extensionKnows(p, conn.ext));
    // and nothing works on a platform before its workspace accepted the notice that covers it (a look was asked for only
    // where it may go)
    const covered = (j: browserRepo.JobRow) => j.kind === "listAccounts" || !j.platform || noticeAccepted(j.platform, consents.get(j.workspaceId));
    // The kill switch and a workspace's pause stop posting and reading; account scans and pings still work.
    const next = pending.find((j) => knows(j.kind) && knowsPlatforms(j) && covered(j) && (always(j.kind) || (this.d.config.enabled && !paused(j.workspaceId))));
    if (!next) return;
    const claimed = await withSystem(this.d.db, (s) => browserRepo.claimJob(s, next.id, conn.deviceId, now));
    if (!claimed) return;
    const timeout = BROWSER_TIMEOUT_MS[claimed.kind as keyof typeof BROWSER_TIMEOUT_MS] ?? 60_000;
    conn.busy = claimed.id;
    conn.busyKind = claimed.kind;
    conn.cancelAsked = false;
    conn.busyUntil = now.getTime() + timeout + 30_000;
    this.send(conn.socket, { t: "job", job: { jobId: claimed.id, key: claimed.key, workspaceId: claimed.workspaceId, expiresAt: new Date(now.getTime() + timeout).toISOString(), body: claimed.body as JobBody } });
  }

  /** Hands pending jobs to idle browsers (one job at a time per browser). */
  async dispatch(): Promise<void> {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    try {
      do {
        this.again = false;
        if (++this.ticks % 30 === 0) {
          // (R4) replies first: an expired or unanswered reply tells its comment before the generic expiry
          await commentsHousekeeping(this.d.engine).catch(() => null);
          await browserHousekeeping(this.d.engine).catch(() => null);
        }
        const refresh = this.ticks % 30 === 0;
        await this.tellSwitch();
        const now = this.now();
        for (const conn of [...this.conns.values()]) {
          // One browser's trouble never holds up the others.
          try {
            await this.dispatchTo(conn, now, refresh);
          } catch (err) {
            this.d.log.error({ err, deviceId: conn.deviceId }, "browser gateway: dispatch to a browser failed");
          }
        }
      } while (this.again);
    } catch (err) {
      this.d.log.error({ err }, "browser gateway: dispatch failed");
    } finally {
      this.running = false;
    }
  }
}

/** The audit sentence for a finished job (never the caption or page content). */
function describe(job: browserRepo.JobRow, data: unknown, device: string, on: string): string {
  switch (job.kind) {
    case "publish": {
      const d = data as { found: boolean; url?: string; repeated?: boolean };
      const check = (job.body as { mode?: string }).mode === "check";
      if (check) return d.found ? `Browser “${device}” found the post on ${on}: ${d.url ?? ""}` : `Browser “${device}” looked on ${on}: the post isn't there`;
      return d.repeated ? `Browser “${device}” had already posted this on ${on}: ${d.url ?? ""}` : `Browser “${device}” posted on ${on}: ${d.url ?? ""}`;
    }
    case "readMetrics":
      return `Browser “${device}” read a post's numbers on ${on}`;
    case "readTrends": {
      // (R1) never what was read, only where and how much
      const b = job.body as { platform: string; target: { kind: "hashtag" | "explore" | "competitor"; value: string } };
      const d = data as { items: unknown[]; pages: number };
      return `Browser “${device}” read ${targetTitle(b.platform, b.target.kind, b.target.value)}: ${d.items.length} public ${d.items.length === 1 ? "post" : "posts"} (${d.pages} ${d.pages === 1 ? "page" : "pages"})`;
    }
    case "readInsights": {
      // (R2) never the numbers, only which account and which pages
      const d = data as { pages: number; sources: string[] };
      return `Browser “${device}” read the insights of your ${on} account (${d.pages} ${d.pages === 1 ? "page" : "pages"}${d.sources.length ? `: ${d.sources.join(", ")}` : ""})`;
    }
    case "readComments": {
      // (R4) never the comments, only how many and where
      const d = data as { pages: number; posts: { comments: unknown[] }[] };
      const n = d.posts.reduce((a, p) => a + p.comments.length, 0);
      return `Browser “${device}” read the comments of ${d.pages} of your ${on} ${d.pages === 1 ? "post" : "posts"} (${n} ${n === 1 ? "comment" : "comments"})`;
    }
    case "postReply": {
      const d = data as { found: boolean; repeated?: boolean };
      const check = (job.body as { mode?: string }).mode === "check";
      if (check) return d.found ? `Browser “${device}” found the approved reply on ${on}` : `Browser “${device}” looked on ${on}: the reply isn't there`;
      return d.repeated ? `Browser “${device}” had already posted the approved reply on ${on}` : `Browser “${device}” posted the approved reply on ${on}`;
    }
    case "listAccounts": {
      const d = data as { accounts: unknown[] };
      return `Browser “${device}” found ${d.accounts.length} Page${d.accounts.length === 1 ? "" : "s"} or account${d.accounts.length === 1 ? "" : "s"}`;
    }
    default:
      return `Browser “${device}” answered a check`;
  }
}
