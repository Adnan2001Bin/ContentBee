/* A5 planning through the API with the strategy agent (TEST_INFRA=1, FakeLlm): "Generate next week", a new campaign's
   proposal and "Fill empty slots" are AI jobs (202); the plans respect stock, the posting limits, the pause and the
   best times, and carry a "why"; code refuses an offer nobody set and keeps campaign steps on their dates. The rule
   planner takes over when the AI is capped or failing, and says so. The "new posts planned" notice goes in the app to
   members who keep it on. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runQueued } from "@contentbee/ai";
import { makeProduct } from "@contentbee/db/testing";
import { AiJobSchema, ContentItemSchema, NotificationSchema, ProposedPostSchema } from "@contentbee/shared/contract";
import { stepFitsDate } from "@contentbee/shared/rules/strategy";
import { Agent, makeHarness, signUp, teamWorkspace, type Harness, type Role } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";

describe.skipIf(!run)("planning with the strategy agent (A5)", () => {
  let h: Harness;
  let capped: Harness;
  let who: Record<Role, Awaited<ReturnType<typeof signUp>>>;
  let whoCapped: Record<Role, Awaited<ReturnType<typeof signUp>>>;
  beforeAll(async () => {
    h = await makeHarness({ ai: true });
    capped = await makeHarness({ ai: { caps: { monthlyUsd: 0.000001, dailyUsd: 3, globalMonthlyUsd: 30 } } });
    who = { owner: await signUp(h.app), editor: await signUp(h.app), approver: await signUp(h.app), viewer: await signUp(h.app) };
    whoCapped = { owner: await signUp(capped.app), editor: await signUp(capped.app), approver: await signUp(capped.app), viewer: await signUp(capped.app) };
  });
  afterAll(async () => {
    await h?.close();
    await capped?.close();
  });

  async function team(hh: Harness, people: typeof who) {
    const t = await teamWorkspace(hh.db.db, people, { planId: "growth", timezone: "UTC" });
    const as = (role: Role) => {
      const a = new Agent(hh.app);
      a.cookies = new Map(people[role].agent.cookies);
      a.workspace = t.ws.id;
      return a;
    };
    return { ...t, as };
  }
  const today = (hh: Harness) => new Date(hh.clock.now().getTime()).toISOString().slice(0, 10);
  const day = (hh: Harness, n: number) => new Date(Date.parse(`${today(hh)}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  /** Runs a started job to its end and gives its view. */
  async function finish(hh: Harness, a: Agent, res: { statusCode: number; json: () => unknown; body: string }) {
    expect(res.statusCode, res.body).toBe(202);
    const job = AiJobSchema.parse(res.json());
    if (job.status === "queued") await runQueued(hh.ai!, hh.ai!.memQueue.drain());
    return AiJobSchema.parse((await a.get(`/v1/ai/jobs/${job.id}`)).json());
  }

  it("Generate next week: the AI's plan, checked by code (stock, limits, best times, no offer nobody set), with a why; the team is told in the app", async () => {
    const t = await team(h, who);
    const a = t.as("editor");
    await makeProduct(h.db.db, t.ws.id, { name: "Wool Coat", stock: 4 });
    await makeProduct(h.db.db, t.ws.id, { name: "Sold Out Scarf", stock: 0 });
    await makeProduct(h.db.db, t.ws.id, { name: "Hidden Hat", promote: false });
    await t.as("owner").put("/v1/settings/notify", { key: "posts_planned", channel: "inapp", on: true });
    const date = day(h, 7);
    const job = await finish(h, a, await a.post("/v1/posts/generate-week", { date }));
    expect(job).toMatchObject({ task: "plan.week", status: "done", result: { by: "ai", fallback: null } });
    const ids = (job.result as { postIds: string[] }).postIds;
    expect(ids.length).toBeGreaterThan(0);
    const posts = await Promise.all(ids.map(async (id) => ContentItemSchema.parse((await a.get(`/v1/posts/${id}`)).json())));
    const products = (await a.get("/v1/products")).json() as { id: string; name: string }[];
    const allowed = products.filter((p) => p.name === "Wool Coat").map((p) => p.id);
    const perDay = new Map<string, number>();
    for (const p of posts) {
      expect(p.status).toBe("idea");
      expect(p.plan).toMatchObject({ by: "ai", why: expect.any(String) });
      if (p.productId) expect(allowed).toContain(p.productId);
      expect(p.title).not.toMatch(/30% off|Summer/);
      perDay.set(p.scheduledAt.slice(0, 10), (perDay.get(p.scheduledAt.slice(0, 10)) ?? 0) + 1);
      expect(Number(p.scheduledAt.slice(11, 13))).toBeGreaterThanOrEqual(8);
    }
    expect(Math.max(...perDay.values())).toBeLessThanOrEqual(2);
    // The model's call is metered.
    expect(h.ai!.fake.calls.some((c) => c.task === "plan.week")).toBe(true);
    // In the app: the owner kept it on; who pressed the button is not told.
    const owner = NotificationSchema.array().parse((await t.as("owner").get("/v1/notifications")).json());
    expect(owner.find((n) => n.kind === "posts_planned")?.text).toMatch(new RegExp(`planned ${ids.length === 1 ? "a new post" : `${ids.length} new posts`}`));
    expect(NotificationSchema.array().parse((await a.get("/v1/notifications")).json()).some((n) => n.kind === "posts_planned")).toBe(false);
    expect(NotificationSchema.array().parse((await t.as("approver").get("/v1/notifications")).json()).some((n) => n.kind === "posts_planned")).toBe(false);
    // A viewer can't plan.
    expect((await t.as("viewer").post("/v1/posts/generate-week", { date })).statusCode).toBe(403);
  });

  it("a paused workspace gets no posts, and the result says so", async () => {
    const t = await team(h, who);
    await t.as("owner").post("/v1/workspace/pause", { until: "forever" });
    const job = await finish(h, t.as("owner"), await t.as("owner").post("/v1/posts/generate-week", { date: day(h, 7) }));
    expect(job.result).toMatchObject({ count: 0, paused: true });
  });

  it("a failing AI: the rule planner takes over and the posts say why", async () => {
    const t = await team(h, who);
    const a = t.as("editor");
    h.ai!.fake.failNext("unavailable");
    const job = await finish(h, a, await a.post("/v1/posts/generate-week", { date: day(h, 14) }));
    expect(job.result).toMatchObject({ by: "rules", fallback: "failed" });
    const [id] = (job.result as { postIds: string[] }).postIds;
    expect(ContentItemSchema.parse((await a.get(`/v1/posts/${id}`)).json()).plan).toMatchObject({ by: "rules", fallback: "failed" });
  });

  it("a reached AI budget: the rule planner takes over (cap)", async () => {
    const t = await team(capped, whoCapped);
    const a = t.as("editor");
    const job = await finish(capped, a, await a.post("/v1/posts/generate-week", { date: day(capped, 7) }));
    expect(job.result).toMatchObject({ by: "rules", fallback: "cap" });
  });

  it("a new campaign: the AI fills the slots; steps stay on the campaign's dates; an offer the campaign doesn't set is refused; Fill empty slots too", async () => {
    const t = await team(h, who);
    const a = t.as("editor");
    const coat = await makeProduct(h.db.db, t.ws.id, { name: "Wool Coat", stock: 5 });
    const gone = await makeProduct(h.db.db, t.ws.id, { name: "Sold Out Boots", stock: 0 });
    const start = day(h, 3);
    const end = day(h, 9);
    const input = { type: "Sale", name: "Winter sale", goal: "Sell more coats", start, end, productIds: [coat.id, gone.id], platforms: ["instagram"] };
    const job = await finish(h, a, await a.post("/v1/campaigns/propose", input));
    expect(job, JSON.stringify(job.result)).toMatchObject({ task: "plan.campaign", status: "done", result: { by: "ai" } });
    const plan = ProposedPostSchema.array().parse((job.result as { proposals: unknown }).proposals);
    expect(plan.find((p) => p.step === "Launch")?.date).toBe(start);
    expect(plan.find((p) => p.step === "Last chance")?.date).toBe(end);
    for (const p of plan) {
      expect(stepFitsDate(p.step, p.date, start, end)).toBe(true);
      expect(p.productId === null || p.productId === coat.id).toBe(true);
      expect(p.title).not.toMatch(/Free gift/);
      expect(p.why).toBeTruthy();
    }
    expect((await a.get("/v1/campaigns")).json()).toEqual([]);
    const c = (await a.post("/v1/campaigns", { ...input, proposals: plan })).json() as { id: string };
    const posts = (await a.get(`/v1/posts?campaignId=${c.id}`)).json() as { id: string; plan?: { by: string } }[];
    expect(posts.length).toBe(plan.length);
    expect(posts.some((p) => p.plan?.by === "ai")).toBe(true);
    // A plan sent back with an offer the campaign doesn't set is refused.
    const offer = plan.map((p, i) => (i === 0 ? { ...p, title: "50% off everything today" } : p));
    expect((await a.post("/v1/campaigns", { ...input, name: "Again", proposals: offer })).statusCode).toBe(422);
    // Fill empty slots: an AI job that adds the missing post.
    await a.del(`/v1/posts/${posts[posts.length - 1].id}`);
    const fill = await finish(h, a, await a.post(`/v1/campaigns/${c.id}/fill-slots`));
    expect(fill.result).toMatchObject({ count: 1 });
  });
});
