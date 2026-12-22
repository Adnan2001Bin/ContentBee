/* The text engine on a real database (A2, TEST_INFRA=1): a post.generate job writes every platform version in two
   caption languages (one non-Latin) through the state machine (idea → draft), meters the call in ai_usage, writes an
   audit row and a live event; a person's words written meanwhile are never overwritten; a reached cap or an outage on
   the last try leaves the simple version (no failed job); a member who lost the right to edit stops the job; Autopilot's
   sweep writes only idea posts on Autopilot platforms. */
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { FakeClock, uuidv7 } from "@contentbee/config";
import { MemoryObjectStore } from "@contentbee/media";
import { aiRepo, auditRepo, postsRepo, productsRepo, withSystem, withWorkspace } from "@contentbee/db";
import { createTestDatabase, makeMember, makePost, makeProduct, makeWorkspace, type TestDb } from "@contentbee/db/testing";
import { mediaAssets, notifications, postMedia, workspacePlatformModes, members, workspaces } from "@contentbee/db/schema";
import type { LiveEvent } from "@contentbee/shared/contract";
import type { PostAi } from "@contentbee/shared/rules/captions";
import { eq } from "drizzle-orm";
import { runJob, runQueued, startJob } from "../jobs";
import { prewriteSweep } from "../prewrite";
import { CAPTION_PROMPT_VERSION } from "../prompts/caption";
import { textOf } from "../providers/fake";
import { fakeAi, TEST_CAPS } from "../testing";

const run = process.env.TEST_INFRA === "1";
const NOW = "2026-04-06T15:00:00Z";

describe.skipIf(!run)("text engine on the database (A2)", () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDatabase(inject("dbTemplate"));
  });
  afterAll(async () => db?.drop());

  async function world(caps = TEST_CAPS) {
    const ws = await makeWorkspace(db.db, { captionLanguages: ["en", "bn"], defaultLanguage: "en" });
    const owner = await makeMember(db.db, ws.id, "owner");
    const product = await makeProduct(db.db, ws.id, { name: "Breezy Cotton Tunic", price: 54, priceKnown: true, sizes: "S, M, L", stock: 5, names: { bn: "ব্রিজি কটন টিউনিক" } });
    const post = await makePost(db.db, ws.id, "idea", { productId: product.id, platforms: ["facebook", "instagram"], scheduledAt: new Date("2026-04-07T15:00:00Z") });
    const events: LiveEvent[] = [];
    const ai = fakeAi({ db: db.db, clock: new FakeClock(NOW), caps: { ...caps }, events: { emit: async (_w, e) => void events.push(e) } });
    const ref = { workspaceId: ws.id, memberId: owner.id };
    const read = () => withWorkspace(db.db, ws.id, (s) => postsRepo.get(s, post.id));
    return { ws, owner, product, post, ai, ref, events, read };
  }

  it("an idea post becomes a draft with captions in two languages (one non-Latin), prices only from the product", async () => {
    const w = await world();
    const job = await startJob(w.ai, w.ref, "post.generate", { postId: w.post.id }, w.post.id);
    expect(await runQueued(w.ai, w.ai.memQueue.drain())).toEqual(["done"]);
    const r = (await w.read())!;
    expect(r.status).toBe("draft");
    const ai = r.ai as PostAi;
    expect(ai).toMatchObject({ runId: job.id, promptVersion: CAPTION_PROMPT_VERSION, provider: "fake", fallback: null });
    for (const v of r.versions) {
      const caps = v.captions as Record<string, string>;
      expect(caps.en).toContain("Breezy Cotton Tunic");
      expect(caps.bn).toMatch(/\p{Script=Bengali}/u);
      for (const t of [caps.en, caps.bn]) for (const m of t.matchAll(/\$\s?(\d+)/g)) expect(m[1]).toBe("54");
      expect(v.ratio).not.toBe("");
      expect(v.hashtags.length).toBeGreaterThan(0);
      // The caption in the box is the pre-selected (best) option.
      const set = ai.versions[v.platform as "facebook"]!.captions.en;
      expect(caps.en).toBe(set.options[set.best].text);
    }
    const usage = await withWorkspace(db.db, w.ws.id, (s) => aiRepo.usageRows(s));
    // A3: the writing call and the reviewer's call, both metered on the same run.
    expect(usage.map((u) => u.task).sort()).toEqual(["post.generate", "post.review"]);
    for (const u of usage) expect(u).toMatchObject({ status: "recorded", memberId: w.owner.id, runId: job.id });
    const audit = await withWorkspace(db.db, w.ws.id, (s) => auditRepo.list(s));
    expect(audit.find((a) => a.action === "post.written")).toMatchObject({ via: "ai", targetId: w.post.id });
    expect(w.events).toContainEqual({ type: "post.updated", postId: w.post.id });
    expect(w.events).toContainEqual({ type: "ai.done", jobId: job.id });
  });

  it("(V1) a post with the owner's own video: the writer sees the video's cover frame (from storage) and its length", async () => {
    const w = await world();
    const store = new MemoryObjectStore();
    const ai = fakeAi({ db: db.db, clock: new FakeClock(NOW), caps: { ...TEST_CAPS }, store });
    const video = uuidv7();
    const cover = uuidv7();
    await store.put(`k/${cover}`, Buffer.from("webp-cover"), "image/webp");
    await withSystem(db.db, async (s) => {
      await s.tx.insert(mediaAssets).values({ id: video, workspaceId: w.ws.id, kind: "video", source: "upload", storageKey: `k/${video}`, mime: "video/mp4", bytes: 900_000, width: 1080, height: 1920, durationMs: 12_400, status: "ready" });
      await s.tx.insert(mediaAssets).values({ id: cover, workspaceId: w.ws.id, kind: "image", source: "derived", parentId: video, purpose: "thumb", storageKey: `k/${cover}`, mime: "image/webp", bytes: 10, width: 270, height: 480, status: "ready" });
      await s.tx.insert(postMedia).values({ workspaceId: w.ws.id, postId: w.post.id, mediaId: video, position: 0 });
    });
    await startJob(ai, w.ref, "post.generate", { postId: w.post.id }, w.post.id);
    expect(await runQueued(ai, ai.memQueue.drain())).toEqual(["done"]);
    const req = ai.fake.calls.find((c) => c.task === "post.generate")!.req;
    const frames = req.input.filter((p) => "image" in p) as { image: { mime: string; data: Buffer } }[];
    expect(frames.map((f) => [f.image.mime, f.image.data.toString()])).toEqual([["image/webp", "webp-cover"]]);
    expect(textOf(req)).toContain("The video is 12 seconds long.");
    expect(((await w.read())!.versions[0].captions as Record<string, string>).en).toContain("Breezy Cotton Tunic");
  });

  it("words a person saved while the model was writing are kept; only empty captions are filled", async () => {
    const w = await world();
    await startJob(w.ai, w.ref, "post.generate", { postId: w.post.id }, w.post.id);
    w.ai.fake.delayMs = 300;
    const running = runQueued(w.ai, w.ai.memQueue.drain());
    await new Promise((r) => setTimeout(r, 100));
    // The person saves their own English caption on Facebook (and clears Instagram's) while the model writes.
    await withWorkspace(db.db, w.ws.id, async (s) => {
      await postsRepo.setVersions(s, w.post.id, [
        { platform: "facebook", captions: { en: "My own words." }, hashtags: [], ratio: "" },
        { platform: "instagram", captions: {}, hashtags: [], ratio: "" },
      ]);
      await postsRepo.update(s, w.post.id, { status: "draft" });
    });
    expect(await running).toEqual(["done"]);
    const r = (await w.read())!;
    const fb = r.versions.find((v) => v.platform === "facebook")!.captions as Record<string, string>;
    const ig = r.versions.find((v) => v.platform === "instagram")!.captions as Record<string, string>;
    expect(fb.en).toBe("My own words.");
    expect(fb.bn).toMatch(/\p{Script=Bengali}/u);
    expect(ig.en).toContain("Breezy Cotton Tunic");
  });

  it("the day's cap is saved as the day's (the editor then says it resets tomorrow)", async () => {
    const w = await world({ monthlyUsd: 15, dailyUsd: 0.000001, globalMonthlyUsd: 30 });
    await startJob(w.ai, w.ref, "post.generate", { postId: w.post.id }, w.post.id);
    expect(await runQueued(w.ai, w.ai.memQueue.drain())).toEqual(["done"]);
    expect(((await w.read())!.ai as PostAi)).toMatchObject({ fallback: "cap", capScope: "day" });
  });

  it("unknown stock (null) is written like any product; only an explicit 0 stops it", async () => {
    const w = await world();
    await withWorkspace(db.db, w.ws.id, (s) => productsRepo.update(s, w.post.productId!, { stock: null }));
    await startJob(w.ai, w.ref, "post.generate", { postId: w.post.id }, w.post.id);
    expect(await runQueued(w.ai, w.ai.memQueue.drain())).toEqual(["done"]);
    expect(((await w.read())!.ai as PostAi).fallback).toBeNull();
  });

  it("a reached cap leaves the simple version (job done, the reason saved, no model call)", async () => {
    const w = await world({ monthlyUsd: 0.000001, dailyUsd: 3, globalMonthlyUsd: 30 });
    await startJob(w.ai, w.ref, "post.generate", { postId: w.post.id }, w.post.id);
    expect(await runQueued(w.ai, w.ai.memQueue.drain())).toEqual(["done"]);
    const r = (await w.read())!;
    expect((r.ai as PostAi).fallback).toBe("cap");
    // Which budget ran out is saved, so the editor names it (here the month's, not today's).
    expect((r.ai as PostAi).capScope).toBe("month");
    const en = (r.versions[0].captions as Record<string, string>).en;
    expect(en).toMatch(/^Breezy Cotton Tunic ✨ Sizes S, M, L\./);
    expect(en).toMatch(/54/);
    expect(w.ai.fake.calls).toHaveLength(0);
  });

  it("an outage retries while tries are left, then the simple version on the last one", async () => {
    const w = await world();
    w.ai.fake.failNext("unavailable", "unavailable");
    await startJob(w.ai, w.ref, "post.generate", { postId: w.post.id }, w.post.id);
    const [ref] = w.ai.memQueue.drain();
    await expect(runJob(w.ai, ref, { final: false })).rejects.toMatchObject({ kind: "unavailable" });
    expect((await w.read())!.status).toBe("idea");
    expect(await runJob(w.ai, ref, { final: true })).toBe("done");
    expect(((await w.read())!.ai as PostAi).fallback).toBe("unavailable");
  });

  it("a member who can no longer edit stops the job before any call", async () => {
    const w = await world();
    const editor = await makeMember(db.db, w.ws.id, "editor");
    await startJob(w.ai, { workspaceId: w.ws.id, memberId: editor.id }, "post.generate", { postId: w.post.id }, w.post.id);
    await withSystem(db.db, (s) => s.tx.update(members).set({ role: "approver" }).where(eq(members.id, editor.id)));
    expect(await runQueued(w.ai, w.ai.memQueue.drain())).toEqual(["failed"]);
    expect(w.ai.fake.calls).toHaveLength(0);
    expect((await w.read())!.status).toBe("idea");
  });

  it("Autopilot's sweep writes idea posts due within 48 hours on Autopilot platforms only, as ContentBee", async () => {
    const w = await world();
    const later = await makePost(db.db, w.ws.id, "idea", { productId: w.product.id, platforms: ["facebook"], scheduledAt: new Date("2026-04-20T15:00:00Z") });
    const draft = await makePost(db.db, w.ws.id, "draft", { productId: w.product.id, platforms: ["facebook"], scheduledAt: new Date("2026-04-07T10:00:00Z") });
    await withSystem(db.db, (s) => s.tx.insert(workspacePlatformModes).values({ workspaceId: w.ws.id, platform: "instagram", mode: "autopilot" }));
    await prewriteSweep(w.ai, db.db);
    // (R0) every workspace's ideas are written now; this one's is the Autopilot hand-on
    const refs = w.ai.memQueue.drain().filter((r) => r.workspaceId === w.ws.id);
    expect(refs).toHaveLength(1);
    expect(await runQueued(w.ai, refs)).toEqual(["done"]);
    const r = (await w.read())!;
    // A3: the post is on Facebook too, which isn't on Autopilot, so it goes to a person (never auto-approved).
    expect(r.status).toBe("review");
    expect(((await w.read())!.ai as PostAi).fallback).toBeNull();
    const usage = await withWorkspace(db.db, w.ws.id, (s) => aiRepo.usageRows(s));
    expect(usage.every((u) => u.memberId === null)).toBe(true);
    const audit = await withWorkspace(db.db, w.ws.id, (s) => auditRepo.list(s));
    expect(audit.find((a) => a.action === "post.written")).toMatchObject({ via: "autopilot", actorMemberId: null });
    // Written once: the next sweep leaves it (and never touched the later idea or the draft).
    await prewriteSweep(w.ai, db.db);
    expect(w.ai.memQueue.drain().filter((r) => r.workspaceId === w.ws.id)).toHaveLength(0);
    const untouched = await withWorkspace(db.db, w.ws.id, async (s) => [await postsRepo.get(s, later.id), await postsRepo.get(s, draft.id)]);
    expect(untouched.map((p) => p!.ai)).toEqual([null, null]);
  });

  it("(R0) Approval mode: the sweep writes the idea 48 h ahead and sends it for approval as a finished post (app notice, Telegram notice, audit)", async () => {
    const w = await world();
    const notices: unknown[] = [];
    (w.ai as { notifier: unknown }).notifier = { notify: async (_ws: string, n: unknown) => void notices.push(n) };
    const later = await makePost(db.db, w.ws.id, "idea", { productId: w.product.id, platforms: ["facebook"], scheduledAt: new Date("2026-04-20T15:00:00Z") });
    // a person already saved this one in the editor (a draft): it is never written over
    const typed = await makePost(db.db, w.ws.id, "draft", { productId: w.product.id, platforms: ["facebook"], scheduledAt: new Date("2026-04-07T12:00:00Z") });
    await withWorkspace(db.db, w.ws.id, (s) => postsRepo.setVersions(s, typed.id, [{ platform: "facebook", captions: { en: "My own words" }, hashtags: [], ratio: "" }]));
    const sweep = await prewriteSweep(w.ai, db.db);
    expect(sweep.approval).toBeGreaterThanOrEqual(1);
    const refs = w.ai.memQueue.drain().filter((r) => r.workspaceId === w.ws.id);
    expect(refs).toHaveLength(1);
    expect(await runQueued(w.ai, refs)).toEqual(["done"]);
    const r = (await w.read())!;
    expect(r.status).toBe("review");
    expect((r.ai as PostAi).fallback).toBeNull();
    expect(notices).toContainEqual({ kind: "approval_waiting", postId: w.post.id });
    const audit = await withWorkspace(db.db, w.ws.id, (s) => auditRepo.list(s));
    expect(audit.find((a) => a.action === "post.written")).toMatchObject({ via: "ai", actorMemberId: null, actorLabel: "ContentBee" });
    expect((audit.find((a) => a.action === "post.written")!.detail as { what: string }).what).toMatch(/ahead of time/);
    expect((audit.find((a) => a.action === "post.submitted")!.detail as { what: string }).what).toMatch(/ContentBee wrote .* ahead of time and sent it for approval/);
    const inApp = await withSystem(db.db, (s) => s.tx.select().from(notifications).where(eq(notifications.workspaceId, w.ws.id)));
    expect(inApp.some((n) => n.kind === "approval_waiting" && n.memberId === w.owner.id && /waiting for your approval/.test(n.text))).toBe(true);
    // never twice: written once, the later idea and the typed one untouched
    await prewriteSweep(w.ai, db.db);
    expect(w.ai.memQueue.drain().filter((r) => r.workspaceId === w.ws.id)).toHaveLength(0);
    const others = await withWorkspace(db.db, w.ws.id, async (s) => [await postsRepo.get(s, later.id), await postsRepo.get(s, typed.id)]);
    expect(others.map((p) => p!.ai)).toEqual([null, null]);
    expect((others[1]!.versions[0].captions as Record<string, string>).en).toBe("My own words");
  });

  it("(R0) Approval mode respects a paused workspace and the caps: paused → nothing; a reached cap → the simple version, still sent for approval", async () => {
    const w = await world({ monthlyUsd: 0.000001, dailyUsd: 3, globalMonthlyUsd: 30 });
    await withSystem(db.db, (s) => s.tx.update(workspaces).set({ pausedUntil: new Date("2026-04-10T00:00:00Z") }).where(eq(workspaces.id, w.ws.id)));
    await prewriteSweep(w.ai, db.db);
    expect(w.ai.memQueue.drain().filter((r) => r.workspaceId === w.ws.id)).toHaveLength(0);
    await withSystem(db.db, (s) => s.tx.update(workspaces).set({ pausedUntil: null }).where(eq(workspaces.id, w.ws.id)));
    await prewriteSweep(w.ai, db.db);
    const refs = w.ai.memQueue.drain().filter((r) => r.workspaceId === w.ws.id);
    expect(refs).toHaveLength(1);
    expect(await runQueued(w.ai, refs)).toEqual(["done"]);
    const r = (await w.read())!;
    expect((r.ai as PostAi).fallback).toBe("cap");
    expect(r.status).toBe("review");
    expect(w.ai.fake.calls).toHaveLength(0);
  });
});
