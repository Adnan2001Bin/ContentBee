/* A fake ContentBee server for the driver tests: POST /v1/extension/pair, GET /v1/extension/media/<token> (device token
   required) and the WebSocket /v1/extension/socket speaking the real protocol (zod-checked both ways). */
import { createServer, type Server } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { parseClient, PROTOCOL_VERSION, versionAtLeast, type ClientMsg, type Job, type ServerMsg } from "@contentbee/shared/rules/browser-protocol";

export const WS_ID = "0193f0a0-0000-7000-8000-000000000001";
export const DEVICE_ID = "0193f0a0-0000-7000-8000-0000000000d1";
export const GOOD_CODE = "CB-ABCD-2345";

type Final = Extract<ClientMsg, { t: "result" | "error" }>;

export class FakeServer {
  readonly received: ClientMsg[] = [];
  /** Anything the extension sent that breaks the protocol (must stay empty). */
  readonly invalid: string[] = [];
  readonly media = new Map<string, { body: Buffer; mime: string }>();
  token = "tok_" + "x".repeat(40);
  dailyCap = 50;
  /** When set, an older extension is told to update (close 4426). */
  minVersion: string | null = null;
  sockets = new Set<WebSocket>();
  private http: Server;
  private wss: WebSocketServer;
  private waiters = new Map<string, (m: Final) => void>();
  private helloWaiters: (() => void)[] = [];
  mediaHits = 0;
  pairs = 0;

  constructor(readonly port: number) {
    this.http = createServer((req, res) => {
      const url = new URL(req.url ?? "/", `http://localhost:${port}`);
      if (req.method === "POST" && url.pathname === "/v1/extension/pair") {
        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          const b = JSON.parse(body || "{}") as { code?: string };
          if (b.code?.toUpperCase().replace(/\s/g, "") !== GOOD_CODE) {
            res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: { code: "invalid", message: "That code is wrong or has expired. Make a new code in ContentBee." } }));
            return;
          }
          this.pairs++;
          const already = req.headers.authorization === `Bearer ${this.token}`;
          res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ deviceId: DEVICE_ID, ...(already ? {} : { token: this.token }), workspace: { id: WS_ID, name: "Bee Bakery" } }));
        });
        return;
      }
      const m = /^\/v1\/extension\/media\/([\w-]+)$/.exec(url.pathname);
      if (req.method === "GET" && m) {
        const file = this.media.get(m[1]);
        if (req.headers.authorization !== `Bearer ${this.token}` || !file) {
          res.writeHead(404).end();
          return;
        }
        this.mediaHits++;
        res.writeHead(200, { "content-type": file.mime }).end(file.body);
        return;
      }
      res.writeHead(404).end();
    });
    this.wss = new WebSocketServer({ server: this.http, path: "/v1/extension/socket" });
    this.wss.on("connection", (sock) => {
      sock.on("message", (raw) => {
        const msg = parseClient(raw.toString());
        if (!msg) {
          this.invalid.push(raw.toString().slice(0, 300));
          return;
        }
        this.received.push(msg);
        if (msg.t === "hello") {
          if (msg.token !== this.token) return sock.close(4401);
          if (this.minVersion && !versionAtLeast(msg.ext.version, this.minVersion)) {
            this.send(sock, { t: "update_required", min: this.minVersion });
            return sock.close(4426);
          }
          this.sockets.add(sock);
          sock.on("close", () => this.sockets.delete(sock));
          this.send(sock, { t: "welcome", v: PROTOCOL_VERSION, deviceId: DEVICE_ID, workspaces: [{ id: WS_ID, name: "Bee Bakery", paused: false }], heartbeatMs: 20_000, dailyCap: this.dailyCap, paused: false });
          this.helloWaiters.splice(0).forEach((f) => f());
        } else if (msg.t === "ping") this.send(sock, { t: "pong" });
        else if (msg.t === "result" || msg.t === "error") {
          this.waiters.get(msg.jobId)?.(msg);
          this.waiters.delete(msg.jobId);
        }
      });
    });
  }

  start() {
    return new Promise<void>((r) => this.http.listen(this.port, "127.0.0.1", () => r()));
  }
  async stop() {
    for (const s of this.sockets) s.terminate();
    await new Promise<void>((r) => this.wss.close(() => r()));
    await new Promise<void>((r) => this.http.close(() => r()));
  }

  connected(timeoutMs = 20_000) {
    if (this.sockets.size) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("the extension never said hello")), timeoutMs);
      this.helloWaiters.push(() => {
        clearTimeout(t);
        resolve();
      });
    });
  }

  private send(sock: WebSocket, m: ServerMsg) {
    sock.send(JSON.stringify(m));
  }

  /** Sends a job to the (first) connected extension and waits for its result or error. */
  run(job: Omit<Job, "workspaceId" | "expiresAt"> & Partial<Pick<Job, "expiresAt">>, timeoutMs = 90_000): Promise<Final> {
    const sock = [...this.sockets][0];
    if (!sock) throw new Error("no extension connected");
    const full: Job = { workspaceId: WS_ID, expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(), ...job };
    return new Promise<Final>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`job ${job.jobId} timed out in the test`)), timeoutMs);
      this.waiters.set(job.jobId, (m) => {
        clearTimeout(t);
        resolve(m);
      });
      this.send(sock, { t: "job", job: full });
    });
  }

  /** Gives the connected extension a new token (it must store it and answer "rotated"). */
  rotate(next: string) {
    for (const s of this.sockets) this.send(s, { t: "rotate", token: next });
    this.token = next;
  }
  revoke() {
    for (const s of this.sockets) {
      this.send(s, { t: "revoked" });
      s.close(4401);
    }
  }
  /** Drops every connection as a restart would (the extension reconnects with backoff). */
  drop() {
    for (const s of this.sockets) s.terminate();
    this.sockets.clear();
  }

  progressOf(jobId: string) {
    return this.received.filter((m): m is Extract<ClientMsg, { t: "progress" }> => m.t === "progress" && m.jobId === jobId).map((m) => m.step);
  }
}
