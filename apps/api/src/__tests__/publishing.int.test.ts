/* B7 on the real API: connected accounts (official login through the mock platform, encrypted tokens that never leave
   the server, on hold → reconnect), the publishing queue (jobs, publish now, retry with a smaller image, conflicts,
   Idempotency-Key), audit rows, the demo's accounts and jobs compared with the mock's fixtures, and the live stream. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditRepo, runSeed, schema, DEMO, SEED_SIGN_IN, withSystem, withWorkspace } from "@contentbee/db";
import { makeAccount, makePost } from "@contentbee/db/testing";
import { AddAccountOutSchema, ConnectOutSchema, ContentItemSchema, OAuthCandidateSchema, PublishJobSchema, PublishNowOutSchema, SocialAccountSchema } from "@contentbee/shared/contract";
import * as F from "@contentbee/shared/fixtures";
import { mockControls } from "@contentbee/shared/platforms/mock/adapter";
import { eq } from "drizzle-orm";
import { Agent, makeHarness, signUp, teamWorkspace, type Harness, type Role } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";
const PAST = new Date("2026-04-06T14:59:00Z");

describe.skipIf(!run)("accounts and publishing (B7)", () => {
  let h: Harness;
  let people: Record<Role, Awaited<ReturnType<typeof signUp>>>;
  beforeAll(async () => {
    h = await makeHarness();
    people = { owner: await signUp(h.app), editor: await signUp(h.app), approver: await signUp(h.app), viewer: await signUp(h.app) };
  });
  afterAll(async () => h?.close());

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
  /** Runs the worker's queue for this workspace only (other tests share the database). */
  const work = async (ws: string) => {
    const mine = h.engine.queue.published.filter((p) => p.ref.workspaceId === ws);
    h.engine.queue.published.length = 0;
    h.engine.queue.published.push(...mine);
    return h.engine.runAll(20, ws);
  };

  /** The official login through the mock platform, as the connect dialog runs it. */
  async function login(a: Agent, platform: string) {
    const c = await a.post("/v1/accounts/connect", { platform });
    expect(c.statusCode, c.body).toBe(200);
    const { state, redirectUrl } = ConnectOutSchema.parse(c.json());
    expect(redirectUrl).toMatch(/^https?:/);
    const done = await a.post("/v1/accounts/connect/complete", { platform, state, code: "ok" });
    expect(done.statusCode, done.body).toBe(200);
    const cands = done.json().map((x: unknown) => OAuthCandidateSchema.parse(x));
    expect(JSON.stringify(done.json())).not.toMatch(/mock-access|"secret"|"refresh"/);
    return cands;
  }

  it("connect: login → pick → connected; the token is stored encrypted and never sent back", async () => {
    const t = await team();
    const owner = t.as("owner");
    const [cand] = await login(owner, "facebook");
    const add = await owner.post("/v1/accounts", { platform: "facebook", pendingId: cand.pendingId, externalId: cand.id });
    expect(add.statusCode, add.body).toBe(200);
    const acc = AddAccountOutSchema.parse(add.json());
    expect(acc).toMatchObject({ platform: "facebook", health: "connected" });
    expect(add.body).not.toMatch(/mock-access|ciphertext|nonce/i);

    const list = (await owner.get("/v1/accounts")).json().map((x: unknown) => SocialAccountSchema.parse(x));
    expect(list.map((x: { platform: string }) => x.platform)).toEqual(["facebook"]);
    expect((await t.as("viewer").get("/v1/accounts")).statusCode).toBe(200);

    const [raw] = await withSystem(h.db.db, (s) => s.tx.select().from(schema.socialAccounts).where(eq(schema.socialAccounts.id, acc.id)));
    expect(raw.tokenCiphertext).toBeTruthy();
    expect(Buffer.from(raw.tokenCiphertext!).toString("utf8")).not.toMatch(/mock-access/);

    // the saved login works once
    expect((await owner.post("/v1/accounts", { platform: "facebook", pendingId: cand.pendingId, externalId: cand.id })).statusCode).toBe(404);
    // editors can't connect
    expect((await t.as("editor").post("/v1/accounts/connect", { platform: "facebook" })).statusCode).toBe(403);
    expect(await audits(t.ws.id)).toContain(`Connected Facebook: ${acc.name}`);

    // disconnect clears the token
    const del = await owner.del(`/v1/accounts/${acc.id}`);
    expect(del.statusCode, del.body).toBe(200);
    const [gone] = await withSystem(h.db.db, (s) => s.tx.select().from(schema.socialAccounts).where(eq(schema.socialAccounts.id, acc.id)));
    expect(gone.tokenCiphertext).toBeNull();
    expect(gone.disconnectedAt).toBeTruthy();
    expect((await owner.get("/v1/accounts")).json()).toEqual([]);
  });

  it("refusing access or a state from another workspace connects nothing", async () => {
    const t = await team();
    const other = await team();
    const c = ConnectOutSchema.parse((await t.as("owner").post("/v1/accounts/connect", { platform: "instagram" })).json());
    expect((await t.as("owner").post("/v1/accounts/connect/complete", { platform: "instagram", state: c.state, code: "denied" })).json().error.code).toBe("permission_denied");
    const c2 = ConnectOutSchema.parse((await t.as("owner").post("/v1/accounts/connect", { platform: "instagram" })).json());
    expect((await other.as("owner").post("/v1/accounts/connect/complete", { platform: "instagram", state: c2.state, code: "ok" })).statusCode).toBe(422);
    // coming-soon platforms can't connect
    expect((await t.as("owner").post("/v1/accounts/connect", { platform: "tiktok" })).statusCode).toBe(422);
  });

  it("publish now → one job per platform → the worker publishes → published, audited, with links", async () => {
    const t = await team();
    for (const p of ["facebook", "instagram"]) await makeAccount(h.db.db, t.ws.id, p, { tokenExpiresAt: new Date("2026-06-01T00:00:00Z") });
    const post = await makePost(h.db.db, t.ws.id, "scheduled", { scheduledAt: new Date("2026-04-08T12:00:00Z"), platforms: ["facebook", "instagram"], format: "image" });

    expect((await t.as("viewer").post(`/v1/posts/${post.id}/publish-now`)).statusCode).toBe(403);
    const res = await t.as("owner").post(`/v1/posts/${post.id}/publish-now`, {}, { headers: { "idempotency-key": "pn-1" } });
    expect(res.statusCode, res.body).toBe(200);
    const out = PublishNowOutSchema.parse(res.json());
    expect(out.post.status).toBe("publishing");
    expect(out.jobs.map((j) => [j.platform, j.state]).sort()).toEqual([["facebook", "queued"], ["instagram", "queued"]]);
    // a repeat with the same key answers the same; without it, a conflict
    const again = await t.as("owner").post(`/v1/posts/${post.id}/publish-now`, {}, { headers: { "idempotency-key": "pn-1" } });
    expect(again.statusCode).toBe(200);
    expect(PublishNowOutSchema.parse(again.json()).jobs.map((j) => j.id).sort()).toEqual(out.jobs.map((j) => j.id).sort());
    expect((await t.as("owner").post(`/v1/posts/${post.id}/publish-now`)).statusCode).toBe(409);

    expect(await work(t.ws.id)).toEqual(["published", "published"]);
    const jobs = (await t.as("viewer").get("/v1/publishing/jobs")).json().map((x: unknown) => PublishJobSchema.parse(x));
    expect(jobs.every((j: { state: string; step: number; url?: string }) => j.state === "published" && j.step === 6 && j.url)).toBe(true);
    expect(ContentItemSchema.parse((await t.as("viewer").get(`/v1/posts/${post.id}`)).json()).status).toBe("published");
    expect(await audits(t.ws.id)).toContain(`Started publishing “${post.title}” now`);
    // the live stream got the steps (ids only, no content)
    const sent = h.engine.events.sent.filter((x) => x.workspaceId === t.ws.id);
    expect(sent.some((x) => x.event.type === "job.updated")).toBe(true);
    expect(JSON.stringify(sent)).not.toContain(post.title);
  });

  it("paused posting and posts that aren't ready can't publish now", async () => {
    const t = await team();
    await makeAccount(h.db.db, t.ws.id, "facebook");
    const draft = await makePost(h.db.db, t.ws.id, "draft", { platforms: ["facebook"] });
    expect((await t.as("owner").post(`/v1/posts/${draft.id}/publish-now`)).json().error.message).toMatch(/scheduled or approved/);
    const ok = await makePost(h.db.db, t.ws.id, "approved", { scheduledAt: new Date("2026-04-08T12:00:00Z"), platforms: ["facebook"] });
    expect((await t.as("owner").post("/v1/workspace/pause", { until: "forever" })).statusCode).toBe(200);
    expect((await t.as("owner").post(`/v1/posts/${ok.id}/publish-now`)).json().error.message).toBe("Posting is paused. Resume posting first.");
  });

  it("a failed publish shows why; retry (with a smaller image) publishes once", async () => {
    const t = await team();
    await makeAccount(h.db.db, t.ws.id, "instagram");
    const post = await makePost(h.db.db, t.ws.id, "scheduled", { scheduledAt: PAST, platforms: ["instagram"], format: "image" });
    mockControls.failNext.push("instagram:permanent");
    await t.as("owner").post(`/v1/posts/${post.id}/publish-now`);
    await work(t.ws.id);
    mockControls.reset();
    const [job] = (await t.as("viewer").get("/v1/publishing/jobs")).json().map((x: unknown) => PublishJobSchema.parse(x));
    expect(job.state).toBe("failed");
    expect(job.attempts).toHaveLength(1);
    expect(ContentItemSchema.parse((await t.as("viewer").get(`/v1/posts/${post.id}`)).json()).status).toBe("failed");

    expect((await t.as("viewer").post(`/v1/publishing/jobs/${job.id}/retry`, {})).statusCode).toBe(403);
    expect((await t.as("approver").post(`/v1/publishing/jobs/${job.id}/retry`, {})).statusCode).toBe(403);
    const r = await t.as("owner").post(`/v1/publishing/jobs/${job.id}/retry`, { smallerImage: true });
    expect(r.statusCode, r.body).toBe(200);
    expect(PublishJobSchema.parse(r.json()).state).toBe("queued");
    expect((await t.as("owner").post(`/v1/publishing/jobs/${job.id}/retry`, {})).statusCode).toBe(409);
    expect(await work(t.ws.id)).toEqual(["published"]);
    expect((await t.as("owner").post(`/v1/publishing/jobs/${job.id}/retry`, {})).json().error.message).toBe("It's already published.");
    const what = await audits(t.ws.id);
    expect(what.some((w) => w.startsWith("Made the image") && w.includes("smaller"))).toBe(true);
    expect(what).toContain(`Retried “${post.title}” on Instagram`);
  });

  it("an ended login holds the post; reconnecting releases it", async () => {
    const t = await team();
    const acc = await makeAccount(h.db.db, t.ws.id, "instagram", { status: "needs_reconnect" });
    const post = await makePost(h.db.db, t.ws.id, "scheduled", { scheduledAt: PAST, platforms: ["instagram"], format: "image" });
    await t.as("owner").post(`/v1/posts/${post.id}/publish-now`);
    expect(ContentItemSchema.parse((await t.as("viewer").get(`/v1/posts/${post.id}`)).json()).status).toBe("reconnect");
    const [job] = (await t.as("viewer").get("/v1/publishing/jobs")).json();
    expect((await t.as("owner").post(`/v1/publishing/jobs/${job.id}/retry`, {})).json().error.message).toBe("Reconnect Instagram first.");

    const re = await t.as("owner").post(`/v1/accounts/${acc.id}/refresh`);
    expect(re.statusCode, re.body).toBe(200);
    expect(SocialAccountSchema.parse(re.json()).health).toBe("connected");
    expect(ContentItemSchema.parse((await t.as("viewer").get(`/v1/posts/${post.id}`)).json()).status).toBe("scheduled");
  });

  it("the live stream: members only, their workspace's events only, ids only", async () => {
    const a = await team();
    const b = await team();
    const url = await h.app.listen({ host: "127.0.0.1", port: 0 });
    const open = (agent: Agent, ws: string | null) =>
      fetch(`${url}/v1/events${ws ? `?w=${ws}` : ""}`, { headers: { cookie: agent.cookieHeader, origin: "http://app.test" } });
    expect((await open(new Agent(h.app), a.ws.id)).status).toBe(401);
    expect((await open(b.as("viewer"), "0190f0f0-0000-7000-8000-000000000000")).status).toBe(403);

    const res = await open(a.as("viewer"), a.ws.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/event-stream/);
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let text = "";
    const until = async (re: RegExp) => {
      while (!re.test(text)) text += dec.decode((await reader.read()).value);
    };
    await until(/event: ready/);
    await h.engine.events.emit(b.ws.id, { type: "post.updated", postId: "other-ws" });
    await h.engine.events.emit(a.ws.id, { type: "job.updated", jobId: "j1", postId: "p1", state: "publishing", step: 2 });
    await until(/event: job.updated/);
    expect(text).toContain('"jobId":"j1"');
    expect(text).not.toContain("other-ws");
    await reader.cancel();
  });

  it("another workspace's accounts and jobs are invisible", async () => {
    const a = await team();
    const b = await team();
    const acc = await makeAccount(h.db.db, a.ws.id, "facebook");
    expect((await b.as("owner").del(`/v1/accounts/${acc.id}`)).statusCode).toBe(404);
    expect((await b.as("owner").get("/v1/accounts")).json()).toEqual([]);
  });

  describe("the demo (parity with the mock's fixtures)", () => {
    let demo: Agent;
    beforeAll(async () => {
      await runSeed(h.db.db, "demo", "test");
      demo = new Agent(h.app);
      expect((await demo.post("/v1/auth/sign-in/email", { email: F.members[0].email, password: SEED_SIGN_IN })).statusCode).toBe(200);
      demo.workspace = DEMO.workspaceId;
    });

    it("accounts and jobs read like the mock", async () => {
      h.clock.set(new Date("2026-04-06T15:00:00Z")); // DEMO_NOW in America/Chicago
      const accounts = (await demo.get("/v1/accounts")).json().map((x: unknown) => SocialAccountSchema.parse(x));
      for (const f of F.accounts) {
        expect(accounts.find((a: { platform: string }) => a.platform === f.platform), f.id).toMatchObject({ name: f.name, handle: f.handle, health: f.health, tokenExpiresAt: f.tokenExpiresAt, followers: f.followers });
      }
      const jobs = (await demo.get("/v1/publishing/jobs")).json().map((x: unknown) => PublishJobSchema.parse(x));
      for (const f of F.jobs) {
        const j = jobs.find((x: { id: string }) => x.id === DEMO.jobId(f.id));
        expect(j, f.id).toMatchObject({ platform: f.platform, state: f.state, step: f.step, postId: DEMO.postId(f.postId) });
        expect(j.attempts.map((x: { result: string }) => x.result)).toEqual(f.attempts.map((x) => x.result));
      }
    });
  });
});
