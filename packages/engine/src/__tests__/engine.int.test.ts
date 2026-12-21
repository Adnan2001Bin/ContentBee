/* B7 engine tests on a real database (testing.md §5 B7): the tick (pause, paused campaigns, quiet hours, caps, the grace
   window, on hold), claim and per-account serial, the four error classes and their backoff, manual retry, release on a
   new login, a crash at every step without a double post, a lost queue rebuilt from Postgres, token health, metric
   windows and live events. The platform is the mock adapter or a fake that counts every post it creates. */
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { uuidv7 } from "@contentbee/config";
import { accountsRepo, mediaRepo, notificationsRepo, postsRepo, publishingRepo, schema, withSystem, withWorkspace, type Db } from "@contentbee/db";
import { createTestDatabase, makeAccount, makePost, makeWorkspace, type TestDb } from "@contentbee/db/testing";
import { mockControls } from "@contentbee/shared/platforms/mock/adapter";
import { registry } from "@contentbee/shared/platforms/registry";
import { GRACE_MS, MISSED_TEXT, RETRY_DELAYS_MS } from "@contentbee/shared/rules/publishing";
import { addAccount, completeConnect, EngineError, startConnect } from "../accounts";
import { here } from "../deps";
import { flush, outbox, platformPost, retryJob, runPublishJob, startPost } from "../publish";
import { collectMetrics, reap, requeue, tick, tokenHealth } from "../scheduler";
import { fakePlatform, makeTestEngine, type TestEngine } from "../testing";

const run = process.env.TEST_INFRA === "1";
const NOW = new Date("2026-04-06T15:00:00Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const later = (ms: number) => new Date(NOW.getTime() + ms);
const DAY = 864e5;

describe.skipIf(!run)("publishing engine (B7)", () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDatabase(inject("dbTemplate"));
  });
  afterAll(async () => db?.drop());

  /** A workspace with connected accounts and a fresh engine. */
  async function world(o: { platforms?: string[]; tokenEnds?: Date; options?: NonNullable<Parameters<typeof makeTestEngine>[1]>["options"] } = {}) {
    const platforms = o.platforms ?? ["facebook", "instagram"];
    const ws = await makeWorkspace(db.db, { timezone: "UTC" });
    const accounts: Record<string, string> = {};
    for (const p of platforms) accounts[p] = (await makeAccount(db.db, ws.id, p, { tokenExpiresAt: o.tokenEnds ?? later(30 * DAY) })).id;
    const base = makeTestEngine(db.db, { now: NOW.toISOString(), options: { retryDelaysMs: RETRY_DELAYS_MS, ...o.options } });
    // Other tests share the database: this world only runs and counts its own workspace's jobs.
    const mine = () => base.queue.published.filter((p) => p.ref.workspaceId === ws.id);
    const t = { ...base, runAll: (max?: number) => base.runAll(max, ws.id), mine, next: () => { const m = mine(); base.queue.published.length = 0; return m; } };
    return { ws, accounts, t };
  }
  const post = (ws: string, over: Parameters<typeof makePost>[3] = {}, status: Parameters<typeof makePost>[2] = "scheduled") =>
    makePost(db.db, ws, status, { scheduledAt: ago(60_000), platforms: ["facebook", "instagram"], format: "image", ...over });
  const jobs = (ws: string, postId: string) => withWorkspace(db.db, ws, (s) => publishingRepo.forPostWithAttempts(s, postId));
  const postRow = (ws: string, id: string) => withWorkspace(db.db, ws, (s) => postsRepo.get(s, id));
  const startNow = async (t: TestEngine, ws: string, postId: string) => {
    const out = outbox();
    await withWorkspace(db.db, ws, async (s) => startPost(t.e, await here(s, t.e), (await postsRepo.get(s, postId))!, { manual: true }, out));
    await flush(t.e, ws, out);
  };

  it("tick → one job per platform → six steps → published, with notification, audit, metric windows and events", async () => {
    const { ws, t } = await world();
    const p = await post(ws.id);
    const r = await tick(t.e);
    expect(r.started).toBe(2);
    expect((await postRow(ws.id, p.id))!.status).toBe("publishing");
    expect(t.mine()).toHaveLength(2);

    const results = await t.runAll();
    expect(results).toEqual(["published", "published"]);
    const js = await jobs(ws.id, p.id);
    expect(js.map((j) => [j.state, j.step, j.attempts.map((a) => a.result)])).toEqual([
      ["published", 6, ["Published"]],
      ["published", 6, ["Published"]],
    ]);
    expect(js.every((j) => j.externalId && j.externalUrl?.startsWith("https://"))).toBe(true);
    expect((await postRow(ws.id, p.id))!.status).toBe("published");
    const notes = await withWorkspace(db.db, ws.id, (s) => notificationsRepo.list(s));
    expect(notes[0].text).toMatch(/published on Facebook and Instagram/);
    expect(t.queue.metricWindows.map((m) => m.ref.window).sort()).toEqual(["1h", "1h", "24h", "24h", "7d", "7d"]);
    const steps = t.events.sent.filter((x) => x.event.type === "job.updated").map((x) => (x.event as { step: number }).step);
    expect(steps).toEqual(expect.arrayContaining([0, 1, 2, 3, 4, 5, 6]));
    expect(t.events.sent.every((x) => x.workspaceId === ws.id)).toBe(true);

    // A second tick finds nothing new: no duplicate jobs, ever.
    expect((await tick(t.e)).started).toBe(0);
    expect(await jobs(ws.id, p.id)).toHaveLength(2);
  });

  it("(A7) without a person's photo the platform gets the engine's render closest to its version's ratio", async () => {
    const { ws, t } = await world();
    const p = await post(ws.id);
    const renders = await withWorkspace(db.db, ws.id, async (s) => {
      const out = [];
      for (const [ratio, width, height] of [["4:5", 1152, 1440], ["1.91:1", 1440, 754]] as const) {
        const id = uuidv7();
        await mediaRepo.create(s, { id, kind: "image", source: "ai", purpose: "ai_image", storageKey: `ws/${ws.id}/media/${id}.jpg`, name: ratio, mime: "image/jpeg", bytes: 200_000, width, height, status: "ready" });
        out.push({ ratio, mediaId: id, width, height });
      }
      await postsRepo.setImage(s, p.id, { kind: "scene", renders: out });
      await s.tx.update(schema.postVersions).set({ ratio: "1.91:1" }).where(eq(schema.postVersions.platform, "instagram"));
      return out;
    });
    const [fb, ig] = await withWorkspace(db.db, ws.id, async (s) => {
      const h = await here(s, t.e);
      const row = (await postsRepo.get(s, p.id))!;
      return [await platformPost(h, row, "facebook", false), await platformPost(h, row, "instagram", false)];
    });
    expect(fb.media.map((m) => m.mediaId)).toEqual([renders[0].mediaId]);
    expect(ig.media.map((m) => m.mediaId)).toEqual([renders[1].mediaId]);
    expect(fb.media[0]).toMatchObject({ kind: "image", type: "jpeg" });
  });

  it("a post's jobs finishing at the same moment still settle the post (published, failed or on hold)", async () => {
    for (let round = 0; round < 5; round++) {
      const { ws, t } = await world();
      const p = await post(ws.id);
      await tick(t.e);
      const refs = t.next().map((x) => x.ref);
      expect(refs).toHaveLength(2);
      expect(await Promise.all(refs.map((r) => runPublishJob(t.e, r)))).toEqual(["published", "published"]);
      expect((await postRow(ws.id, p.id))!.status).toBe("published");
    }
    const { ws, t } = await world();
    const p = await post(ws.id);
    mockControls.failNext.push("instagram:permanent");
    await tick(t.e);
    await Promise.all(t.next().map((x) => runPublishJob(t.e, x.ref)));
    mockControls.reset();
    expect((await postRow(ws.id, p.id))!.status).toBe("failed");
  });

  it("a post that failed on two platforms gives the newest failure's reason (its platform's name)", async () => {
    const { ws, t } = await world();
    const p = await post(ws.id);
    mockControls.failNext.push("facebook:permanent", "instagram:permanent");
    await tick(t.e);
    const refs = t.next().map((x) => x.ref);
    const all = await jobs(ws.id, p.id);
    const on = (platform: string) => refs.find((r) => r.jobId === all.find((j) => j.platform === platform)!.id)!;
    await runPublishJob(t.e, on("facebook"));
    await runPublishJob(t.e, on("instagram"));
    mockControls.reset();
    const row = (await postRow(ws.id, p.id))!;
    expect(row.status).toBe("failed");
    expect(row.failReason).toMatch(/^Instagram /);
  });

  it("skips future posts, paused workspaces, paused campaigns and posts that already have a live job", async () => {
    const { ws, t } = await world();
    await post(ws.id, { scheduledAt: later(60_000) });
    const paused = await world();
    await withSystem(db.db, (s) => s.tx.update(schema.workspaces).set({ pausedUntil: later(DAY) }).where(eqId(schema.workspaces.id, paused.ws.id)));
    await post(paused.ws.id);
    const forever = await world();
    await withSystem(db.db, (s) => s.tx.update(schema.workspaces).set({ pausedForever: true }).where(eqId(schema.workspaces.id, forever.ws.id)));
    await post(forever.ws.id);
    const campaignId = uuidv7();
    await withSystem(db.db, (s) => s.tx.insert(schema.campaigns).values({ id: campaignId, workspaceId: ws.id, name: "Spring", status: "active", startDate: "2026-04-01", endDate: "2026-04-30", paused: true }));
    await post(ws.id, { campaignId });
    expect((await tick(t.e)).started).toBe(0);

    const p = await post(ws.id);
    expect((await tick(t.e)).started).toBe(2);
    await expect(tick(t.e)).resolves.toMatchObject({ started: 0 });
    expect(await jobs(ws.id, p.id)).toHaveLength(2);
  });

  it("Autopilot posts wait out quiet hours (and are not 'missed' for it); posts a person approved go at their time", async () => {
    const { ws, t } = await world({ platforms: ["mock"] });
    t.clock.set("2026-04-06T23:00:00Z"); // inside 22:00–07:00 (a UTC workspace)
    await withSystem(db.db, (s) => s.tx.insert(schema.automationRules).values({ workspaceId: ws.id, quietFrom: "22:00", quietTo: "07:00" }).onConflictDoUpdate({ target: schema.automationRules.workspaceId, set: { quietFrom: "22:00", quietTo: "07:00" } }));
    const auto = await post(ws.id, { platforms: ["mock"], scheduledAt: new Date("2026-04-06T22:30:00Z") });
    const byHand = await post(ws.id, { platforms: ["mock"], scheduledAt: new Date("2026-04-06T22:30:00Z") });
    await withSystem(db.db, (s) => s.tx.insert(schema.approvals).values({ id: uuidv7(), workspaceId: ws.id, postId: auto.id, action: "auto_approve", via: "autopilot" }));
    expect(await tick(t.e)).toMatchObject({ started: 1, waiting: 1 });
    expect((await postRow(ws.id, auto.id))!.status).toBe("scheduled");
    expect((await postRow(ws.id, byHand.id))!.status).toBe("publishing");
    await t.runAll();

    t.clock.set("2026-04-07T07:30:00Z"); // 9 hours after its time, 30 minutes after quiet hours ended
    expect(await tick(t.e)).toMatchObject({ started: 1, missed: 0 });
    await t.runAll();
    expect((await postRow(ws.id, auto.id))!.status).toBe("published");
  });

  it("the platform's 24-hour limit counts jobs already on their way (200 due posts, one tick)", async () => {
    const { ws, t } = await world({ platforms: ["mock"] });
    for (let i = 0; i < 200; i++) await post(ws.id, { platforms: ["mock"], scheduledAt: ago(60_000 + i) });
    const r = await tick(t.e);
    expect(r.due).toBe(200);
    expect(r.started).toBe(registry.manifest("mock").limits.postsPer24h);
    expect(r.waiting).toBe(200 - r.started);
    const live = await withWorkspace(db.db, ws.id, (s) => s.tx.select().from(schema.publishJobs).where(eqId(schema.publishJobs.workspaceId, ws.id)));
    expect(new Set(live.map((j) => j.postId)).size).toBe(live.length); // one job per post
  });

  it("a post more than 2 hours late fails with Retry instead of going out silently", async () => {
    const { ws, t } = await world();
    const p = await post(ws.id, { scheduledAt: ago(GRACE_MS + 60_000) });
    expect((await tick(t.e)).missed).toBe(2);
    const row = (await postRow(ws.id, p.id))!;
    expect(row.status).toBe("failed");
    expect(row.failReason).toBe(MISSED_TEXT);
    const js = await jobs(ws.id, p.id);
    expect(js.every((j) => j.state === "failed" && j.attempts[0]?.result === MISSED_TEXT)).toBe(true);
    expect(t.mine()).toHaveLength(0);
  });

  it("an account that needs a new login (or has none) puts the post on hold; a new login releases it", async () => {
    const { ws, t, accounts } = await world();
    await withWorkspace(db.db, ws.id, (s) => accountsRepo.setStatus(s, accounts.instagram, "needs_reconnect", NOW));
    const p = await post(ws.id, { scheduledAt: later(DAY) });
    t.clock.set(later(DAY + 60_000));
    const r = await tick(t.e);
    expect(r).toMatchObject({ started: 1, held: 1 });
    await t.runAll();
    expect((await postRow(ws.id, p.id))!.status).toBe("reconnect");
    const ig = (await jobs(ws.id, p.id)).find((j) => j.platform === "instagram")!;
    expect(ig.state).toBe("reconnect");
    expect(ig.attempts).toHaveLength(0); // on hold uses no try

    // The owner logs in again through the official login (mock platform) → the post is back on schedule.
    const { state } = await withWorkspace(db.db, ws.id, async (s) => startConnect(t.e, await here(s, t.e), "instagram", await ownerId(ws.id)));
    const cands = await withWorkspace(db.db, ws.id, async (s) => completeConnect(t.e, await here(s, t.e), "instagram", state, "ok"));
    expect(cands[0]).not.toHaveProperty("secret");
    const out = outbox();
    const res = await withWorkspace(db.db, ws.id, async (s) => addAccount(t.e, await here(s, t.e), { platform: "instagram", pendingId: cands[0].pendingId, externalId: cands[0].id }, await ownerId(ws.id), out));
    await flush(t.e, ws.id, out);
    expect(res.back).toEqual([p.title]);
    expect((await postRow(ws.id, p.id))!.status).toBe("scheduled");
    // The token is stored encrypted, never as text.
    const raw = await withSystem(db.db, (s) => s.tx.select().from(schema.socialAccounts).where(eqId(schema.socialAccounts.id, res.account.id)));
    expect(raw[0].tokenCiphertext?.toString("utf8") ?? "").not.toMatch(/mock-access/);
    expect(raw[0].tokenKeyId).toBe("t1");

    await tick(t.e); // the next tick reuses the same instagram job (never a second one)
    await t.runAll();
    expect((await postRow(ws.id, p.id))!.status).toBe("published");
    expect((await jobs(ws.id, p.id)).filter((j) => j.platform === "instagram")).toHaveLength(1);

    // A login state works once, only in its workspace.
    await expect(withWorkspace(db.db, ws.id, async (s) => completeConnect(t.e, await here(s, t.e), "instagram", state, "ok"))).rejects.toBeInstanceOf(EngineError);
    const other = await world();
    const st2 = await withWorkspace(db.db, ws.id, async (s) => startConnect(t.e, await here(s, t.e), "instagram", await ownerId(ws.id)));
    await expect(withWorkspace(db.db, other.ws.id, async (s) => completeConnect(t.e, await here(s, t.e), "instagram", st2.state, "ok"))).rejects.toThrow(/expired/);
  });

  it("refusing access connects nothing", async () => {
    const { ws, t } = await world();
    const { state } = await withWorkspace(db.db, ws.id, async (s) => startConnect(t.e, await here(s, t.e), "facebook", await ownerId(ws.id)));
    await expect(withWorkspace(db.db, ws.id, async (s) => completeConnect(t.e, await here(s, t.e), "facebook", state, "denied"))).rejects.toMatchObject({ code: "permission_denied" });
  });

  it("transient failures retry after 30 s, 2 min and 10 min, then stop with the reason", async () => {
    const { ws, t } = await world({ platforms: ["mock"] });
    const fake = fakePlatform();
    t.adapters.register(fake.adapter);
    for (let i = 0; i < 4; i++) fake.failNext({ ok: false, publishId: "x", reason: "Mock took too long.", retryable: true, errorClass: "transient" });
    const p = await post(ws.id, { platforms: ["mock"] });
    await tick(t.e);
    const delays: number[] = [];
    for (let i = 0; i < 5; i++) {
      const next = t.next();
      if (!next.length) break;
      if (i > 0) delays.push(next[0].delayMs);
      await runPublishJob(t.e, next[0].ref);
    }
    expect(delays).toEqual([...RETRY_DELAYS_MS]);
    const [j] = await jobs(ws.id, p.id);
    expect(j.state).toBe("failed");
    expect(j.attempts.map((a) => a.errorClass)).toEqual(["transient", "transient", "transient", "transient"]);
    expect((await postRow(ws.id, p.id))!.failReason).toBe("Mock took too long.");
    expect(fake.created).toHaveLength(0);

    // Retry starts a new cycle on the same job (with a smaller image when asked) and publishes once.
    const out = outbox();
    await withWorkspace(db.db, ws.id, async (s) => retryJob(t.e, await here(s, t.e), (await publishingRepo.get(s, j.id))!, true, out));
    await flush(t.e, ws.id, out);
    expect((await postRow(ws.id, p.id))!.status).toBe("publishing");
    expect(await t.runAll()).toEqual(["published"]);
    expect(await jobs(ws.id, p.id)).toHaveLength(1);
    expect((await jobs(ws.id, p.id))[0].checkpoint).toMatchObject({ smallerImage: true, tries: 0 });
    expect(fake.created).toHaveLength(1);
  });

  it("Retry-After is honoured; a refused post fails at once; a lost login holds the post and marks the account", async () => {
    const { ws, t, accounts } = await world({ platforms: ["mock"] });
    const fake = fakePlatform();
    t.adapters.register(fake.adapter);
    fake.failNext({ ok: false, publishId: "x", reason: "Slow down.", retryable: true, retryAfterMs: 300_000 });
    const a = await post(ws.id, { platforms: ["mock"] });
    await tick(t.e);
    await runPublishJob(t.e, t.next()[0].ref);
    expect(t.mine()[0].delayMs).toBe(300_000);
    t.next();

    fake.failNext({ ok: false, publishId: "x", reason: "The image is too big.", retryable: false, errorClass: "permanent", code: "media_size" });
    const b = await post(ws.id, { platforms: ["mock"] });
    await startNow(t, ws.id, b.id);
    await t.runAll(1);
    expect((await postRow(ws.id, b.id))!.status).toBe("failed");
    expect((await jobs(ws.id, b.id))[0].attempts.map((x) => [x.errorClass, x.errorCode])).toEqual([["permanent", "media_size"]]);

    fake.failNext({ ok: false, publishId: "x", reason: "Access ended.", retryable: false, errorClass: "auth" });
    const c = await post(ws.id, { platforms: ["mock"] });
    await startNow(t, ws.id, c.id);
    expect(await t.runAll(1)).toEqual(["held"]);
    expect((await postRow(ws.id, c.id))!.status).toBe("reconnect");
    expect((await withWorkspace(db.db, ws.id, (s) => accountsRepo.get(s, accounts.mock)))!.status).toBe("needs_reconnect");
    expect((await jobs(ws.id, c.id))[0].attempts).toHaveLength(0);
    void a;
  });

  it("one publishing job per account at a time: the second waits without using a try", async () => {
    const { ws, t } = await world({ platforms: ["mock"] });
    const a = await post(ws.id, { platforms: ["mock"] });
    const b = await post(ws.id, { platforms: ["mock"] });
    await tick(t.e);
    const [ra, rb] = t.next().map((x) => x.ref);
    t.crashNext("step2"); // the first stops mid-way (still publishing, lease held)
    await expect(runPublishJob(t.e, ra)).rejects.toThrow(/simulated crash/);
    expect(await runPublishJob(t.e, rb)).toBe("busy");
    expect(t.mine()[0].delayMs).toBe(t.e.o.busyDelayMs);
    const second = [...(await jobs(ws.id, a.id)), ...(await jobs(ws.id, b.id))].find((j) => j.id === rb.jobId)!;
    expect(second.state).toBe("queued");
    expect(second.attempts).toHaveLength(0);
    // the first worker's lease ends; the reaper hands it back and both go out, one after the other
    t.leaseClock.tick(t.e.o.leaseMs + 1_000);
    await reap(t.e);
    t.next();
    await requeue(t.e);
    expect(await t.runAll()).toEqual(expect.arrayContaining(["published"]));
  });

  describe("a crash at any point never posts twice", () => {
    const POINTS = ["claimed", "step1", "step2", "step3", "step4", "beforePublish", "afterPublishCall", "step5"];
    for (const findExisting of [true, false]) {
      for (const point of POINTS) {
        it(`${findExisting ? "no idempotency key, findExisting" : "idempotent job key"}: crash at ${point}`, async () => {
          const { ws, t } = await world({ platforms: ["mock"] });
          const fake = fakePlatform(undefined, { withFindExisting: findExisting, idempotent: !findExisting });
          t.adapters.register(fake.adapter);
          const p = await post(ws.id, { platforms: ["mock"] });
          await tick(t.e);
          t.crashNext(point);
          await expect(runPublishJob(t.e, t.next()[0].ref)).rejects.toThrow(/simulated crash/);

          // The worker is gone; its lease runs out; the reaper hands the job back; it runs again.
          t.leaseClock.tick(t.e.o.leaseMs + 1_000);
          expect(await reap(t.e)).toBeGreaterThanOrEqual(1);
          const [j] = await jobs(ws.id, p.id);
          expect(j.outcomeUnknown).toBe(point === "afterPublishCall" || point === "beforePublish");
          expect(await t.runAll()).toEqual(["published"]);
          expect(fake.created).toHaveLength(1);
          expect((await postRow(ws.id, p.id))!.status).toBe("published");
          const [done] = await jobs(ws.id, p.id);
          expect(done.externalId).toBe(fake.created[0].id);
          expect((await jobs(ws.id, p.id))[0].claimedBy).toBeNull();
        });
      }
    }
  });

  it("an unknown outcome is checked before trying again (adopts the post it finds)", async () => {
    const { ws, t } = await world({ platforms: ["mock"] });
    const fake = fakePlatform();
    t.adapters.register(fake.adapter);
    const original = fake.adapter.publish.bind(fake.adapter);
    let calls = 0;
    fake.adapter.publish = async (...args) => {
      calls++;
      await original(...args); // it posts…
      throw new Error("socket hang up"); // …but the answer never arrives
    };
    const p = await post(ws.id, { platforms: ["mock"] });
    await tick(t.e);
    expect(await t.runAll(1)).toEqual(["retry"]);
    const [j] = await jobs(ws.id, p.id);
    expect(j.outcomeUnknown).toBe(true);
    expect(j.attempts[0].errorClass).toBe("unknown");
    expect(await t.runAll()).toEqual(["published"]);
    expect(calls).toBe(1);
    expect(fake.created).toHaveLength(1);
  });

  it("when Redis loses the queue, the next tick hands queued jobs over again", async () => {
    const { ws, t } = await world();
    const p = await post(ws.id);
    await tick(t.e);
    t.next(); // flushed
    expect(await requeue(t.e)).toBeGreaterThanOrEqual(2);
    expect(await t.runAll()).toEqual(["published", "published"]);
    expect((await postRow(ws.id, p.id))!.status).toBe("published");
  });

  it("the mock platform's failure switch works through the engine (used by the e2e tests)", async () => {
    const { ws, t } = await world({ platforms: ["instagram"] });
    mockControls.failNext.push("instagram:permanent");
    const p = await post(ws.id, { platforms: ["instagram"] });
    await startNow(t, ws.id, p.id);
    await t.runAll();
    expect((await postRow(ws.id, p.id))!.status).toBe("failed");
    mockControls.reset();
  });

  it("token health refreshes accounts whose access is ending and holds work when access has ended", async () => {
    const { ws, t, accounts } = await world({ tokenEnds: later(2 * DAY) });
    expect(await tokenHealth(t.e)).toMatchObject({ refreshed: 2 });
    const acc = await withWorkspace(db.db, ws.id, (s) => accountsRepo.get(s, accounts.facebook));
    expect(acc!.tokenExpiresAt!.getTime()).toBeGreaterThan(later(50 * DAY).getTime());

    const ended = await world({ platforms: ["mock"], tokenEnds: ago(DAY) });
    const fake = fakePlatform();
    fake.adapter.refresh = async () => ({ state: "expired", expiresAt: null });
    ended.t.adapters.register(fake.adapter);
    const p = await post(ended.ws.id, { platforms: ["mock"] });
    await withWorkspace(db.db, ended.ws.id, async (s) => {
      const h = await here(s, ended.t.e);
      // a job that was queued before access ended
      await publishingRepo.insert(s, { postId: p.id, platform: "mock", socialAccountId: ended.accounts.mock, idempotencyKey: `k-${p.id}`, postVersionHash: "1", runAt: h.now });
      await postsRepo.update(s, p.id, { status: "publishing" });
    });
    expect(await tokenHealth(ended.t.e)).toMatchObject({ ended: 1 });
    expect((await withWorkspace(db.db, ended.ws.id, (s) => accountsRepo.get(s, ended.accounts.mock)))!.status).toBe("needs_reconnect");
    expect((await jobs(ended.ws.id, p.id))[0].state).toBe("reconnect");
    expect((await postRow(ended.ws.id, p.id))!.status).toBe("reconnect");
    expect(await tokenHealth(ended.t.e)).toMatchObject({ ended: 0 }); // notified once, not daily
  });

  it("metric windows are stored once and fill the first results", async () => {
    const { ws, t } = await world({ platforms: ["mock"] });
    const p = await post(ws.id, { platforms: ["mock"] });
    await tick(t.e);
    await t.runAll();
    const [j] = await jobs(ws.id, p.id);
    expect(await collectMetrics(t.e, { workspaceId: ws.id, jobId: j.id, window: "24h" })).toBe(true);
    expect(await collectMetrics(t.e, { workspaceId: ws.id, jobId: j.id, window: "24h" })).toBe(false);
    expect((await jobs(ws.id, p.id))[0].firstResults).toMatch(/reach · .* likes/);
  });

  async function ownerId(ws: string) {
    const m = await withSystem(db.db, (s) => s.tx.select().from(schema.members).where(eqId(schema.members.workspaceId, ws)));
    if (m[0]) return m[0].id;
    const id = uuidv7();
    await withSystem(db.db, (s) => s.tx.insert(schema.members).values({ id, workspaceId: ws, email: `o-${id}@shop.test`, role: "owner", status: "active" }));
    return id;
  }
});

import { eq } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
function eqId(col: AnyPgColumn, v: string) {
  return eq(col, v);
}
void (null as unknown as Db);
