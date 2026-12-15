/* A1 through the API (specs/ai/testing.md §4, TEST_INFRA=1), with FakeLlm and an in-memory `ai` queue:
   products.analysePhoto reads the real photo (metered in ai_usage, cached, never a price, stock, sizes or SKU), a
   reached cap answers 402 plan_limit with the person's message and one notice, onboarding reads uploaded photo groups,
   website reading is a 202 job (idempotent, live events, result through ai.job), ai.usage is for managers only, and
   nothing crosses workspaces. Without AI every route keeps its stand-in. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { uuidv7 } from "@contentbee/config";
import { aiRepo, mediaRepo, notificationsRepo, withWorkspace } from "@contentbee/db";
import { runQueued } from "@contentbee/ai";
import { AiJobSchema, AiUsageSchema, PhotoSuggestionSchema, type LiveEvent } from "@contentbee/shared/contract";
import * as F from "@contentbee/shared/fixtures";
import { makeHarness, onboardingDraft, signUp, teamWorkspace, uniqueEmail, type Harness } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";

describe.skipIf(!run)("A1: AI through the API", () => {
  let h: Harness;
  let off: Harness;
  beforeAll(async () => {
    h = await makeHarness({ ai: { fetchPage: async (url) => ({ url, title: "Willow & Thread", description: "", text: "Handmade linen clothes.\nFree local delivery\nGift wrapping" }) } });
    off = await makeHarness();
  });
  afterAll(async () => {
    await h?.close();
    await off?.close();
  });

  /** A ready photo of the workspace, stored in the harness's memory store. */
  async function photo(hh: Harness, workspaceId: string, bytes = Buffer.from(`photo-${uuidv7()}`)) {
    const id = uuidv7();
    const key = `ws/${workspaceId}/media/${id}.jpg`;
    await hh.store.put(key, bytes, "image/jpeg");
    await withWorkspace(hh.db.db, workspaceId, (s) => mediaRepo.create(s, { id, kind: "image", source: "upload", storageKey: key, name: "p.jpg", mime: "image/jpeg", bytes: bytes.length, status: "ready", sha256: null }));
    return id;
  }
  const usage = (hh: Harness, ws: string) => withWorkspace(hh.db.db, ws, (s) => aiRepo.usageRows(s));

  it("products.analysePhoto reads the photo with the AI, writes ai_usage, and caches the reading", async () => {
    const me = await signUp(h.app);
    const id = await photo(h, me.ownWorkspace);
    const res = await me.agent.post("/v1/products/analyse-photo", { n: 0, mediaId: id });
    expect(res.statusCode, res.body).toBe(200);
    const s = PhotoSuggestionSchema.parse(res.json());
    expect(s).toMatchObject({ source: "ai", sizes: "" });
    expect(s.color).toMatch(/^#[0-9A-F]{6}$/);
    for (const k of ["price", "stock", "sku"]) expect(s).not.toHaveProperty(k);
    const rows = await usage(h, me.ownWorkspace);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ task: "photo.read", status: "recorded", memberId: me.memberId });
    // Same photo again: from the cache, no second call.
    expect((await me.agent.post("/v1/products/analyse-photo", { n: 0, mediaId: id })).json()).toEqual(res.json());
    expect(await usage(h, me.ownWorkspace)).toHaveLength(1);
    // Without a media id the stand-in answers (unchanged).
    expect((await me.agent.post("/v1/products/analyse-photo", { n: 1 })).json().name).toBe(F.photoSuggestions[1].name);
  });

  it("another workspace's photo can't be read", async () => {
    const a = await signUp(h.app);
    const b = await signUp(h.app);
    const id = await photo(h, a.ownWorkspace);
    expect((await b.agent.post("/v1/products/analyse-photo", { n: 0, mediaId: id })).statusCode).toBe(422);
    expect(await usage(h, b.ownWorkspace)).toHaveLength(0);
  });

  it("a reached cap answers 402 plan_limit in plain words, notifies the owner once, and the model is not called", async () => {
    const capped = await makeHarness({ ai: { caps: { monthlyUsd: 0.000001, dailyUsd: 3, globalMonthlyUsd: 30 } } });
    try {
      const me = await signUp(capped.app);
      const id = await photo(capped, me.ownWorkspace);
      for (let i = 0; i < 2; i++) {
        const res = await me.agent.post("/v1/products/analyse-photo", { n: 0, mediaId: id });
        expect(res.statusCode).toBe(402);
        expect(res.json().error).toMatchObject({ code: "plan_limit", message: expect.stringMatching(/This month's AI budget for this workspace is used up/) });
      }
      expect(capped.ai!.fake.calls).toHaveLength(0);
      const notes = await withWorkspace(capped.db.db, me.ownWorkspace, (s) => notificationsRepo.list(s, 50, me.memberId));
      expect(notes.filter((n) => n.kind === "ai_budget")).toHaveLength(1);
      // Everything else keeps working: the stand-in still answers without a photo.
      expect((await me.agent.post("/v1/products/analyse-photo", { n: 0 })).statusCode).toBe(200);
    } finally {
      await capped.close();
    }
  });

  it("an AI outage on a photo is 503 network with a plain message", async () => {
    const me = await signUp(h.app);
    const id = await photo(h, me.ownWorkspace);
    h.ai!.fake.failNext("unavailable");
    const res = await me.agent.post("/v1/products/analyse-photo", { n: 0, mediaId: id });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe("network");
  });

  it("onboarding reads uploaded photo groups with the AI; groups without photos keep the stand-in", async () => {
    const me = await signUp(h.app);
    const a = await photo(h, me.ownWorkspace);
    const b = await photo(h, me.ownWorkspace);
    const res = await me.agent.post("/v1/onboarding/analyse-photos", { starterId: "fashion", groups: [{ key: "g1", color: "#123456", mediaIds: [a, b] }, { key: "g2", color: null }], offset: 0 });
    expect(res.statusCode, res.body).toBe(200);
    const [g1, g2] = res.json();
    expect(g1.key).toBe("g1");
    expect(g1.ai.fields).toEqual(["name", "category", "description", "tags"]);
    expect(g1).not.toHaveProperty("price");
    expect(g2.key).toBe("g2");
    const rows = await usage(h, me.ownWorkspace);
    expect(rows).toHaveLength(1);
    // A group the AI can't read comes back empty for the owner (never a made-up product).
    h.ai!.fake.failNext("refused");
    const c = await photo(h, me.ownWorkspace);
    const [g3] = (await me.agent.post("/v1/onboarding/analyse-photos", { starterId: "fashion", groups: [{ key: "g3", color: "#abcdef", mediaIds: [c] }], offset: 0 })).json();
    expect(g3).toMatchObject({ key: "g3", name: "", color: "#abcdef" });
    expect(g3.ai.fields).toEqual([]);
  });

  it("website reading: 202 with a job, a repeat joins it, the worker emits events, the result comes from ai.job", async () => {
    const me = await signUp(h.app);
    const events: LiveEvent[] = [];
    const stop = await h.engine.events.subscribe(me.ownWorkspace, (e) => void events.push(e));
    const first = await me.agent.post("/v1/onboarding/read-website", { url: "willow.example" });
    expect(first.statusCode, first.body).toBe(202);
    const job = AiJobSchema.parse(first.json());
    expect(job.status).toBe("queued");
    const again = await me.agent.post("/v1/onboarding/read-website", { url: "willow.example" });
    expect(again.json().id).toBe(job.id);
    await runQueued(h.ai!, h.ai!.memQueue.drain());
    const done = AiJobSchema.parse((await me.agent.get(`/v1/ai/jobs/${job.id}`)).json());
    expect(done.status).toBe("done");
    expect(done.result).toMatchObject({ url: "https://willow.example/", about: expect.stringContaining("Willow & Thread") });
    expect((done.result as { who: string | null }).who === null || F.onboarding.who.includes((done.result as { who: string }).who)).toBe(true);
    expect(events.map((e) => e.type)).toEqual(expect.arrayContaining(["ai.progress", "ai.done"]));
    await stop();
    // Another workspace can't see the job.
    const other = await signUp(h.app);
    expect((await other.agent.get(`/v1/ai/jobs/${job.id}`)).statusCode).toBe(404);
  });

  it("finishing onboarding keeps the website and the about text the owner accepted", async () => {
    const me = await signUp(h.app);
    const res = await me.agent.post("/v1/onboarding/finish", onboardingDraft({ website: "https://willow.example/", about: "Handmade linen clothes." }));
    expect(res.statusCode, res.body).toBe(200);
    const ws = (await me.agent.get("/v1/workspace")).json();
    expect(ws.about ?? "").toContain("Handmade linen");
  });

  it("ai.usage: the month and day spend against the caps, by task; managers only", async () => {
    const users = { owner: await signUp(h.app), editor: await signUp(h.app), approver: await signUp(h.app), viewer: await signUp(h.app) };
    const t = await teamWorkspace(h.db.db, { owner: { userId: users.owner.userId, email: users.owner.email }, editor: { userId: users.editor.userId, email: users.editor.email }, approver: { userId: users.approver.userId, email: users.approver.email }, viewer: { userId: users.viewer.userId, email: users.viewer.email } });
    for (const u of Object.values(users)) u.agent.workspace = t.ws.id;
    const id = await photo(h, t.ws.id);
    await users.editor.agent.post("/v1/products/analyse-photo", { n: 0, mediaId: id });
    const u = AiUsageSchema.parse((await users.owner.agent.get("/v1/ai/usage")).json());
    expect(u.on).toBe(true);
    expect(u.month.capMicros).toBe(15_000_000);
    expect(u.day.capMicros).toBe(3_000_000);
    expect(u.month.spentMicros).toBeGreaterThan(0);
    expect(u.tasks).toEqual([expect.objectContaining({ task: "photo.read", calls: 1 })]);
    for (const r of ["editor", "approver", "viewer"] as const) expect((await users[r].agent.get("/v1/ai/usage")).statusCode).toBe(403);
    expect(uniqueEmail()).toBeTruthy();
  });

  it("with AI off: photos get the stand-in, website reading is a finished job with empty suggestions, usage shows zero", async () => {
    const me = await signUp(off.app);
    const id = await photo(off, me.ownWorkspace);
    expect((await me.agent.post("/v1/products/analyse-photo", { n: 2, mediaId: id })).json().name).toBe(F.photoSuggestions[2].name);
    const j = await me.agent.post("/v1/onboarding/read-website", { url: "willow.example" });
    expect(j.statusCode).toBe(202);
    expect(j.json()).toMatchObject({ status: "done", result: { about: "", special: [] } });
    const u = (await me.agent.get("/v1/ai/usage")).json();
    expect(u).toMatchObject({ on: false, month: { spentMicros: 0 } });
    expect(await usage(off, me.ownWorkspace)).toHaveLength(0);
  });
});
