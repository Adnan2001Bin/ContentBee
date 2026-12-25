/* (LI1) A platform whose only route is the person's own browser (LinkedIn) on the real API, with a fake extension over a
   real WebSocket: its own risk notice comes before anything opens it (a browser's own look, a scan, a link); only an
   extension that knows it gets jobs that name it; a scan of it alone keeps what is known of the other platforms; a page
   or the personal profile can be linked; posts, checks, numbers, comments and approved replies go through the browser
   whatever route the other platforms use; and a workspace that doesn't use it sees nothing of it. Never a real platform. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runQueued } from "@contentbee/ai";
import { uuidv7 } from "@contentbee/config";
import { accountsRepo, auditRepo, browserRepo, publishingRepo, schema, withSystem, withWorkspace } from "@contentbee/db";
import { makePost } from "@contentbee/db/testing";
import { collectMetrics, trendTick } from "@contentbee/engine";
import { BrowserStatusSchema, CommentListSchema, ContentItemSchema, PairCodeOutSchema, PublishJobSchema, SocialAccountSchema } from "@contentbee/shared/contract";
import type { Job, JobKind } from "@contentbee/shared/rules/browser-protocol";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { FakeExtension } from "../testing/fake-extension";
import { Agent, makeHarness, signUp, teamWorkspace, type Harness, type Role } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";
const KNOWS = "1.0.25";
const FB = { platform: "facebook", id: "1029384756", name: "Test Bakery", handle: "testbakery", assetId: "1572860000000001", avatarUrl: null };
const PAGE = { platform: "linkedin", id: "700100200", name: "Test Studio", handle: "test-studio", type: "page", avatarUrl: "https://media.licdn.com/dms/image/v2/logo.png" };
const ME = { platform: "linkedin", id: "in:test-person", name: "Test Person", handle: "test-person", type: "profile", avatarUrl: null };
const POST_URL = "https://www.linkedin.com/feed/update/urn:li:share:700/";

describe.skipIf(!run)("a platform that works only through the browser (LinkedIn, LI1)", () => {
  let h: Harness;
  let api: string;
  let people: Record<Role, Awaited<ReturnType<typeof signUp>>>;
  const exts: FakeExtension[] = [];
  beforeAll(async () => {
    h = await makeHarness({ ai: true, browser: { graceMs: 60 * 60_000, minExtensionVersion: "1.0.0", pairLimitMax: 60, trends: { dailyPages: 10, fast: true } } });
    api = await h.app.listen({ port: 0, host: "127.0.0.1" });
    people = { owner: await signUp(h.app), editor: await signUp(h.app), approver: await signUp(h.app), viewer: await signUp(h.app) };
  });
  afterAll(async () => {
    for (const x of exts) x.close();
    await h?.close();
  });

  const until = async <T>(f: () => Promise<T | null | undefined | false>, ms = 10_000): Promise<T> => {
    const end = Date.now() + ms;
    for (;;) {
      const v = await f();
      if (v) return v;
      if (Date.now() > end) throw new Error("until: timed out");
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  const quiet = (ms = 600) => new Promise((r) => setTimeout(r, ms));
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
  type Team = Awaited<ReturnType<typeof team>>;
  const ext = (version = KNOWS) => {
    const x = new FakeExtension({ api, version, heartbeatMs: 500 });
    x.handlers.listAccounts = (job) => {
      const { platforms } = job.body as Extract<Job["body"], { kind: "listAccounts" }>;
      return { data: { accounts: [FB, PAGE, ME].filter((a) => (platforms as string[]).includes(a.platform)), loggedIn: Object.fromEntries(platforms.map((p) => [p, true])) } };
    };
    exts.push(x);
    return x;
  };
  const status = async (t: Team, role: Role = "viewer") => BrowserStatusSchema.parse((await t.as(role).get("/v1/browser")).json());
  const notice = (t: Team, role: Role = "owner") => t.as(role).post("/v1/browser/notice", { platform: "linkedin", understood: true });
  const look = (t: Team) => t.as("owner").post("/v1/browser/scan", { platform: "linkedin" });
  const link = (t: Team, externalId: string, platform = "linkedin") => t.as("owner").post("/v1/browser/accounts", { platform, externalId });
  const audits = async (t: Team) => (await withWorkspace(h.db.db, t.ws.id, (s) => auditRepo.list(s))).map((e) => (e.detail as { what: string }).what);
  const kinds = <K extends JobKind>(x: FakeExtension, kind: K) => x.jobs.filter((j) => j.body.kind === kind).map((j) => j.body as Extract<Job["body"], { kind: K }>);
  const looks = (x: FakeExtension) => kinds(x, "listAccounts").map((b) => b.platforms);
  const pair = async (t: Team, x: FakeExtension) => {
    const r = await t.as("owner").post("/v1/browser/pair-code");
    expect(r.statusCode, r.body).toBe(200);
    const p = await x.pair(PairCodeOutSchema.parse(r.json()).code);
    expect(p.status, JSON.stringify(p.body)).toBe(200);
  };
  /** A browser that knows LinkedIn, paired after its notice only (the other platforms stay on their own route), with
   *  the Company Page linked. */
  const connected = async (externalId = PAGE.id) => {
    const t = await team();
    expect((await notice(t)).statusCode).toBe(200);
    const x = ext();
    await pair(t, x);
    expect(await x.connect()).toBeTruthy();
    expect((await look(t)).statusCode).toBe(200);
    await until(async () => (await status(t)).candidates.some((c) => c.id === externalId));
    const r = await link(t, externalId);
    expect(r.statusCode, r.body).toBe(200);
    return { t, x, account: SocialAccountSchema.parse(r.json()) };
  };
  const work = async (ws: string) => {
    const mine = h.engine.queue.published.filter((p) => p.ref.workspaceId === ws);
    h.engine.queue.published.length = 0;
    h.engine.queue.published.push(...mine);
    return h.engine.runAll(20, ws);
  };
  const jobOf = async (t: Team, postId: string) => PublishJobSchema.parse((await t.as("viewer").get("/v1/publishing/jobs")).json().find((j: { postId: string }) => j.postId === postId));
  const textPost = (t: Team, platforms = ["linkedin"]) => makePost(h.db.db, t.ws.id, "scheduled", { scheduledAt: new Date("2026-04-08T12:00:00Z"), platforms, format: "text" });

  it("its notice comes first: no look, no scan and no link before it; then a page or the profile can be picked", async () => {
    const t = await team();
    const owner = t.as("owner");
    expect((await owner.post("/v1/browser/route", { route: "browser", understood: true })).statusCode).toBe(200);
    const x = ext();
    await pair(t, x);
    expect(await x.connect()).toBeTruthy();
    await until(async () => (await status(t)).candidates.length > 0);
    // the browser looked by itself, and not there: the general notice doesn't cover it
    expect(looks(x).length).toBeGreaterThan(0);
    expect(looks(x).flat()).not.toContain("linkedin");
    for (const r of [await look(t), await link(t, PAGE.id)]) {
      expect(r.statusCode).toBe(422);
      expect(r.json().error.message).toBe("Read the notice about LinkedIn and tick “I understand” first.");
    }
    // only the owner accepts it, in full, and only where there is one
    expect((await notice(t, "editor")).statusCode).toBe(403);
    expect((await owner.post("/v1/browser/notice", { platform: "linkedin" })).statusCode).toBe(422);
    expect((await owner.post("/v1/browser/notice", { platform: "facebook", understood: true })).json().error.message).toBe("Facebook has no notice of its own.");
    expect((await status(t)).notices).toEqual({});
    const yes = await notice(t);
    expect(yes.statusCode, yes.body).toBe(200);
    expect(BrowserStatusSchema.parse(yes.json()).notices.linkedin).toMatch(/^2026-04-06T\d\d:\d\d$/);
    expect(await audits(t)).toContain("Accepted the risks of using LinkedIn from the browser");
    // the look at one platform: only there, and what is known of the others stays
    expect((await look(t)).json()).toEqual({ started: 1 });
    const s = await until(async () => {
      const st = await status(t);
      return st.candidates.some((c) => c.platform === "linkedin") ? st : null;
    });
    expect(looks(x).at(-1)).toEqual(["linkedin"]);
    expect(looks(x).filter((l) => l.includes("linkedin"))).toHaveLength(1);
    expect(s.jobs[0]).toMatchObject({ kind: "listAccounts", platform: "linkedin", state: "done" });
    expect(s.candidates.map((c) => [c.platform, c.name, c.accountType ?? null])).toEqual([["facebook", "Test Bakery", null], ["linkedin", "Test Studio", "page"], ["linkedin", "Test Person", "profile"]]);
    expect(s.devices[0].loggedIn).toEqual({ facebook: true, instagram: true, linkedin: true });
    // the profile, then the page instead: one account per platform, called what it is
    expect(SocialAccountSchema.parse((await link(t, ME.id)).json())).toMatchObject({ platform: "linkedin", name: "Test Person", accountType: "Personal profile", link: "browser" });
    expect(SocialAccountSchema.parse((await link(t, PAGE.id)).json())).toMatchObject({ platform: "linkedin", name: "Test Studio", accountType: "Company Page", link: "browser", avatarUrl: PAGE.avatarUrl });
    const mine = z.array(SocialAccountSchema).parse((await t.as("viewer").get("/v1/accounts")).json());
    expect(mine.map((a) => a.name)).toEqual(["Test Studio"]);
    expect((await status(t)).health.find((x) => x.platform === "linkedin")!.state).toBe("ok");
    // there is no official login to send anyone to, and nothing to refresh
    const oauth = await owner.post("/v1/accounts/connect", { platform: "linkedin" });
    expect(oauth.statusCode).toBe(422);
    expect(oauth.json().error.message).toMatch(/LinkedIn connects through your own browser/);
    expect((await owner.post(`/v1/accounts/${mine[0].id}/refresh`)).statusCode).toBe(422);
  }, 60_000);

  it("its notice covers only it: a browser paired for it leaves the other platforms alone until their notice is read, then looks there at once", async () => {
    const { t, x } = await connected();
    const owner = t.as("owner");
    // the browser is paired and LinkedIn is linked, but nobody read the notice about posting from the browser
    expect((await status(t)).ackAt).toBeNull();
    expect(looks(x)).toEqual([["linkedin"]]);
    const refused = await link(t, FB.id, "facebook");
    expect(refused.statusCode).toBe(422);
    expect(refused.json().error.message).toBe("Read the notice about posting from your browser and tick “I understand” first.");
    expect((await owner.post("/v1/browser/scan", { platform: "facebook" })).statusCode).toBe(422);
    // "Find my Pages and accounts" looks only where it may, and so does the browser when it connects again
    expect((await owner.post("/v1/browser/scan")).json()).toEqual({ started: 1 });
    await until(async () => looks(x).length === 2);
    x.close();
    await withSystem(h.db.db, (s) => s.tx.update(schema.browserDevices).set({ accountsAt: null }).where(eq(schema.browserDevices.id, x.deviceId!)));
    expect(await x.connect()).toBeTruthy();
    await until(async () => looks(x).length === 3 && (await status(t)).devices[0].accountsAt);
    expect(looks(x)).toEqual([["linkedin"], ["linkedin"], ["linkedin"]]);
    // that look was everything it may see: the next connection doesn't open LinkedIn again
    x.close();
    expect(await x.connect()).toBeTruthy();
    await quiet();
    expect(looks(x)).toHaveLength(3);
    // a Facebook post on the browser route by the server's default waits: nothing opens Facebook, not even a job made by hand
    const keep = h.engine.e.browser!.config.defaultRoute;
    try {
      h.engine.e.browser!.config.defaultRoute = "browser";
      await withWorkspace(h.db.db, t.ws.id, (s) => accountsRepo.upsert(s, { platform: "facebook", externalId: FB.id, name: FB.name, handle: FB.handle, accountType: "Facebook Page", followers: 0, tokenExpiresAt: null, scopes: [], connectedBy: null, access: null, refresh: null, link: "browser" }, h.clock.now()));
      const post = await textPost(t, ["facebook"]);
      await owner.post(`/v1/posts/${post.id}/publish-now`);
      expect(new Set(await work(t.ws.id))).toEqual(new Set(["waiting"]));
      await withWorkspace(h.db.db, t.ws.id, (s) => browserRepo.createJob(s, { kind: "readMetrics", key: `by-hand:${post.id}`, platform: "facebook", deviceId: x.deviceId!, body: { kind: "readMetrics", platform: "facebook", account: { id: FB.id, name: FB.name }, postId: "1", url: "https://www.facebook.com/1" }, expiresAt: new Date(Date.now() + 120_000) }));
      await quiet(1_500);
      expect(x.jobs.filter((j) => (j.body as { platform?: string }).platform === "facebook")).toHaveLength(0);
      // the notice is read: the browser looks there by itself, and what waited goes out
      expect((await owner.post("/v1/browser/route", { route: "browser", understood: true })).statusCode).toBe(200);
      await until(async () => (await status(t)).candidates.some((c) => c.platform === "facebook"));
      expect(looks(x).at(-1)).toEqual(["facebook", "instagram", "linkedin"]);
      await until(async () => (await work(t.ws.id)).includes("published") || null, 20_000);
      expect(x.posts.map((p) => p.platform)).toEqual(["facebook"]);
    } finally {
      h.engine.e.browser!.config.defaultRoute = keep;
    }
  }, 90_000);

  it("looking again in the same minute really looks again (after someone logged in), at most a few times", async () => {
    const t = await team();
    await notice(t);
    const x = ext();
    await pair(t, x);
    expect(await x.connect()).toBeTruthy();
    let loggedIn = false;
    x.handlers.listAccounts = (job) => ({ data: { accounts: loggedIn ? [ME] : [], loggedIn: Object.fromEntries((job.body as { platforms: string[] }).platforms.map((p) => [p, loggedIn])) } });
    const done = async (n: number) => until(async () => looks(x).filter((p) => p.join() === "linkedin").length === n && (await status(t)).jobs.filter((j) => j.platform === "linkedin").every((j) => j.state === "done"));
    await look(t);
    await done(1);
    expect((await status(t)).devices[0].loggedIn.linkedin).toBe(false);
    loggedIn = true;
    await look(t);
    await done(2);
    expect((await status(t)).candidates.map((c) => c.name)).toEqual(["Test Person"]);
    await look(t);
    await look(t);
    await look(t);
    await quiet(1_000);
    expect(looks(x).filter((p) => p.join() === "linkedin").length).toBe(3);
  }, 60_000);

  it("an older extension is never told about it: the person is asked to update, and the post waits", async () => {
    const t = await team();
    await notice(t);
    const old = ext("1.0.24");
    await pair(t, old);
    expect(await old.connect()).toBeTruthy();
    const r = await look(t);
    expect(r.statusCode).toBe(422);
    expect(r.json().error.message).toMatch(/too old for LinkedIn\. Update it to version 1\.0\.25/);
    // even a job that is there already isn't handed to it
    await withWorkspace(h.db.db, t.ws.id, (s) => browserRepo.createJob(s, { kind: "listAccounts", key: `by-hand:${old.deviceId}`, deviceId: old.deviceId!, body: { kind: "listAccounts", platforms: ["facebook", "linkedin"] }, expiresAt: new Date(Date.now() + 120_000) }));
    await withWorkspace(h.db.db, t.ws.id, (s) => accountsRepo.upsert(s, { platform: "linkedin", externalId: PAGE.id, name: PAGE.name, handle: PAGE.handle, accountType: "Company Page", followers: 0, tokenExpiresAt: null, scopes: [], connectedBy: null, access: null, refresh: null, link: "browser" }, h.clock.now()));
    const post = await textPost(t);
    expect((await t.as("owner").post(`/v1/posts/${post.id}/publish-now`)).statusCode).toBe(200);
    expect(new Set(await work(t.ws.id))).toEqual(new Set(["waiting"]));
    await quiet();
    expect(looks(old).flat()).not.toContain("linkedin");
    expect(old.posts).toHaveLength(0);
    // the same browser with the new version: it looks (the notice was accepted and there is an account), and posts
    old.close();
    const now = ext();
    now.token = old.token;
    now.deviceId = old.deviceId;
    await withSystem(h.db.db, (s) => s.tx.update(schema.browserDevices).set({ accountsAt: null }).where(eq(schema.browserDevices.id, old.deviceId!)));
    expect(await now.connect()).toBeTruthy();
    await until(async () => looks(now).flat().includes("linkedin"));
    await until(async () => (await status(t)).candidates.some((c) => c.id === PAGE.id));
    await until(async () => (await work(t.ws.id)).includes("published") || null, 20_000);
    expect(now.posts.map((p) => p.platform)).toEqual(["linkedin"]);
  }, 60_000);

  it("posts and numbers go through the browser even when the other platforms use their official connection", async () => {
    const { t, x, account } = await connected();
    expect((await status(t)).route).toBe("api");
    const post = await textPost(t);
    expect((await t.as("owner").post(`/v1/posts/${post.id}/publish-now`)).statusCode).toBe(200);
    await until(async () => (await work(t.ws.id)).includes("published") || null, 20_000);
    const [sent] = kinds(x, "publish");
    expect(sent).toMatchObject({ platform: "linkedin", format: "text", mode: "post", account: { id: PAGE.id, name: PAGE.name, handle: PAGE.handle } });
    const done = await jobOf(t, post.id);
    expect(done).toMatchObject({ state: "published", url: "https://www.linkedin.com/feed/update/urn:li:share:1/" });
    expect(await audits(t)).toContain("Browser “Chrome on Test” posted on LinkedIn: https://www.linkedin.com/feed/update/urn:li:share:1/");
    // the numbers come from the post's page; the ones it doesn't show stay 0
    const pj = (await withWorkspace(h.db.db, t.ws.id, (s) => publishingRepo.list(s))).find((j) => j.postId === post.id)!;
    expect(pj.socialAccountId).toBe(account.id);
    expect(await collectMetrics(h.engine.e, { workspaceId: t.ws.id, jobId: pj.id, window: "24h" })).toBe(true);
    expect(kinds(x, "readMetrics")[0]).toMatchObject({ platform: "linkedin", url: "https://www.linkedin.com/feed/update/urn:li:share:1/" });
    const [row] = await withSystem(h.db.db, (s) => s.tx.select().from(schema.postMetrics).where(eq(schema.postMetrics.jobId, pj.id)));
    expect(row).toMatchObject({ source: "browser", reach: 120, likes: 9, comments: 2, shares: 1, saves: 0 });
  }, 60_000);

  it("a post that may be out is looked for first, never posted twice", async () => {
    const { t, x } = await connected();
    const base = x.handlers.publish!;
    let first = true;
    x.handlers.publish = async (job) => {
      const a = await base(job);
      if (!first || (job.body as { mode: string }).mode !== "post") return a;
      first = false;
      return { error: { code: "timeout", message: "The page didn't confirm the post.", stage: "after_submit" } };
    };
    const post = await textPost(t);
    await t.as("owner").post(`/v1/posts/${post.id}/publish-now`);
    const all: string[] = [];
    await until(async () => (all.push(...(await work(t.ws.id))), all.includes("published") || null), 20_000);
    expect(x.posts).toHaveLength(1);
    expect(kinds(x, "publish").map((b) => b.mode)).toEqual(["post", "check"]);
  }, 60_000);

  it("a post LinkedIn would only show to a limited group stops before anything is posted, and says why", async () => {
    const { t, x } = await connected(ME.id);
    x.handlers.publish = () => ({ error: { code: "limited_audience", message: "The post would only be shown to connections." } });
    const post = await textPost(t);
    await t.as("owner").post(`/v1/posts/${post.id}/publish-now`);
    expect(await work(t.ws.id)).toEqual(["failed"]);
    expect(JSON.stringify(await jobOf(t, post.id))).toMatch(/LinkedIn.*(Anyone|everyone|limited)/i);
    expect(kinds(x, "publish")).toHaveLength(1);
  }, 60_000);

  it("on a server without the browser route it waits: never a stand-in's made-up post", async () => {
    const { t, x } = await connected();
    const keep = h.engine.e.browser;
    try {
      h.engine.e.browser = null;
      const post = await textPost(t);
      await t.as("owner").post(`/v1/posts/${post.id}/publish-now`);
      expect(new Set(await work(t.ws.id))).toEqual(new Set(["waiting"]));
      const job = await jobOf(t, post.id);
      expect(job.state).toBe("queued");
      expect(job.url ?? null).toBeNull();
      expect(x.posts).toHaveLength(0);
    } finally {
      h.engine.e.browser = keep;
    }
  }, 60_000);

  it("a browser shared by two businesses: the one that never accepted the notice sees nothing of it; after Disconnect the browser stops looking there by itself", async () => {
    const { t: a, x } = await connected();
    const b = await team();
    expect((await b.as("owner").post("/v1/browser/route", { route: "browser", understood: true })).statusCode).toBe(200);
    await pair(b, x);
    x.close();
    const again = async () => {
      await withSystem(h.db.db, (s) => s.tx.update(schema.browserDevices).set({ accountsAt: new Date("2020-01-01T00:00:00Z") }).where(eq(schema.browserDevices.id, x.deviceId!)));
      const before = looks(x).length;
      expect(await x.connect()).toBeTruthy();
      await until(async () => looks(x).length > before);
      const last = looks(x).at(-1)!;
      await until(async () => (await status(b)).candidates.some((c) => c.platform === "facebook"));
      x.close();
      return last;
    };
    // its own look when it connects: LinkedIn too, because one of its businesses uses it
    expect([...(await again())].sort()).toEqual(["facebook", "instagram", "linkedin"]);
    // each sees only what its own notices cover, also when the browser is asked what it is logged in to
    expect(new Set((await status(a)).candidates.map((c) => c.platform))).toEqual(new Set(["linkedin"]));
    expect((await status(b)).candidates.map((c) => c.platform)).toEqual(["facebook"]);
    expect(Object.keys((await status(a)).devices[0].loggedIn)).toEqual(["linkedin"]);
    expect(Object.keys((await status(b)).devices[0].loggedIn).sort()).toEqual(["facebook", "instagram"]);
    expect((await link(b, PAGE.id)).statusCode).toBe(422);
    const [acc] = z.array(SocialAccountSchema).parse((await a.as("owner").get("/v1/accounts")).json());
    expect((await a.as("owner").del(`/v1/accounts/${acc.id}`)).statusCode).toBe(200);
    expect([...(await again())].sort()).toEqual(["facebook", "instagram"]);
    // the notice stays accepted (looking there again is one click), and so does what was found
    expect((await status(a)).notices.linkedin).toBeTruthy();
  }, 90_000);

  it("new posts include it only once it is connected", async () => {
    const blank = async (t: Team) => ContentItemSchema.parse((await t.as("owner").post("/v1/posts", { start: "blank" })).json()).platforms;
    const plain = await team();
    expect(await blank(plain)).toEqual(["facebook", "instagram"]);
    // a business whose only account is there works with it alone
    const { t } = await connected();
    expect(await blank(t)).toEqual(["linkedin"]);
    await withWorkspace(h.db.db, t.ws.id, (s) => accountsRepo.upsert(s, { platform: "facebook", externalId: FB.id, name: FB.name, handle: FB.handle, accountType: "Facebook Page", followers: 0, tokenExpiresAt: null, scopes: [], connectedBy: null, access: null, refresh: null, link: "browser" }, h.clock.now()));
    expect(await blank(t)).toEqual(["facebook", "instagram", "linkedin"]);
  }, 60_000);

  it("comments on the own posts are read, and only an approved reply is typed there", async () => {
    const { t, x } = await connected();
    x.handlers.readComments = (j) => ({ data: { pages: 1, posts: [{ url: (j.body as { posts: { url: string }[] }).posts[0].url, comments: [{ id: "urn:li:comment:7001", author: "Jane Doe", text: "Love this, it looks amazing!", replied: false }, { id: "urn:li:comment:7002", author: "Test Studio", text: "Thanks for all the love!", replied: false }] }] } });
    x.handlers.postReply = () => ({ data: { found: true } });
    expect((await t.as("owner").put("/v1/trends", { commentsOn: true })).statusCode).toBe(200);
    const made = ContentItemSchema.parse((await t.as("owner").post("/v1/posts", { start: "blank" })).json());
    const at = new Date(h.clock.now().getTime() - 3600_000);
    await withWorkspace(h.db.db, t.ws.id, (s) => s.tx.insert(schema.publishJobs).values({ id: uuidv7(), workspaceId: t.ws.id, postId: made.id, platform: "linkedin", idempotencyKey: `pub-${made.id}-linkedin`, state: "published", step: 4, externalId: "700", externalUrl: POST_URL, startedAt: at, finishedAt: at }));
    await trendTick(h.engine.e, [t.ws.id]);
    await until(async () => kinds(x, "readComments").length > 0);
    expect(kinds(x, "readComments")[0]).toMatchObject({ platform: "linkedin", account: { id: PAGE.id }, posts: [{ postId: made.id, url: POST_URL }] });
    const comment = await until(async () => {
      await runQueued(h.ai!, h.ai!.memQueue.drain());
      const l = CommentListSchema.parse((await t.as("viewer").get("/v1/comments")).json()).comments;
      return l.length && l.every((c) => c.status !== "new") ? l : null;
    });
    // the page's own comment is never suggested, and nothing was typed by itself
    expect(comment.map((c) => [c.author, c.platform])).toEqual([["Jane Doe", "linkedin"]]);
    expect(kinds(x, "postReply")).toHaveLength(0);
    const ok = await t.as("approver").post(`/v1/comments/${comment[0].id}/approve`, { text: "Thank you, Jane! That means a lot to us." });
    expect(ok.statusCode, ok.body).toBe(200);
    await until(async () => kinds(x, "postReply").length > 0);
    expect(kinds(x, "postReply")[0]).toMatchObject({ platform: "linkedin", mode: "post", url: POST_URL, account: { id: PAGE.id }, comment: { id: "urn:li:comment:7001", author: "Jane Doe" }, reply: "Thank you, Jane! That means a lot to us." });
    await until(async () => CommentListSchema.parse((await t.as("viewer").get("/v1/comments")).json()).comments.every((c) => c.status === "replied") || null);
  }, 60_000);
});
