/* (X1) The browser route on the real API with a fake extension over a real WebSocket: pairing (one-time code, wrong
   codes, rate limit), the socket's hello (bad token, old extension → update_required), publishing through the browser
   (offline → waiting → reconnect → published), a repeated job never posts twice, ui_changed stops with a clear reason,
   metrics "from the page", several workspaces on one browser, token rotation, and Disconnect (revoked). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditRepo, browserRepo, publishingRepo, schema, settingsRepo, withSystem, withWorkspace } from "@contentbee/db";
import { makePost } from "@contentbee/db/testing";
import { BrowserStatusSchema, PairCodeOutSchema, PublishJobSchema } from "@contentbee/shared/contract";
import { CLOSE, type Job, type ServerMsg } from "@contentbee/shared/rules/browser-protocol";
import { eq } from "drizzle-orm";
import { browserAdapter, collectMetrics } from "@contentbee/engine";
import { FakeExtension } from "../testing/fake-extension";
import { Agent, makeHarness, signUp, teamWorkspace, type Harness, type Role } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";
const PAGE = { platform: "facebook", id: "1029384756", name: "Test Bakery", handle: "testbakery", assetId: "1572860000000001", avatarUrl: "https://scontent.fbcdn.net/a.jpg" };
const IG = { platform: "instagram", id: "17841400000000001", name: "testbakery", handle: "testbakery", avatarUrl: null };

describe.skipIf(!run)("browser route (X1)", () => {
  let h: Harness;
  let api: string;
  let people: Record<Role, Awaited<ReturnType<typeof signUp>>>;
  const exts: FakeExtension[] = [];
  beforeAll(async () => {
    h = await makeHarness({ browser: { graceMs: 60 * 60_000, minExtensionVersion: "1.0.0", pairLimitMax: 40 } });
    api = await h.app.listen({ port: 0, host: "127.0.0.1" });
    people = { owner: await signUp(h.app), editor: await signUp(h.app), approver: await signUp(h.app), viewer: await signUp(h.app) };
  });
  afterAll(async () => {
    for (const x of exts) x.close();
    await h?.close();
  });

  const ext = (o: Partial<ConstructorParameters<typeof FakeExtension>[0]> = {}) => {
    const x = new FakeExtension({ api, heartbeatMs: 500, ...o });
    x.handlers.listAccounts = () => ({ data: { accounts: [PAGE, IG], loggedIn: { facebook: true, instagram: true } } });
    exts.push(x);
    return x;
  };
  const team = async () => {
    const t = await teamWorkspace(h.db.db, people, { planId: "growth", timezone: "UTC" });
    const as = (role: Role) => {
      const a = new Agent(h.app);
      a.cookies = new Map(people[role].agent.cookies);
      a.workspace = t.ws.id;
      return a;
    };
    return { ...t, as };
  };
  const audits = async (ws: string) => (await withWorkspace(h.db.db, ws, (s) => auditRepo.list(s))).map((e) => (e.detail as { what: string }).what);
  const until = async <T>(f: () => Promise<T | null | undefined | false>, ms = 8_000): Promise<T> => {
    const end = Date.now() + ms;
    for (;;) {
      const v = await f();
      if (v) return v;
      if (Date.now() > end) throw new Error("until: timed out");
      await new Promise((r) => setTimeout(r, 200));
    }
  };
  const work = async (ws: string) => {
    const mine = h.engine.queue.published.filter((p) => p.ref.workspaceId === ws);
    h.engine.queue.published.length = 0;
    h.engine.queue.published.push(...mine);
    return h.engine.runAll(20, ws);
  };
  /** Turns the browser route on (with the notice ticked) and shows a pairing code. */
  const code = async (a: Agent) => {
    expect((await a.post("/v1/browser/route", { route: "browser", understood: true })).statusCode).toBe(200);
    const r = await a.post("/v1/browser/pair-code");
    expect(r.statusCode, r.body).toBe(200);
    return PairCodeOutSchema.parse(r.json()).code;
  };
  const paired = async (t: Awaited<ReturnType<typeof team>>, x = ext()) => {
    const p = await x.pair(await code(t.as("owner")));
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    expect(await x.connect()).toBeTruthy();
    return x;
  };
  const linkPage = async (t: Awaited<ReturnType<typeof team>>) => {
    const owner = t.as("owner");
    await until(async () => BrowserStatusSchema.parse((await owner.get("/v1/browser")).json()).candidates.length > 0);
    const r = await owner.post("/v1/browser/accounts", { platform: "facebook", externalId: PAGE.id });
    expect(r.statusCode, r.body).toBe(200);
  };

  it("route setting needs the notice; only the owner can change it or show codes; roles can read the status", async () => {
    const t = await team();
    const s = BrowserStatusSchema.parse((await t.as("viewer").get("/v1/browser")).json());
    expect(s.route).toBe("api");
    expect(s.platforms.sort()).toEqual(["facebook", "instagram", "linkedin"]);
    expect(s.notices).toEqual({});
    expect((await t.as("owner").post("/v1/browser/route", { route: "browser" })).statusCode).toBe(422);
    expect((await t.as("owner").post("/v1/browser/pair-code")).statusCode).toBe(422);
    expect((await t.as("editor").post("/v1/browser/route", { route: "browser", understood: true })).statusCode).toBe(403);
    expect((await t.as("editor").post("/v1/browser/pair-code")).statusCode).toBe(403);
    const c = await code(t.as("owner"));
    expect(c).toMatch(/^TB-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const after = BrowserStatusSchema.parse((await t.as("viewer").get("/v1/browser")).json());
    expect(after.route).toBe("browser");
    expect(after.ackAt).toBeTruthy();
    expect(await audits(t.ws.id)).toEqual(expect.arrayContaining(["Accepted the risks of posting from the browser", "Showed a code to connect a browser"]));
  });

  it("pairing: a code works once; wrong codes fail; an old extension is told to update; the token is stored hashed", async () => {
    const t = await team();
    const c = await code(t.as("owner"));
    const old = ext({ version: "0.9.0" });
    const o = await old.pair(c);
    expect(o.status).toBe(422);
    expect(JSON.stringify(o.body)).toMatch(/update/i);
    expect((await ext().pair("TB-AAAA-AAAA")).status).toBe(422);
    const x = ext({ name: "Brave on Desk", browser: "brave" });
    const p = await x.pair(c.toLowerCase().replace(/-/g, " "));
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    expect(x.token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect((await ext().pair(c)).status).toBe(422); // used
    const dev = await withSystem(h.db.db, (s) => s.tx.select().from(schema.browserDevices).where(eq(schema.browserDevices.id, x.deviceId!)));
    expect(dev[0].tokenHash).not.toBe(x.token);
    expect(dev[0].name).toBe("Brave on Desk");
    expect(await audits(t.ws.id)).toContain("Connected a browser: Brave on Desk (brave, extension 1.0.0)");
  });

  it("pairing attempts are rate limited per IP", async () => {
    let last = 0;
    for (let i = 0; i < 42; i++) last = (await h.app.inject({ method: "POST", url: "/v1/extension/pair", payload: { code: "TB-ZZZZ-ZZZZ", deviceName: "x", browser: "chrome", extVersion: "1.0.0", v: 1 }, remoteAddress: "10.9.9.9" })).statusCode;
    expect(last).toBe(429);
  });

  it("socket: a wrong token is refused; an old extension gets update_required; a good one is welcomed and online", async () => {
    const t = await team();
    const bad = ext();
    expect(await bad.connect("y".repeat(43))).toBeNull();
    expect(bad.closeCode).toBe(CLOSE.auth);
    const x = await paired(t);
    const old = ext({ version: "0.9.0" });
    expect(await old.connect(x.token)).toBeNull();
    expect(old.closeCode).toBe(CLOSE.update);
    expect(old.received.some((m) => m.t === "update_required")).toBe(true);
    const s = await until(async () => {
      const st = BrowserStatusSchema.parse((await t.as("viewer").get("/v1/browser")).json());
      return st.devices[0]?.online && st.candidates.length ? st : null;
    });
    expect(s.devices[0].name).toBe("Chrome on Test");
    expect(s.candidates.map((c) => c.name).sort()).toEqual(["Test Bakery", "testbakery"]);
    expect(s.health.find((x) => x.platform === "facebook")!.state).toBe("noAccount");
  });

  it("publishing through the browser: offline → waiting → the browser comes back → published, audited, never twice", async () => {
    const t = await team();
    const x = await paired(t);
    await linkPage(t);
    x.close();
    await until(async () => !BrowserStatusSchema.parse((await t.as("viewer").get("/v1/browser")).json()).devices[0].online || null, 70_000).catch(() => null);
    // presence is "connected" in the database; after close it is off at once
    const post = await makePost(h.db.db, t.ws.id, "scheduled", { scheduledAt: new Date("2026-04-08T12:00:00Z"), platforms: ["facebook"], format: "text" });
    expect((await t.as("owner").post(`/v1/posts/${post.id}/publish-now`)).statusCode).toBe(200);
    expect(new Set(await work(t.ws.id))).toEqual(new Set(["waiting"]));
    const job = PublishJobSchema.parse((await t.as("viewer").get("/v1/publishing/jobs")).json().find((j: { postId: string }) => j.postId === post.id));
    expect(job.state).toBe("queued");
    expect(JSON.stringify(job)).toMatch(/Waiting for your browser/);
    // the browser comes back: the waiting post is woken and published through it
    expect(await x.connect()).toBeTruthy();
    const results = await until(async () => {
      const r = await work(t.ws.id);
      return r.includes("published") ? r : null;
    }, 15_000);
    expect(results).toContain("published");
    expect(x.posts).toHaveLength(1);
    // The job carries the Page's asset id from the browser's scan (the extension opens Business Suite's composer with it).
    const sent = x.jobs.find((j) => j.body.kind === "publish" && j.body.mode === "post")?.body as Extract<Job["body"], { kind: "publish" }>;
    expect(sent.account).toMatchObject({ id: PAGE.id, assetId: PAGE.assetId });
    const done = PublishJobSchema.parse((await t.as("viewer").get("/v1/publishing/jobs")).json().find((j: { postId: string }) => j.postId === post.id));
    expect(done.state).toBe("published");
    expect(done.url).toMatch(/^https:\/\/www\.facebook\.com\//);
    expect((await audits(t.ws.id)).some((a) => /^Browser “Chrome on Test” posted on Facebook: https:/.test(a))).toBe(true);
    // the same job key again (a retry after a crash) answers from the extension's record, never a second post
    const again = await withWorkspace(h.db.db, t.ws.id, (s) => browserRepo.recentJobs(s, 20));
    expect(again.filter((j) => j.kind === "publish" && j.state === "done")).toHaveLength(1);
  }, 120_000);

  it("ui_changed stops with a clear reason and no retry storm", async () => {
    const t = await team();
    const x = await paired(t);
    await linkPage(t);
    x.handlers.publish = () => ({ error: { code: "ui_changed", message: "The Create post button wasn't found." } });
    const post = await makePost(h.db.db, t.ws.id, "scheduled", { scheduledAt: new Date("2026-04-08T12:00:00Z"), platforms: ["facebook"], format: "text" });
    expect((await t.as("owner").post(`/v1/posts/${post.id}/publish-now`)).statusCode).toBe(200);
    expect(await work(t.ws.id)).toEqual(["failed"]);
    const job = PublishJobSchema.parse((await t.as("viewer").get("/v1/publishing/jobs")).json().find((j: { postId: string }) => j.postId === post.id));
    expect(job.state).toBe("failed");
    expect(JSON.stringify(job)).toMatch(/Facebook/);
    expect((await audits(t.ws.id)).some((a) => /stopped on Facebook \(publish\): ui_changed/.test(a))).toBe(true);
    expect(x.posts).toHaveLength(0);
  }, 60_000);

  it("a post the browser may have made (after Post was pressed) is looked for before any second try", async () => {
    const t = await team();
    const x = await paired(t);
    await linkPage(t);
    let first = true;
    const base = x.handlers.publish!;
    x.handlers.publish = async (job) => {
      const a = await base(job);
      if (first && job.body.kind === "publish" && job.body.mode === "post") {
        first = false;
        return { error: { code: "timeout", message: "The page didn't confirm the post.", stage: "after_submit" } };
      }
      return a;
    };
    const post = await makePost(h.db.db, t.ws.id, "scheduled", { scheduledAt: new Date("2026-04-08T12:00:00Z"), platforms: ["facebook"], format: "text" });
    expect((await t.as("owner").post(`/v1/posts/${post.id}/publish-now`)).statusCode).toBe(200);
    const all: string[] = [];
    await until(async () => {
      all.push(...(await work(t.ws.id)));
      return all.includes("published") || null;
    }, 20_000);
    expect(x.posts).toHaveLength(1); // it was found ("check"), not posted again
    expect(x.jobs.some((j) => j.body.kind === "publish" && j.body.mode === "check")).toBe(true);
  }, 60_000);

  describe("(round 9, live double posts) a pressed post that can't be confirmed is never posted again by itself", () => {
    /** The browser pressed Post but couldn't confirm it, and the page check doesn't find it either. */
    const unconfirmed = async () => {
      const t = await team();
      const x = await paired(t);
      await linkPage(t);
      const base = x.handlers.publish!;
      x.handlers.publish = async (job) => {
        if (job.body.kind === "publish" && job.body.mode === "post" && !x.jobs.some((j) => j !== job && j.body.kind === "publish" && j.body.mode === "post"))
          return { error: { code: "ui_changed", message: "The post was shared, but its link couldn't be found on the profile.", stage: "after_submit" } };
        return base(job);
      };
      const post = await makePost(h.db.db, t.ws.id, "scheduled", { scheduledAt: new Date("2026-04-08T12:00:00Z"), platforms: ["facebook"], format: "text" });
      expect((await t.as("owner").post(`/v1/posts/${post.id}/publish-now`)).statusCode).toBe(200);
      const all: string[] = [];
      await until(async () => {
        all.push(...(await work(t.ws.id)));
        return all.includes("failed") || null;
      }, 20_000);
      const jobOf = async () => PublishJobSchema.parse((await t.as("viewer").get("/v1/publishing/jobs")).json().find((j: { postId: string }) => j.postId === post.id));
      const postMode = () => x.jobs.filter((j) => j.body.kind === "publish" && j.body.mode === "post");
      return { t, x, post, jobOf, postMode };
    };

    it("submit → the check finds nothing → held for a person, with no second post and no automatic retry", async () => {
      const { t, x, post, jobOf, postMode } = await unconfirmed();
      expect(postMode()).toHaveLength(1);
      expect(x.jobs.some((j) => j.body.kind === "publish" && j.body.mode === "check")).toBe(true);
      const job = await jobOf();
      expect(job).toMatchObject({ state: "failed", needsCheck: true });
      expect(job.attempts.at(-1)!.result).toBe("We pressed Publish on Facebook but couldn't confirm the post. Check your page, then choose “It's there” or “Post again”.");
      // nothing more happens by itself
      for (let i = 0; i < 3; i++) await work(t.ws.id);
      await new Promise((r) => setTimeout(r, 1_500));
      expect(postMode()).toHaveLength(1);
      // a plain Retry (and Telegram's) is refused: only "Post again" may post again
      const plain = await t.as("owner").post(`/v1/publishing/jobs/${job.id}/retry`, {});
      expect(plain.statusCode).toBe(409);
      expect(plain.json().error.message).toMatch(/couldn't confirm the post/);
      // the server's own guard: the browser adapter refuses another post for this job without a person's action
      const key = (await withWorkspace(h.db.db, t.ws.id, (s) => publishingRepo.get(s, job.id)))!.idempotencyKey;
      const r = await browserAdapter(h.engine.e, t.ws.id, "facebook", null).publish({ id: post.id, platform: "facebook", format: "text", caption: "x", media: [] }, { id: PAGE.id, name: PAGE.name, handle: PAGE.handle } as never, `${key}:d2`);
      expect(r).toMatchObject({ ok: false, code: "needs_check" });
      expect(postMode()).toHaveLength(1);
      expect(x.posts).toHaveLength(0);
      // every step the browser reported is kept on the job's row, with its time (not only the last one)
      const row = (await withWorkspace(h.db.db, t.ws.id, (s) => s.tx.select().from(schema.browserJobs).where(eq(schema.browserJobs.workspaceId, t.ws.id)))).find((b) => b.kind === "publish" && (b.body as { mode: string }).mode === "post")!;
      expect(row.steps).toEqual([{ at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/), step: "started" }]);
    }, 60_000);

    it("“It's there” with a link marks it published", async () => {
      const { t, post, jobOf, postMode } = await unconfirmed();
      const job = await jobOf();
      const bad = await t.as("owner").post(`/v1/publishing/jobs/${job.id}/confirm`, { url: "not a link" });
      expect(bad.statusCode).toBe(422);
      const r = await t.as("owner").post(`/v1/publishing/jobs/${job.id}/confirm`, { url: "https://www.facebook.com/photo/?fbid=122114508351573362" });
      expect(r.statusCode, r.body).toBe(200);
      expect(PublishJobSchema.parse(r.json())).toMatchObject({ state: "published", url: "https://www.facebook.com/photo/?fbid=122114508351573362" });
      expect((await t.as("viewer").get(`/v1/posts/${post.id}`)).json().status).toBe("published");
      expect(postMode()).toHaveLength(1);
      expect(await audits(t.ws.id)).toEqual(expect.arrayContaining([expect.stringMatching(/^Confirmed “.*” is on Facebook: https:\/\/www\.facebook\.com\/photo/)]));
      // a published job can't be confirmed again
      expect((await t.as("owner").post(`/v1/publishing/jobs/${job.id}/confirm`, {})).statusCode).toBe(409);
    }, 60_000);

    it("“Post again” makes exactly one new dispatch, as its own browser job, audited", async () => {
      const { t, x, post, jobOf, postMode } = await unconfirmed();
      const job = await jobOf();
      const r = await t.as("owner").post(`/v1/publishing/jobs/${job.id}/retry`, { repost: true });
      expect(r.statusCode, r.body).toBe(200);
      await until(async () => (await work(t.ws.id)).includes("published") || null, 20_000);
      expect(postMode()).toHaveLength(2);
      expect(new Set(postMode().map((j) => j.key)).size).toBe(2); // each dispatch is its own row and key
      expect(x.posts).toHaveLength(1);
      expect((await t.as("viewer").get(`/v1/posts/${post.id}`)).json().status).toBe("published");
      const rows = await withWorkspace(h.db.db, t.ws.id, (s) => s.tx.select().from(schema.browserJobs).where(eq(schema.browserJobs.workspaceId, t.ws.id)));
      expect(rows.filter((b) => b.kind === "publish" && (b.body as { mode: string }).mode === "post")).toHaveLength(2);
      expect(await audits(t.ws.id)).toEqual(expect.arrayContaining([expect.stringMatching(/^Chose “Post again” for “.*” on Facebook after an unconfirmed post$/)]));
      // and nothing more after it
      for (let i = 0; i < 2; i++) await work(t.ws.id);
      expect(postMode()).toHaveLength(2);
    }, 60_000);
  });

  it("metrics are read from the page and marked as such", async () => {
    const t = await team();
    const x = await paired(t);
    await linkPage(t);
    const post = await makePost(h.db.db, t.ws.id, "scheduled", { scheduledAt: new Date("2026-04-08T12:00:00Z"), platforms: ["facebook"], format: "text" });
    await t.as("owner").post(`/v1/posts/${post.id}/publish-now`);
    await until(async () => (await work(t.ws.id)).includes("published") || null, 15_000);
    const jobs = await withWorkspace(h.db.db, t.ws.id, (s) => publishingRepo.list(s));
    const pj = jobs.find((j) => j.postId === post.id)!;
    expect((pj.checkpoint as { route?: string }).route).toBe("browser");
    expect(await collectMetrics(h.engine.e, { workspaceId: t.ws.id, jobId: pj.id, window: "24h" })).toBe(true);
    const read = x.jobs.find((j) => j.body.kind === "readMetrics")!;
    expect(read.body).toMatchObject({ kind: "readMetrics", platform: "facebook", url: expect.stringMatching(/^https:\/\/www\.facebook\.com\//) });
    const rows = await withSystem(h.db.db, (s) => s.tx.select().from(schema.postMetrics).where(eq(schema.postMetrics.jobId, pj.id)));
    expect(rows).toHaveLength(1);
    expect(rows[0].source).toBe("browser");
    expect(rows[0].reach).toBe(120); // views stand in for reach on the page
    const after = PublishJobSchema.parse((await t.as("viewer").get("/v1/publishing/jobs")).json().find((j: { postId: string }) => j.postId === post.id));
    expect(JSON.stringify(after)).toMatch(/from the page/);
  }, 60_000);

  it("one browser serves several workspaces (an agency); each pairing is its own link; Disconnect revokes only that one", async () => {
    const a = await team();
    const b = await team();
    const x = await paired(a);
    const p = await x.pair(await code(b.as("owner")));
    expect(p.status).toBe(200);
    expect(p.body.token).toBeUndefined(); // the same device, no new token
    x.close();
    const w = await x.connect();
    expect(w!.workspaces.map((z) => z.id).sort()).toEqual([a.ws.id, b.ws.id].sort());
    expect((await a.as("editor").del(`/v1/browser/devices/${x.deviceId}`)).statusCode).toBe(403);
    expect((await a.as("owner").del(`/v1/browser/devices/${x.deviceId}`)).statusCode).toBe(200);
    expect(BrowserStatusSchema.parse((await a.as("viewer").get("/v1/browser")).json()).devices).toHaveLength(0);
    expect(BrowserStatusSchema.parse((await b.as("viewer").get("/v1/browser")).json()).devices).toHaveLength(1);
    expect(x.received.some((m) => m.t === "revoked")).toBe(false);
    // the last workspace disconnects: the browser is told and its token stops working
    expect((await b.as("owner").del(`/v1/browser/devices/${x.deviceId}`)).statusCode).toBe(200);
    await x.next((m) => m.t === "revoked");
    const again = ext();
    expect(await again.connect(x.token ?? "z".repeat(43))).toBeNull();
    expect(await audits(a.ws.id)).toContain("Disconnected a browser: Chrome on Test");
  });

  it("tokens rotate: an old token gets a new one; the new one works and the old one stops after the grace", async () => {
    const t = await team();
    const x = await paired(t);
    const first = x.token!;
    x.close();
    await withSystem(h.db.db, (s) => s.tx.update(schema.browserDevices).set({ tokenRotatedAt: new Date("2020-01-01T00:00:00Z") }).where(eq(schema.browserDevices.id, x.deviceId!)));
    expect(await x.connect()).toBeTruthy();
    await x.next((m) => m.t === "rotate");
    expect(x.token).not.toBe(first);
    x.close();
    expect(await x.connect()).toBeTruthy();
    x.close();
  });

  it("Pause browser posting holds jobs; the kill switch (env) too", async () => {
    const t = await team();
    const x = await paired(t);
    await linkPage(t);
    expect((await t.as("owner").post("/v1/browser/pause", { paused: true })).statusCode).toBe(200);
    const post = await makePost(h.db.db, t.ws.id, "scheduled", { scheduledAt: new Date("2026-04-08T12:00:00Z"), platforms: ["facebook"], format: "text" });
    await t.as("owner").post(`/v1/posts/${post.id}/publish-now`);
    expect(new Set(await work(t.ws.id))).toEqual(new Set(["waiting"]));
    expect(x.posts).toHaveLength(0);
    expect((await t.as("owner").post("/v1/browser/pause", { paused: false })).statusCode).toBe(200);
    await until(async () => (await work(t.ws.id)).includes("published") || null, 15_000);
    expect(x.posts).toHaveLength(1);
    expect(await audits(t.ws.id)).toEqual(expect.arrayContaining(["Paused browser posting", "Resumed browser posting"]));
  }, 60_000);

  it("a pause lifted outside the API reaches a connected browser at once; account scans go even while paused (live 2026-12-22)", async () => {
    const t = await team();
    const x = await paired(t);
    await linkPage(t);
    // Paused straight in the database (not through this API process), and the browser connects while it is paused
    // (live: a computer restart). The gateway's hello-time copy ("paused") must not count once the pause is lifted.
    await h.db.db.update(schema.workspaces).set({ browserPaused: true }).where(eq(schema.workspaces.id, t.ws.id));
    x.close();
    expect(await x.connect()).toBeTruthy();
    const scans = x.jobs.filter((j) => j.body.kind === "listAccounts").length;
    await withWorkspace(h.db.db, t.ws.id, (s) =>
      browserRepo.createJob(s, { kind: "listAccounts", key: `scan-while-paused:${x.deviceId}`, deviceId: x.deviceId!, body: { kind: "listAccounts", platforms: ["facebook"] }, expiresAt: new Date(Date.now() + 120_000) }),
    );
    await until(async () => x.jobs.filter((j) => j.body.kind === "listAccounts").length > scans || null);
    const post = await makePost(h.db.db, t.ws.id, "scheduled", { scheduledAt: new Date("2026-04-08T12:00:00Z"), platforms: ["facebook"], format: "text" });
    await t.as("owner").post(`/v1/posts/${post.id}/publish-now`);
    await work(t.ws.id);
    await new Promise((r) => setTimeout(r, 2_500));
    expect(x.posts).toHaveLength(0);
    await h.db.db.update(schema.workspaces).set({ browserPaused: false }).where(eq(schema.workspaces.id, t.ws.id));
    await until(async () => (await work(t.ws.id)).includes("published") || null, 15_000);
    expect(x.posts).toHaveLength(1);
  }, 60_000);

  it("(AD2) staff switch browser posting off: connected browsers are told at once and nothing goes out; on again, the waiting post goes", async () => {
    const t = await team();
    const x = await paired(t);
    await linkPage(t);
    const flip = async (on: boolean) => {
      await withSystem(h.db.db, (s) => settingsRepo.put(s, "switches", { browser_posting: on }, null, h.clock.now()));
      await h.settings.refresh();
    };
    // the real extension keeps what the last welcome said, and refuses jobs while it says "paused"
    const paused = () => x.received.filter((m): m is Extract<ServerMsg, { t: "welcome" }> => m.t === "welcome").at(-1)!.paused;
    expect(paused()).toBe(false);
    try {
      await flip(false);
      await until(async () => paused() || null);
      expect(BrowserStatusSchema.parse((await t.as("owner").get("/v1/browser")).json()).switchedOff).toBe(true);
      const post = await makePost(h.db.db, t.ws.id, "scheduled", { scheduledAt: new Date("2026-04-08T12:00:00Z"), platforms: ["facebook"], format: "text" });
      await t.as("owner").post(`/v1/posts/${post.id}/publish-now`);
      expect(new Set(await work(t.ws.id))).toEqual(new Set(["waiting"]));
      await new Promise((r) => setTimeout(r, 1_500));
      expect(x.posts).toHaveLength(0);
      await flip(true);
      await until(async () => !paused() || null);
      await until(async () => (await work(t.ws.id)).includes("published") || null, 15_000);
      expect(x.posts).toHaveLength(1);
      expect(x.closeCode, "it stayed connected").toBeNull();
    } finally {
      await withSystem(h.db.db, (s) => settingsRepo.clear(s, "switches"));
      await h.settings.refresh();
    }
  }, 60_000);

  it("no browser for longer than the grace window: the post fails with a clear fix (and the usual failure alert)", async () => {
    const t = await team();
    const x = await paired(t);
    await linkPage(t);
    x.close();
    const post = await makePost(h.db.db, t.ws.id, "scheduled", { scheduledAt: new Date("2026-04-08T12:00:00Z"), platforms: ["facebook"], format: "text" });
    await t.as("owner").post(`/v1/posts/${post.id}/publish-now`);
    expect(new Set(await work(t.ws.id))).toEqual(new Set(["waiting"]));
    h.clock.tick("2h");
    expect(await work(t.ws.id)).toContain("failed");
    const job = PublishJobSchema.parse((await t.as("viewer").get("/v1/publishing/jobs")).json().find((j: { postId: string }) => j.postId === post.id));
    expect(job.state).toBe("failed");
    expect(JSON.stringify(job)).toMatch(/No browser with the TrendBerry extension was online, so nothing was posted/);
  }, 60_000);

  it("the daily cap per account: an extra post waits for room instead of posting or failing", async () => {
    const t = await team();
    const x = await paired(t);
    await linkPage(t);
    const cfg = h.engine.e.browser!.config;
    const cap = cfg.dailyCap;
    cfg.dailyCap = 1;
    try {
      const posts: Awaited<ReturnType<typeof makePost>>[] = [];
      for (let i = 0; i < 2; i++) posts.push(await makePost(h.db.db, t.ws.id, "scheduled", { scheduledAt: new Date("2026-04-08T12:00:00Z"), platforms: ["facebook"], format: "text" }));
      await t.as("owner").post(`/v1/posts/${posts[0].id}/publish-now`);
      await until(async () => (await work(t.ws.id)).includes("published") || null, 15_000);
      await t.as("owner").post(`/v1/posts/${posts[1].id}/publish-now`);
      expect(new Set(await work(t.ws.id))).toEqual(new Set(["waiting"]));
      expect(x.posts).toHaveLength(1);
      const job = PublishJobSchema.parse((await t.as("viewer").get("/v1/publishing/jobs")).json().find((j: { postId: string }) => j.postId === posts[1].id));
      expect(job.state).toBe("queued");
      expect(JSON.stringify(job)).toMatch(/posting limit/);
    } finally {
      cfg.dailyCap = cap;
    }
  }, 60_000);
});
