/* (X1) A fake ContentBee extension for tests: pairs over HTTP, keeps the socket like the real one (hello, heartbeat,
   token rotation, one job at a time, dedupe by key) and answers jobs with handlers the test sets. Uses Node's own
   WebSocket (Node ≥ 22), so the web e2e can use it too. Never touches a real platform. */
import { PROTOCOL_VERSION, parseServer, type BrowserPlatform, type Job, type ServerMsg } from "@contentbee/shared/rules/browser-protocol";

type Answer = { data: unknown } | { error: { code: string; message: string; stage?: "before_submit" | "after_submit" } };
export type JobHandler = (job: Job) => Answer | Promise<Answer>;

/** A made-up post link as each platform writes it. */
const POST_URL: Record<BrowserPlatform, (accountId: string, n: number | string) => string> = {
  facebook: (id, n) => `https://www.facebook.com/${id}/posts/${n}`,
  instagram: (_id, n) => `https://www.instagram.com/p/${n}`,
  linkedin: (_id, n) => `https://www.linkedin.com/feed/update/urn:li:share:${n}/`,
};

export class FakeExtension {
  token: string | null = null;
  deviceId: string | null = null;
  received: ServerMsg[] = [];
  jobs: Job[] = [];
  closeCode: number | null = null;
  /** Posts this "browser" made (key → result): a repeated key answers from here, never posting twice. */
  done = new Map<string, unknown>();
  posts: { key: string; caption: string; platform: string }[] = [];
  handlers: Partial<Record<Job["body"]["kind"], JobHandler>> = {};
  private ws: WebSocket | null = null;
  private beat: ReturnType<typeof setInterval> | null = null;
  private waiters: { test: (m: ServerMsg) => boolean; resolve: (m: ServerMsg) => void }[] = [];

  constructor(readonly o: { api: string; version?: string; browser?: "chrome" | "brave"; name?: string; heartbeatMs?: number }) {
    this.handlers = {
      ping: () => ({ data: { at: new Date().toISOString() } }),
      listAccounts: (job) => ({ data: { accounts: [], loggedIn: Object.fromEntries((job.body as Extract<Job["body"], { kind: "listAccounts" }>).platforms.map((p) => [p, true])) } }),
      publish: (job) => {
        const b = job.body as Extract<Job["body"], { kind: "publish" }>;
        if (b.mode === "check") {
          const hit = this.posts.find((p) => p.caption === b.caption && p.platform === b.platform);
          return { data: hit ? { found: true, url: POST_URL[b.platform](b.account.id, this.posts.indexOf(hit) + 1) } : { found: false } };
        }
        this.posts.push({ key: job.key, caption: b.caption, platform: b.platform });
        return { data: { found: true, postId: String(this.posts.length), url: POST_URL[b.platform](b.account.id, this.posts.length) } };
      },
      readMetrics: () => ({ data: { views: 120, likes: 9, comments: 2, shares: 1 } }),
      // (R1) a trend read: a few public posts with counts (the server cleans them again)
      readTrends: (job) => {
        const b = job.body as Extract<Job["body"], { kind: "readTrends" }>;
        const host = b.platform === "instagram" ? "https://www.instagram.com/p/" : "https://www.facebook.com/rival/posts/";
        const n = Math.max(0, b.maxPages - (b.platform === "instagram" ? 1 : 0)) || 1;
        return { data: { pages: b.platform === "instagram" ? b.maxPages : 1, items: Array.from({ length: n }, (_, i) => ({ url: `${host}T${this.jobs.length}x${i}/`, format: i % 2 ? "image" : "reel", likes: 1000 + i, comments: 10 + i, snippet: `Fresh bread daily! Thanks @friend${i} #bread`, hashtags: ["bread"], ...(i % 2 ? {} : { views: 20_000 + i, sound: "Original audio" }) })) } };
      },
      // (R2) the own account's insights: totals, the online hours (in the browser's time zone), the content split and
      // two of its own top posts (no names, no captions)
      readInsights: (job) => {
        const b = job.body as Extract<Job["body"], { kind: "readInsights" }>;
        const host = b.platform === "instagram" ? "https://www.instagram.com/p/" : `https://www.facebook.com/${b.account.id}/posts/`;
        const hours = Array.from({ length: 24 }, (_, h) => (h >= 19 && h <= 21 ? 100 : h >= 9 && h <= 22 ? 40 : 5));
        return {
          data: {
            pages: Math.min(b.maxPages, 3),
            sources: ["insights", "audience", "profile"],
            periodDays: 28,
            reach: 5400,
            engaged: 320,
            followers: 1250,
            followersChange: 42,
            activeHours: { tz: "UTC", hours, days: [100, 90, 80, 85, 70, 60, 55] },
            formats: [{ format: "reel", share: 64 }, { format: "image", share: 26 }, { format: "carousel", share: 10 }],
            topPosts: [{ url: `${host}OWN1/`, format: "reel", reach: 2100, likes: 140, comments: 12 }, { url: `${host}OWN2/`, format: "image", reach: 900, likes: 60, comments: 4 }],
            // (R2 fix) Business Suite shows viewers, no longer reach
            ...(b.platform === "facebook" ? { notes: ["viewers"] } : {}),
          },
        };
      },
    };
  }

  get wsUrl() {
    return this.o.api.replace(/^http/, "ws") + "/v1/extension/socket";
  }

  async pair(code: string, opts: { asNew?: boolean } = {}): Promise<{ status: number; body: Record<string, unknown> }> {
    const res = await fetch(`${this.o.api}/v1/extension/pair`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(this.token && !opts.asNew ? { authorization: `Bearer ${this.token}` } : {}) },
      body: JSON.stringify({ code, deviceName: this.o.name ?? "Chrome on Test", browser: this.o.browser ?? "chrome", extVersion: this.o.version ?? "1.0.0", v: PROTOCOL_VERSION }),
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.ok) {
      if (typeof body.token === "string") this.token = body.token;
      this.deviceId = String(body.deviceId);
    }
    return { status: res.status, body };
  }

  /** Opens the socket and says hello; resolves with the welcome, or null when the server closed it (see closeCode). */
  connect(token = this.token): Promise<Extract<ServerMsg, { t: "welcome" }> | null> {
    this.closeCode = null;
    return new Promise((resolve) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.onopen = () => ws.send(JSON.stringify({ t: "hello", v: PROTOCOL_VERSION, token: token ?? "x".repeat(40), ext: { version: this.o.version ?? "1.0.0", browser: this.o.browser ?? "chrome" } }));
      ws.onmessage = (ev) => {
        const m = parseServer(String(ev.data));
        if (!m) return;
        this.received.push(m);
        for (const w of [...this.waiters])
          if (w.test(m)) {
            this.waiters.splice(this.waiters.indexOf(w), 1);
            w.resolve(m);
          }
        if (m.t === "welcome") {
          this.beat = setInterval(() => ws.readyState === ws.OPEN && ws.send(JSON.stringify({ t: "ping" })), this.o.heartbeatMs ?? 5_000);
          resolve(m);
        }
        if (m.t === "rotate") {
          this.token = m.token;
          ws.send(JSON.stringify({ t: "rotated" }));
        }
        if (m.t === "revoked") this.token = null;
        if (m.t === "job") void this.run(m.job);
      };
      ws.onclose = (ev) => {
        this.closeCode = ev.code;
        if (this.beat) clearInterval(this.beat);
        resolve(null);
      };
      ws.onerror = () => {};
    });
  }

  /** Waits for a message from the server. */
  next(test: (m: ServerMsg) => boolean, ms = 10_000): Promise<ServerMsg> {
    const have = this.received.find(test);
    if (have) return Promise.resolve(have);
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("FakeExtension: no such message in time")), ms);
      this.waiters.push({
        test,
        resolve: (m) => {
          clearTimeout(t);
          resolve(m);
        },
      });
    });
  }

  private async run(job: Job) {
    this.jobs.push(job);
    const ws = this.ws!;
    const send = (m: object) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m));
    if (job.body.kind === "publish" && job.body.mode === "post" && this.done.has(job.key)) {
      return send({ t: "result", jobId: job.jobId, data: { ...(this.done.get(job.key) as object), repeated: true } });
    }
    send({ t: "progress", jobId: job.jobId, step: "started" });
    const a = await this.handlers[job.body.kind]!(job);
    if ("data" in a) {
      if (job.body.kind === "publish" && job.body.mode === "post") this.done.set(job.key, a.data);
      send({ t: "result", jobId: job.jobId, data: a.data });
    } else send({ t: "error", jobId: job.jobId, code: a.error.code, message: a.error.message, stage: a.error.stage ?? "before_submit" });
  }

  close() {
    if (this.beat) clearInterval(this.beat);
    this.ws?.close();
    this.ws = null;
  }
}
