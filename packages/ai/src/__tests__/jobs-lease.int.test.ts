/* Stuck jobs (A8 browser-test fix, TEST_INFRA=1): a worker that dies mid-job leaves its run `running` with a lease it
   no longer renews. The queue's retry of the stalled job waits while the lease holds ("busy"), then takes the run over
   and finishes it; the try that lost the run can't overwrite it; a run started too many times fails honestly; with no
   retry, the sweeper fails it and the video project says "failed, try again"; a new start never joins a dead run. */
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { FakeClock, uuidv7 } from "@contentbee/config";
import { aiRepo, automationRepo, mediaRepo, withWorkspace } from "@contentbee/db";
import { createTestDatabase, makeMember, makePost, makeProduct, makeWorkspace, type TestDb } from "@contentbee/db/testing";
import { MemoryObjectStore, photoForCutout } from "@contentbee/media";
import { storageKeys } from "@contentbee/shared/rules/media";
import { FakeRenderer, type RenderInput, type RenderResult, type VideoRenderer } from "@contentbee/video";
import { fakeImageEngine } from "../images";
import { AI_LEASE_MS, AI_MAX_STARTS, runJob, startJob, sweepStaleRuns, SWEEP_AFTER_MS, VIDEO_STOPPED_TEXT } from "../jobs";
import { fakeAi, TEST_CAPS } from "../testing";
import { fakeVideoEngine, infoOf, planVideo } from "../videos";

const run = process.env.TEST_INFRA === "1";
const NOW = "2026-07-06T10:00:00Z";

/** A renderer that hangs until told (a worker that dies mid-render never comes back). */
class HangingRenderer implements VideoRenderer {
  readonly name = "fake" as const;
  started = 0;
  private release: ((r: RenderResult) => void) | null = null;
  private fail: ((e: Error) => void) | null = null;
  constructor(private readonly real = new FakeRenderer("fake")) {}
  async render(input: RenderInput, onProgress?: (share: number) => void): Promise<RenderResult> {
    this.started++;
    if (this.started > 1) return this.real.render(input, onProgress);
    onProgress?.(0.35);
    return new Promise((ok, no) => {
      this.release = ok;
      this.fail = no;
    });
  }
  /** The first (dead) try's render ends late, with an error. */
  dieLate() {
    this.fail?.(new Error("killed"));
  }
}

describe.skipIf(!run)("AI jobs survive a worker that dies mid-job (A8 fix)", () => {
  let db: TestDb;
  let jpeg: Buffer;
  beforeAll(async () => {
    db = await createTestDatabase(inject("dbTemplate"));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="100%" height="100%" fill="#f1f0ee"/><rect x="200" y="220" width="200" height="460" rx="30" fill="#b02838"/></svg>`;
    jpeg = (await photoForCutout(Buffer.from(svg))).jpeg;
  });
  afterAll(async () => db?.drop());

  async function world(renderer: VideoRenderer = new FakeRenderer("fake")) {
    const ws = await makeWorkspace(db.db, { category: "beauty", color: "#c0392b", captionLanguages: ["en"], defaultLanguage: "en" });
    const owner = await makeMember(db.db, ws.id, "owner");
    const store = new MemoryObjectStore();
    const product = await makeProduct(db.db, ws.id, { name: "Rose Eau de Parfum", price: 54, priceKnown: true });
    const id = uuidv7();
    const key = storageKeys.media(ws.id, id, "jpg");
    await store.put(key, jpeg, "image/jpeg");
    await withWorkspace(db.db, ws.id, async (s) => {
      await mediaRepo.create(s, { id, kind: "image", source: "upload", storageKey: key, name: "rose.jpg", mime: "image/jpeg", bytes: jpeg.length, width: 600, height: 800, status: "ready", createdBy: owner.id });
      await mediaRepo.setProductPhotos(s, product.id, [id]);
    });
    const post = await makePost(db.db, ws.id, "draft", { format: "reel", platforms: ["facebook", "instagram"], scheduledAt: new Date("2026-07-08T15:00:00Z"), productId: product.id });
    const images = fakeImageEngine(store);
    const videos = fakeVideoEngine(store, { renderer });
    const clock = new FakeClock(NOW);
    // (A8 re-test 3) the progress the page hears, per job, from every worker
    const heard: { jobId: string; pct: number }[] = [];
    const events = { emit: async (_w: string, e: { type: string; jobId?: string; pct?: number }) => void (e.type === "ai.progress" && heard.push({ jobId: e.jobId!, pct: e.pct! })) };
    const ai = fakeAi({ db: db.db, clock, caps: TEST_CAPS, images, videos, events });
    const ref = { workspaceId: ws.id, memberId: owner.id };
    // another worker process (its own engine, the same database, storage and time)
    const other = fakeAi({ db: db.db, clock, caps: TEST_CAPS, images, videos: fakeVideoEngine(store), events });
    await planVideo({ meter: ai.meter, images, videos, db: db.db, clock, llm: null }, ref, post.id, "Showcase");
    const runRow = (id: string) => withWorkspace(db.db, ws.id, (s) => aiRepo.getRun(s, id));
    const project = () => withWorkspace(db.db, ws.id, (s) => automationRepo.video(s, post.id));
    const usage = (runId: string) => withWorkspace(db.db, ws.id, async (s) => (await aiRepo.usageRows(s, 500)).filter((u) => u.runId === runId));
    return { ws, post, ai, other, ref, clock, runRow, project, heard, usage };
  }

  it("kill mid-job: the retry waits while the dead try's lease holds, then takes over and finishes; the dead try can't overwrite", async () => {
    const hang = new HangingRenderer();
    const w = await world(hang);
    const job = await startJob(w.ai, w.ref, "video.render", { postId: w.post.id }, w.post.id);
    const ref = w.ai.memQueue.drain()[0];
    // the first try starts and dies in the render (its promise never settles in time; it renews nothing)
    const dead = runJob(w.ai, ref, { final: false, owner: "dead-try" });
    for (let i = 0; i < 1500 && hang.started === 0; i++) await new Promise((r) => setTimeout(r, 20));
    expect(hang.started).toBe(1);
    expect((await w.project())?.renderState).toBe("rendering");
    const stuck = await w.runRow(job.id);
    expect(stuck).toMatchObject({ status: "running", owner: "dead-try", starts: 1 });
    // (A8 re-test 3) the dead try holds the render's cost reservation
    expect((await w.usage(job.id)).map((u) => u.status)).toContain("reserved");
    const reached = (await w.project())?.info as { progress?: number };
    expect(reached.progress ?? 0).toBeGreaterThan(5);

    // the queue re-runs the stalled job at once: the lease still holds → "busy" (looked at again when it ends)
    let busyUntil = 0;
    expect(await runJob(w.other, ref, { final: false, owner: "retry-1", onBusy: (ms) => (busyUntil = ms) })).toBe("busy");
    expect(busyUntil).toBe(stuck!.leaseUntil!.getTime());

    // the lease runs out: the retry takes the run over and finishes the video
    w.clock.tick(AI_LEASE_MS + 1000);
    expect(await runJob(w.other, ref, { final: false, owner: "retry-2" })).toBe("done");
    const done = await w.runRow(job.id);
    expect(done).toMatchObject({ status: "done", owner: "retry-2", starts: 2 });
    // (A8 re-test 3) the dead try's reservation was given back (nothing stays reserved), the retry's own is recorded
    const rows = await w.usage(job.id);
    expect(rows.filter((u) => u.status === "reserved")).toHaveLength(0);
    expect(rows.map((u) => u.status)).toEqual(expect.arrayContaining(["released", "recorded"]));
    // (A8 re-test 3) what the page heard never went back, across both tries
    const pcts = w.heard.filter((e) => e.jobId === job.id).map((e) => e.pct);
    expect(pcts.length).toBeGreaterThan(3);
    for (let i = 1; i < pcts.length; i++) expect(pcts[i]).toBeGreaterThanOrEqual(pcts[i - 1]);
    const v = await w.project();
    expect(v?.renderState).toBe("done");
    expect(infoOf(v).output?.mediaId).toBeTruthy();

    // the dead try's render fails late: it no longer owns the run, so neither the run nor the project change
    hang.dieLate();
    expect(await dead).toBe("skipped");
    expect((await w.runRow(job.id))?.status).toBe("done");
    expect((await w.project())?.renderState).toBe("done");
  });

  it("a run started too many times fails honestly instead of starting again", async () => {
    const w = await world();
    const job = await startJob(w.ai, w.ref, "video.render", { postId: w.post.id }, w.post.id);
    const ref = w.ai.memQueue.drain()[0];
    await withWorkspace(db.db, w.ws.id, async (s) => {
      for (let i = 0; i < AI_MAX_STARTS; i++) {
        await aiRepo.startRun(s, job.id, { owner: `try-${i}`, until: new Date(w.clock.now().getTime() + AI_LEASE_MS), now: new Date(w.clock.now().getTime() + (i ? AI_LEASE_MS * 2 : 0)) });
      }
      await automationRepo.upsertVideo(s, w.post.id, { renderState: "rendering", info: { ...infoOf(await automationRepo.video(s, w.post.id)), jobId: job.id, progress: 51 } });
    });
    w.clock.tick(AI_LEASE_MS + 1000);
    expect(await runJob(w.ai, ref, { final: false, owner: "next" })).toBe("failed");
    expect(await w.runRow(job.id)).toMatchObject({ status: "failed", error: VIDEO_STOPPED_TEXT });
    expect(await w.project()).toMatchObject({ renderState: "failed", info: expect.objectContaining({ error: VIDEO_STOPPED_TEXT, jobId: null }) });
  });

  it("with no retry, the sweeper fails a dead run (the project shows failed, try again) and a new start makes a new run", async () => {
    const w = await world();
    const job = await startJob(w.ai, w.ref, "video.render", { postId: w.post.id }, w.post.id);
    w.ai.memQueue.drain();
    await withWorkspace(db.db, w.ws.id, async (s) => {
      await aiRepo.startRun(s, job.id, { owner: "dead", until: new Date(w.clock.now().getTime() + AI_LEASE_MS), now: w.clock.now() });
      await automationRepo.upsertVideo(s, w.post.id, { renderState: "rendering", info: { ...infoOf(await automationRepo.video(s, w.post.id)), jobId: job.id, progress: 51 } });
    });
    // the dead try had reserved its render's cost
    await w.ai.meter.reserve({ workspaceId: w.ws.id, memberId: null, runId: job.id, jobId: job.id }, "video.render", "fake", "fake", 5000);
    expect((await w.usage(job.id)).map((u) => u.status)).toEqual(["reserved"]);
    // not yet: the lease ran out, but the queue's retry still has its chance
    w.clock.tick(AI_LEASE_MS + 1000);
    expect((await sweepStaleRuns(w.ai, db.db)).failed).toBe(0);
    // long enough: failed honestly
    w.clock.tick(SWEEP_AFTER_MS);
    expect((await sweepStaleRuns(w.ai, db.db)).failed).toBe(1);
    expect(await w.runRow(job.id)).toMatchObject({ status: "failed", error: VIDEO_STOPPED_TEXT });
    expect(await w.project()).toMatchObject({ renderState: "failed", info: expect.objectContaining({ error: VIDEO_STOPPED_TEXT, progress: 51 }) });
    // (A8 re-test 3) a reservation the dead try held is given back when the sweeper fails the run
    expect((await w.usage(job.id)).filter((u) => u.status === "reserved")).toHaveLength(0);
    // a second sweep changes nothing
    expect((await sweepStaleRuns(w.ai, db.db)).failed).toBe(0);
    // try again: a new run
    const again = await startJob(w.ai, w.ref, "video.render", { postId: w.post.id }, w.post.id);
    expect(again.id).not.toBe(job.id);
    expect(again.status).toBe("queued");
  });

  it("any job kind: a start never joins a run whose worker died; a live run is joined", async () => {
    const w = await world();
    const ai = { ...w.ai, fetchPage: async () => ({ url: "u", title: "t", description: "", text: "x" }) };
    const first = await startJob(ai, w.ref, "website.read", { url: "a.example" });
    w.ai.memQueue.drain();
    await withWorkspace(db.db, w.ws.id, (s) => aiRepo.startRun(s, first.id, { owner: "dead", until: new Date(w.clock.now().getTime() + AI_LEASE_MS), now: w.clock.now() }));
    // alive: joined
    expect((await startJob(ai, w.ref, "website.read", { url: "a.example" })).id).toBe(first.id);
    // dead: a new run, the dead one failed
    w.clock.tick(AI_LEASE_MS + 1000);
    const next = await startJob(ai, w.ref, "website.read", { url: "a.example" });
    expect(next.id).not.toBe(first.id);
    expect((await w.runRow(first.id))?.status).toBe("failed");
  });
});
