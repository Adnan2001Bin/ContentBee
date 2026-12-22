/* B8 engine tests on a real database with the REAL Facebook and Instagram adapters talking to the recorded-response
   Graph fake (testing.md §5 B8): the connect flow (state once, tokens sealed, owner id kept), every step of a real
   publish (public media links, Instagram containers saved in the checkpoint and reused after a crash, an expired
   container uploaded again, Facebook's findExisting), the live Instagram allowance and the rate gate (both wait
   without using a try), an ended login at Meta, metrics, and the data-deletion flow. */
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { uuidv7 } from "@contentbee/config";
import { accountsRepo, postsRepo, publishingRepo, schema, withSystem, withWorkspace } from "@contentbee/db";
import { createTestDatabase, makePost, makeWorkspace, type TestDb } from "@contentbee/db/testing";
import { META_PLATFORMS } from "@contentbee/platforms-server";
import { FAKE_IDS, fakeMeta, type FakeGraph } from "@contentbee/platforms-server/testing";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { and, eq } from "drizzle-orm";
import { addAccount, completeConnect, forgetPlatformUser, startConnect } from "../accounts";
import { here } from "../deps";
import { flush, outbox, runPublishJob } from "../publish";
import { rateKeys } from "../rate";
import { collectMetrics, reap, tick } from "../scheduler";
import { makeTestEngine } from "../testing";

const run = process.env.TEST_INFRA === "1";
const NOW = new Date("2026-04-06T15:00:00Z");

describe.skipIf(!run)("publishing engine with the Meta plug-ins (B8)", () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDatabase(inject("dbTemplate"));
  });
  afterAll(async () => db?.drop());

  /** A workspace whose Facebook Page and Instagram account were connected through the real login flow. */
  async function world(opts: { containerPolls?: number } = {}) {
    const ws = await makeWorkspace(db.db, { timezone: "UTC" });
    const member = await owner(ws.id);
    const links: string[] = [];
    const t = makeTestEngine(db.db, {
      now: NOW.toISOString(),
      options: { processingPollMs: 0 },
      media: { url: async (_ws, mediaId, platform, o) => (links.push(`${platform}:${mediaId}:${o.smaller}`), `https://app.contentbee.test/v1/public/media/${platform}-${mediaId}`) },
    });
    const meta = fakeMeta({ containerPolls: opts.containerPolls ?? 1, videoPolls: 1 });
    t.adapters.register(meta.facebook);
    t.adapters.register(meta.instagram);
    for (const p of ["facebook", "instagram"] as PlatformId[]) await connect(t, ws.id, member, p, p === "facebook" ? FAKE_IDS.page : FAKE_IDS.ig);
    const mine = () => t.queue.published.filter((x) => x.ref.workspaceId === ws.id);
    const next = () => {
      const m = mine();
      t.queue.published.length = 0;
      return m;
    };
    return { ws, t, graph: meta.graph as FakeGraph, links, next, runAll: (max?: number) => t.runAll(max, ws.id) };
  }

  async function connect(t: ReturnType<typeof makeTestEngine>, ws: string, member: string, platform: PlatformId, externalId: string) {
    const out = outbox();
    await withWorkspace(db.db, ws, async (s) => {
      const h = await here(s, t.e);
      const { state } = await startConnect(t.e, h, platform, member);
      const picks = await completeConnect(t.e, h, platform, state, "AQB-login-code");
      expect(JSON.stringify(picks)).not.toContain("PAGE-TOKEN");
      await addAccount(t.e, h, { platform, pendingId: picks[0].pendingId, externalId }, member, out);
    });
    await flush(t.e, ws, out);
  }

  /** A scheduled post with ready photos (or a video) attached. */
  async function post(ws: string, platforms: string[], format = "image", files = 1) {
    const p = await makePost(db.db, ws, "scheduled", { scheduledAt: new Date(NOW.getTime() - 60_000), platforms, format });
    await withSystem(db.db, async (s) => {
      for (let i = 0; i < files; i++) {
        const id = uuidv7();
        const video = format === "reel" || format === "video";
        await s.tx.insert(schema.mediaAssets).values({ id, workspaceId: ws, kind: video ? "video" : "image", source: "upload", storageKey: `k/${id}`, mime: video ? "video/mp4" : "image/jpeg", bytes: 900_000, width: 1080, height: video ? 1920 : 1350, durationMs: video ? 12_000 : null, status: "ready" });
        await s.tx.insert(schema.postMedia).values({ workspaceId: ws, postId: p.id, mediaId: id, position: i });
      }
    });
    return p;
  }
  const jobs = (ws: string, postId: string) => withWorkspace(db.db, ws, (s) => publishingRepo.forPostWithAttempts(s, postId));
  const job = async (ws: string, postId: string, platform: string) => (await jobs(ws, postId)).find((j) => j.platform === platform)!;
  const status = async (ws: string, postId: string) => (await withWorkspace(db.db, ws, (s) => postsRepo.get(s, postId)))!.status;

  it("connects through the real login: the token is sealed to the account and the Meta user is kept for deletion requests", async () => {
    const { ws } = await world();
    const rows = await withSystem(db.db, (s) => s.tx.select().from(schema.socialAccounts).where(eq(schema.socialAccounts.workspaceId, ws.id)));
    expect(rows.map((r) => [r.platform, r.externalId, r.platformUserId, r.tokenExpiresAt]).sort()).toEqual([
      ["facebook", FAKE_IDS.page, FAKE_IDS.user, null],
      ["instagram", FAKE_IDS.ig, FAKE_IDS.user, null],
    ]);
    for (const r of rows) {
      expect(r.tokenCiphertext).toBeTruthy();
      expect(r.tokenCiphertext!.toString("utf8")).not.toContain("PAGE-TOKEN");
    }
  });

  it("an image goes to the Page as a photo and to Instagram through a container, from public links of the platform's own copy", async () => {
    const { ws, t, graph, links, runAll } = await world();
    const p = await post(ws.id, ["facebook", "instagram"]);
    expect((await tick(t.e)).started).toBe(2);
    expect(await runAll()).toEqual(["published", "published"]);
    expect(await status(ws.id, p.id)).toBe("published");
    expect(links.map((l) => l.split(":")[0]).sort()).toEqual(["facebook", "instagram"]);
    const photo = graph.calls.find((c) => c.path.endsWith(`/${FAKE_IDS.page}/photos`))!;
    expect(photo.params.url).toMatch(/\/v1\/public\/media\/facebook-/);
    const ig = await job(ws.id, p.id, "instagram");
    expect((ig.checkpoint as { upload?: { ref: string } }).upload?.ref).toBe(graph.calls.find((c) => c.path.endsWith("/media_publish"))!.params.creation_id);
    expect(ig.externalUrl).toMatch(/instagram\.com\/p\//);
    expect((await job(ws.id, p.id, "facebook")).externalUrl).toMatch(/facebook\.com\//);
    expect(graph.posts).toHaveLength(1);
    expect(graph.igMedia).toHaveLength(1);
  });

  for (const point of ["step3", "step4", "beforePublish", "afterPublishCall"]) {
    it(`Instagram: a crash at ${point} reuses the saved container and publishes once`, async () => {
      const { ws, t, graph, runAll, next } = await world();
      const p = await post(ws.id, ["instagram"], "carousel", 3);
      await tick(t.e);
      t.crashNext(point);
      await expect(runPublishJob(t.e, next()[0].ref)).rejects.toThrow(/simulated crash/);
      t.leaseClock.tick(t.e.o.leaseMs + 1_000);
      expect(await reap(t.e)).toBeGreaterThanOrEqual(1);
      expect(await runAll()).toEqual(["published"]);
      expect(graph.containers.size).toBe(4); // 3 items + the carousel, made once
      expect(graph.igMedia).toHaveLength(1);
      expect(await status(ws.id, p.id)).toBe("published");
    });
  }

  it("Facebook: a crash after the publish call finds the post instead of posting again", async () => {
    const { ws, t, graph, runAll, next } = await world();
    const p = await post(ws.id, ["facebook"], "carousel", 2);
    await tick(t.e);
    t.crashNext("afterPublishCall");
    await expect(runPublishJob(t.e, next()[0].ref)).rejects.toThrow(/simulated crash/);
    t.leaseClock.tick(t.e.o.leaseMs + 1_000);
    await reap(t.e);
    expect((await job(ws.id, p.id, "facebook")).outcomeUnknown).toBe(true);
    expect(await runAll()).toEqual(["published"]);
    expect(graph.posts).toHaveLength(1);
    expect((await job(ws.id, p.id, "facebook")).externalId).toBe(graph.posts[0].id);
  });

  it("an Instagram container that expired is uploaded again on the next try", async () => {
    const { ws, t, graph, runAll, next } = await world();
    const p = await post(ws.id, ["instagram"], "reel");
    await tick(t.e);
    t.crashNext("step3"); // the container exists, then the worker stops for a day
    await expect(runPublishJob(t.e, next()[0].ref)).rejects.toThrow(/simulated crash/);
    graph.setContainer([...graph.containers.keys()][0], "EXPIRED");
    t.leaseClock.tick(t.e.o.leaseMs + 1_000);
    await reap(t.e);
    expect(await runAll()).toEqual(["retry", "published"]);
    const j = await job(ws.id, p.id, "instagram");
    expect(j.attempts.map((a) => a.errorCode)).toEqual(["upload_expired", null]);
    expect(graph.containers.size).toBe(2);
    expect(graph.igMedia).toHaveLength(1);
  });

  it("Instagram's live allowance: when it is used up the job waits, without using a try and without calling Meta", async () => {
    const { ws, t, graph, next } = await world();
    graph.setQuotaUsage(50);
    const p = await post(ws.id, ["instagram"]);
    await tick(t.e);
    expect(await runPublishJob(t.e, next()[0].ref)).toBe("waiting");
    const j = await job(ws.id, p.id, "instagram");
    expect([j.state, j.attempts.length, j.note]).toEqual(["queued", 0, "Instagram's daily posting limit is used up. Waiting for room"]);
    expect(next()[0].delayMs).toBe(t.e.o.quotaWaitMs);
    expect(graph.calls.filter((c) => c.method === "POST")).toHaveLength(0);
    // the read is cached (10 minutes): room opening on Meta is seen after the cache ends
    graph.setQuotaUsage(3);
    t.leaseClock.tick(t.e.o.quotaCacheMs + 1);
    await t.e.queue.publish({ workspaceId: ws.id, jobId: j.id, seq: 99 }, 0);
    expect(await t.runAll(5, ws.id)).toContain("published");
  });

  it("a Page rate limit closes the gate for that account (wait from Meta's header); its next job waits too, no tries used", async () => {
    const { ws, t, graph, next } = await world();
    graph.failNext(/\/photos$/, "error_page_rate_limit", { method: "POST", headers: { "X-Business-Use-Case-Usage": JSON.stringify({ [FAKE_IDS.page]: [{ type: "pages", call_count: 100, estimated_time_to_regain_access: 7 }] }) } });
    const a = await post(ws.id, ["facebook"]);
    await tick(t.e);
    expect(await runPublishJob(t.e, next()[0].ref)).toBe("waiting");
    const acct = (await withWorkspace(db.db, ws.id, (s) => accountsRepo.forPlatform(s, "facebook")))!;
    expect(await t.e.rate.waitMs(rateKeys("facebook", acct.id)[0])).toBe(7 * 60_000);
    expect((await job(ws.id, a.id, "facebook")).attempts).toHaveLength(0);
    const b = await post(ws.id, ["facebook"]);
    await tick(t.e);
    const before = graph.calls.length;
    for (const { ref } of next()) expect(await runPublishJob(t.e, ref)).toBe("waiting");
    expect(graph.calls.length).toBe(before); // nothing sent to Meta while the gate is closed
    t.leaseClock.tick(7 * 60_000 + 1);
    expect(await t.runAll(5, ws.id)).toEqual(expect.arrayContaining(["published", "published"]));
    expect(await status(ws.id, b.id)).toBe("published");
    expect(graph.posts).toHaveLength(2);
  });

  it("a login Meta ended holds the post and asks for a reconnect", async () => {
    const { ws, t, graph, runAll } = await world();
    graph.invalidate(FAKE_IDS.pageToken);
    const p = await post(ws.id, ["facebook"]);
    await tick(t.e);
    expect(await runAll()).toEqual(["held"]);
    expect(await status(ws.id, p.id)).toBe("reconnect");
    expect((await withWorkspace(db.db, ws.id, (s) => accountsRepo.forPlatform(s, "facebook")))!.status).toBe("needs_reconnect");
  });

  // (V1, own videos) the owner's own uploaded video goes out as it is, through the official video APIs
  it("(V1) the owner's video on a Reel post: a Facebook Reel (upload, then finish) and an Instagram Reel container", async () => {
    const { ws, t, graph, runAll } = await world();
    const p = await post(ws.id, ["facebook", "instagram"], "reel");
    expect((await tick(t.e)).started).toBe(2);
    expect(await runAll()).toEqual(["published", "published"]);
    expect(await status(ws.id, p.id)).toBe("published");
    expect(graph.calls.filter((c) => c.path.endsWith("/video_reels")).map((c) => c.params.upload_phase)).toEqual(["start", "finish"]);
    expect(graph.calls.find((c) => c.host === "rupload.facebook.com")!.headers.file_url).toMatch(/\/v1\/public\/media\/facebook-/);
    expect(graph.calls.find((c) => c.path.endsWith(`/${FAKE_IDS.ig}/media`))!.params).toMatchObject({ media_type: "REELS", video_url: expect.stringMatching(/\/v1\/public\/media\/instagram-/) });
    expect(graph.calls.some((c) => c.path.endsWith("/photos"))).toBe(false);
  });

  it("(V1) the owner's video as a Facebook feed video goes to the Page's videos", async () => {
    const { ws, t, graph, runAll } = await world();
    await post(ws.id, ["facebook"], "video");
    await tick(t.e);
    expect(await runAll()).toEqual(["published"]);
    expect(graph.calls.find((c) => c.path.endsWith(`/${FAKE_IDS.page}/videos`))!.params.file_url).toMatch(/\/v1\/public\/media\/facebook-/);
    expect(graph.calls.some((c) => c.path.endsWith("/video_reels"))).toBe(false);
  });

  it("(V1) a Reel post without the owner's video is never posted (no stand-in, no image): it fails with what to do", async () => {
    const { ws, t, graph, runAll } = await world();
    const p = await post(ws.id, ["facebook", "instagram"], "reel", 0);
    await tick(t.e);
    const out = await runAll();
    expect(out.every((x) => x === "failed")).toBe(true);
    expect(await status(ws.id, p.id)).toBe("failed");
    const js = await jobs(ws.id, p.id);
    expect(js.every((j) => j.attempts[0]?.errorCode === "media_missing" && /no video yet/.test(j.attempts[0]?.result ?? ""))).toBe(true);
    expect(graph.calls.filter((c) => c.method === "POST")).toEqual([]);
  });

  it("an Instagram version with only hashtags is never sent (live 2026-12-22); Facebook with words still goes", async () => {
    const { ws, t, graph, runAll } = await world();
    const p = await post(ws.id, ["facebook", "instagram"], "image");
    await withSystem(db.db, (s) =>
      s.tx.update(schema.postVersions).set({ captions: { en: "#FashionStore #SummerCollection #LinenSeason #OOTD" }, hashtags: [] }).where(and(eq(schema.postVersions.postId, p.id), eq(schema.postVersions.platform, "instagram"))),
    );
    await tick(t.e);
    expect((await runAll()).sort()).toEqual(["failed", "published"]);
    const ig = await job(ws.id, p.id, "instagram");
    expect(ig.attempts[0]).toMatchObject({ errorCode: "caption_empty" });
    expect(ig.attempts[0]?.result).toMatch(/Instagram caption has only hashtags/);
    expect(graph.calls.some((c) => c.method === "POST" && c.path.includes(FAKE_IDS.ig))).toBe(false);
  });

  it("metrics come from Meta's insights with the stored token", async () => {
    const { ws, t, runAll } = await world();
    const p = await post(ws.id, ["instagram"]);
    await tick(t.e);
    await runAll();
    const j = await job(ws.id, p.id, "instagram");
    expect(await collectMetrics(t.e, { workspaceId: ws.id, jobId: j.id, window: "24h" })).toBe(true);
    expect((await job(ws.id, p.id, "instagram")).firstResults).toBe("1,842 reach · 131 likes");
  });

  it("a Meta data-deletion request disconnects every account that login connected and wipes what we copied or pulled", async () => {
    const { ws, t, runAll } = await world();
    const other = await world(); // the same Meta login connected another workspace too
    const p = await post(ws.id, ["instagram"]);
    await tick(t.e);
    await runAll();
    const j = await job(ws.id, p.id, "instagram");
    await collectMetrics(t.e, { workspaceId: ws.id, jobId: j.id, window: "24h" });

    // other tests' workspaces in this database were connected by the same fake Meta login too
    expect(await forgetPlatformUser(t.e, META_PLATFORMS, FAKE_IDS.user, "deletion")).toBeGreaterThanOrEqual(4);
    for (const w of [ws.id, other.ws.id]) {
      const rows = await withSystem(db.db, (s) => s.tx.select().from(schema.socialAccounts).where(eq(schema.socialAccounts.workspaceId, w)));
      expect(rows.every((r) => r.disconnectedAt && !r.tokenCiphertext && !r.platformUserId && r.name === "Removed account")).toBe(true);
    }
    const metrics = await withSystem(db.db, (s) => s.tx.select().from(schema.postMetrics).where(eq(schema.postMetrics.workspaceId, ws.id)));
    expect(metrics).toHaveLength(0);
    expect((await job(ws.id, p.id, "instagram")).firstResults).toBeNull();
    expect(await status(ws.id, p.id)).toBe("published"); // the business's own post stays
    expect(await forgetPlatformUser(t.e, META_PLATFORMS, "someone-else", "deletion")).toBe(0);
  });

  async function owner(ws: string) {
    const id = uuidv7();
    await withSystem(db.db, (s) => s.tx.insert(schema.members).values({ id, workspaceId: ws, email: `o-${id}@shop.test`, role: "owner", status: "active" }));
    return id;
  }
});
