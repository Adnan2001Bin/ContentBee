/* B6 on the real API: the post state machine (every route that moves a post), the shared quality gate on submit,
   approve / bulk / undo / reject, calendar moves, If-Match and Idempotency-Key, Autopilot with the shared decision,
   campaigns (propose, create, pause, duplicate, fill slots), research plan items, the week planner, video, the clock,
   onboarding's first week, and workspace isolation. The demo is compared with the mock's fixtures. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditRepo, postsRepo, runSeed, schema, DEMO, SEED_SIGN_IN, withWorkspace } from "@contentbee/db";
import { makeProduct } from "@contentbee/db/testing";
import {
  AiJobSchema, AutomationRulesSchema, WorkspaceSchema, CampaignSchema, ClockSchema, ContentItemSchema, PostCountsSchema, ProposedPostSchema, QualityCheckSchema, ResearchReportSchema, VideoProjectSchema,
} from "@contentbee/shared/contract";
import * as F from "@contentbee/shared/fixtures";
import { registry } from "@contentbee/shared/platforms/registry";
import { versionFor } from "@contentbee/shared/rules/studio";
import { Agent, makeHarness, onboardingDraft, signUp, teamWorkspace, type Harness, type Role } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";
const TOMORROW = "2026-04-07T18:00";
const draft = (over: Record<string, unknown> = {}) => ({ title: "Spring hello", platforms: ["facebook", "instagram"], versions: {}, scheduledAt: TOMORROW, ...over });

describe.skipIf(!run)("posts, planning, approvals, automation", () => {
  let h: Harness;
  let people: Record<Role, Awaited<ReturnType<typeof signUp>>>;
  beforeAll(async () => {
    h = await makeHarness({ videoMaker: true }); // (V1) the "video" tests below need the video maker on (off by default)
    people = { owner: await signUp(h.app, { name: "Olive Owner" }), editor: await signUp(h.app, { name: "Ed Editor" }), approver: await signUp(h.app, { name: "Ann Approver" }), viewer: await signUp(h.app) };
  });
  afterAll(async () => h?.close());

  const team = async () => {
    const t = await teamWorkspace(h.db.db, people, { planId: "growth" });
    const as = (role: Role) => {
      const a = new Agent(h.app);
      a.cookies = new Map(people[role].agent.cookies);
      a.workspace = t.ws.id;
      return a;
    };
    return { ...t, as };
  };
  const audits = async (ws: string) => (await withWorkspace(h.db.db, ws, (s) => auditRepo.list(s))).map((e) => (e.detail as { what: string }).what);

  /** A blank post with a caption, as the studio makes and saves it. */
  async function newPost(a: Agent, caption = "Fresh linen for warm days.") {
    const made = ContentItemSchema.parse((await a.post("/v1/posts", { start: "blank" })).json());
    const saved = await a.put(`/v1/posts/${made.id}`, draft({ versions: { facebook: { captions: { en: caption }, hashtags: [], ratio: "4:5" }, instagram: { captions: { en: caption }, hashtags: [], ratio: "4:5" } } }));
    expect(saved.statusCode, saved.body).toBe(200);
    return ContentItemSchema.parse(saved.json());
  }

  describe("the demo (parity with the mock's fixtures)", () => {
    let demo: Agent;
    beforeAll(async () => {
      await runSeed(h.db.db, "demo", "test");
      demo = new Agent(h.app);
      expect((await demo.post("/v1/auth/sign-in/email", { email: F.members[0].email, password: SEED_SIGN_IN })).statusCode).toBe(200);
      demo.workspace = DEMO.workspaceId;
    });

    it("the clock is the demo's now in the workspace's zone", async () => {
      expect(ClockSchema.parse((await demo.get("/v1/clock")).json()).wall).toBe(F.DEMO_NOW);
    });

    it("posts: every fixture post with its status, wall time, platforms and captions", async () => {
      const list = (await demo.get("/v1/posts")).json().map((p: unknown) => ContentItemSchema.parse(p));
      expect(list).toHaveLength(F.posts.length);
      for (const f of F.posts) {
        const p = list.find((x: { id: string }) => x.id === DEMO.postId(f.id));
        expect(p, f.id).toMatchObject({ title: f.title, status: f.status, scheduledAt: f.scheduledAt, platforms: f.platforms, captions: f.captions, changesRequested: f.changesRequested });
        if (f.issues?.length) expect(p.issues).toEqual(f.issues);
        if (f.metrics) expect(p.metrics).toEqual(f.metrics);
      }
      const review = (await demo.get("/v1/posts?status=review")).json();
      expect(review.map((p: { id: string }) => p.id).sort()).toEqual(F.posts.filter((p) => p.status === "review").map((p) => DEMO.postId(p.id)).sort());
      expect((await demo.get("/v1/posts?status=nope")).statusCode).toBe(422);
      // a day or a wall time, like the mock (the automation page asks for the next 7 days by date)
      const week = (await demo.get(`/v1/posts?from=${F.DEMO_NOW}&to=2026-04-13`)).json();
      expect(week.length).toBe(F.posts.filter((p) => p.scheduledAt >= F.DEMO_NOW && p.scheduledAt < "2026-04-13").length);
    });

    it("counts, quality checks, campaigns, research and rules read like the mock", async () => {
      expect(PostCountsSchema.parse((await demo.get("/v1/posts/counts")).json())).toEqual({
        waiting: F.posts.filter((p) => p.status === "review" && !p.changesRequested).length,
        failed: F.posts.filter((p) => p.status === "failed" || p.status === "reconnect").length,
        publishing: F.posts.filter((p) => p.status === "publishing").length,
      });
      const [withChecks] = Object.keys(F.qualityChecks);
      expect(QualityCheckSchema.array().parse((await demo.get(`/v1/posts/${DEMO.postId(withChecks)}/quality`)).json())).toEqual(F.qualityChecks[withChecks]);
      const camps = (await demo.get("/v1/campaigns")).json().map((c: unknown) => CampaignSchema.parse(c));
      expect(camps.map((c: { name: string }) => c.name).sort()).toEqual(F.campaigns.map((c) => c.name).sort());
      const summer = camps.find((c: { id: string }) => c.id === DEMO.campaignId("summer"));
      expect(summer).toMatchObject({ sequence: F.campaigns[0].sequence, slots: F.campaigns[0].sequence.length, productIds: F.campaigns[0].productIds.map(DEMO.productId) });
      const r = ResearchReportSchema.parse((await demo.get("/v1/research")).json());
      expect(r.findings.map((f) => f.title)).toEqual(F.research.findings.map((f) => f.title));
      expect(r.events.length).toBeGreaterThan(0);
      const rules = AutomationRulesSchema.parse((await demo.get("/v1/automation")).json());
      expect(rules).toMatchObject({ minScore: F.automation.minScore, alwaysAsk: F.automation.alwaysAsk, maxPerDay: F.automation.maxPerDay, quietHours: F.automation.quietHours });
      expect(rules.projected.total).toBe(rules.projected.auto + rules.projected.ask);
    });

    it("research: Use in plan adds an idea post and takes it back; unknown ideas are not_found", async () => {
      const r = ResearchReportSchema.parse((await demo.get("/v1/research")).json());
      const f = r.findings.find((x) => !r.inPlan?.[x.id])!;
      expect((await demo.post(`/v1/research/findings/${f.id}/plan`)).json()).toBe(true);
      const after = ResearchReportSchema.parse((await demo.get("/v1/research")).json());
      const postId = after.inPlan![f.id];
      expect(ContentItemSchema.parse((await demo.get(`/v1/posts/${postId}`)).json())).toMatchObject({ status: "idea", title: f.title, pillar: "Research" });
      expect((await demo.post(`/v1/research/findings/${f.id}/plan`)).json()).toBe(false);
      expect((await demo.get(`/v1/posts/${postId}`)).statusCode).toBe(404);
      expect((await demo.post("/v1/research/ideas/plan", { idea: "not an idea" })).statusCode).toBe(404);
      const added = (await demo.post("/v1/research/top-ideas")).json();
      expect(added).toBe(F.research.top.ideas.filter((i) => !F.research.inPlan?.[`idea:${i}`]).length);
      expect((await demo.post("/v1/research/top-ideas")).json()).toBe(0);
    });

    it("(V1 fix round 2) the editor's own payload with only the time or the name changed keeps Approved and Scheduled", async () => {
      const ws = WorkspaceSchema.parse((await demo.get("/v1/workspace")).json());
      for (const [key, status] of [["c19", "approved"], ["c18", "scheduled"]] as const) {
        const p = ContentItemSchema.parse((await demo.get(`/v1/posts/${DEMO.postId(key)}`)).json());
        expect(p.status, key).toBe(status);
        // exactly what the editor sends: every platform's version as it shows it (versionFor), the media, the format
        const editor = (over: Record<string, unknown>) => ({
          title: p.title, platforms: p.platforms, scheduledAt: p.scheduledAt,
          versions: Object.fromEntries(p.platforms.map((id) => [id, versionFor(p, registry.manifest(id), ws.brand.hashtags)])),
          media: (p.media ?? []).map((m) => m.id), ...(p.format === "reel" || p.format === "video" ? { format: p.format } : {}), ...over,
        });
        const moved = await demo.put(`/v1/posts/${p.id}`, editor({ scheduledAt: `${p.scheduledAt.slice(0, 10)}T11:00` }));
        expect(moved.statusCode, moved.body).toBe(200);
        expect(moved.json(), key).toMatchObject({ status, scheduledAt: `${p.scheduledAt.slice(0, 10)}T11:00` });
        const renamed = await demo.put(`/v1/posts/${p.id}`, { ...editor({ title: `${p.title} (renamed)`, scheduledAt: `${p.scheduledAt.slice(0, 10)}T11:00` }) });
        expect(renamed.json().status, key).toBe(status);
        // saved again with the same payload (its versions now stored as edited): still unchanged
        const again = ContentItemSchema.parse((await demo.get(`/v1/posts/${p.id}`)).json());
        const same = await demo.put(`/v1/posts/${p.id}`, { title: again.title, platforms: again.platforms, scheduledAt: `${p.scheduledAt.slice(0, 10)}T12:00`, versions: Object.fromEntries(again.platforms.map((id) => [id, versionFor(again, registry.manifest(id), ws.brand.hashtags)])), media: (again.media ?? []).map((m) => m.id) });
        expect(same.json().status, key).toBe(status);
      }
    });

    it("the week planner fills the week with ideas at free hours, never in the past", async () => {
      // (A5) A job; with the AI off it is already done with the rule planner's posts, and says so.
      const res = await demo.post("/v1/posts/generate-week", { date: "2026-04-13" });
      expect(res.statusCode, res.body).toBe(202);
      const job = AiJobSchema.parse(res.json());
      expect(job).toMatchObject({ task: "plan.week", status: "done", result: { by: "rules", fallback: "off" } });
      const ids = (job.result as { postIds: string[] }).postIds;
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids) {
        const p = ContentItemSchema.parse((await demo.get(`/v1/posts/${id}`)).json());
        expect(p.status).toBe("idea");
        expect(p.scheduledAt > F.DEMO_NOW).toBe(true);
        expect(p.plan).toMatchObject({ by: "rules", fallback: "off", why: expect.any(String) });
      }
      expect((await audits(DEMO.workspaceId))[0]).toMatch(/^Planned \d+ posts for the week of/);
    });
  });

  describe("the state machine through the API", () => {
    it("create → save (draft) → submit (review) → approve (scheduled) → undo (review) → reject (draft)", async () => {
      const t = await team();
      const p = await newPost(t.as("editor"));
      expect(p).toMatchObject({ status: "draft", scheduledAt: TOMORROW, platforms: ["facebook", "instagram"] });

      const sent = await t.as("editor").post(`/v1/posts/${p.id}/submit`, draft({ versions: p.versions }));
      expect(sent.statusCode, sent.body).toBe(200);
      expect(sent.json()).toMatchObject({ status: "review", changesRequested: false });
      expect(sent.json().score).toBeGreaterThan(0);
      expect(QualityCheckSchema.array().parse((await t.as("viewer").get(`/v1/posts/${p.id}/quality`)).json()).length).toBeGreaterThan(0);

      // an editor can't approve; an approver can
      expect((await t.as("editor").post(`/v1/posts/${p.id}/approve`, {})).statusCode).toBe(403);
      const ok = await t.as("approver").post(`/v1/posts/${p.id}/approve`, {});
      expect(ok.json().status).toBe("scheduled");
      expect((await t.as("approver").post(`/v1/posts/${p.id}/approve`, {})).statusCode).toBe(409); // not waiting any more

      expect((await t.as("approver").post(`/v1/posts/${p.id}/unapprove`)).json().status).toBe("review");
      const back = await t.as("approver").post(`/v1/posts/${p.id}/reject`, { reason: "Tone" });
      expect(back.json()).toMatchObject({ status: "draft", changesRequested: true, note: "Tone" });
      expect((await t.as("approver").post(`/v1/posts/${p.id}/reject`, { reason: "again" })).statusCode).toBe(409);

      const actions = await withWorkspace(h.db.db, t.ws.id, (s) => s.tx.select().from(schema.approvals));
      expect(actions.map((a) => a.action).sort()).toEqual(["approve", "reject", "unapprove"]);
      expect(await audits(t.ws.id)).toEqual(expect.arrayContaining([`Sent back “Spring hello”: Tone`, `Approved “Spring hello”`, `Sent “Spring hello” for approval`]));
    });

    it("the quality gate refuses a failing post on submit but keeps the save", async () => {
      const t = await team();
      const a = t.as("editor");
      const p = await newPost(a);
      const long = "x".repeat(4000);
      const res = await a.post(`/v1/posts/${p.id}/submit`, draft({ title: "Too long", versions: { facebook: { captions: { en: long }, hashtags: [], ratio: "4:5" }, instagram: { captions: { en: long }, hashtags: [], ratio: "4:5" } } }));
      expect(res.statusCode).toBe(422);
      expect(res.json().error).toMatchObject({ code: "invalid" });
      expect(res.json().error.message).toMatch(/^Fix \d+ problems? first: Instagram/);
      const now = ContentItemSchema.parse((await a.get(`/v1/posts/${p.id}`)).json());
      expect(now).toMatchObject({ status: "draft", title: "Too long" });
      expect(Number(res.json().error.fields.version)).toBe(now.version); // the tab keeps editing without a conflict
      // and an empty caption is refused too
      const empty = await a.post(`/v1/posts/${p.id}/submit`, draft({ versions: { facebook: { captions: { en: " " }, hashtags: [], ratio: "4:5" }, instagram: { captions: { en: " " }, hashtags: [], ratio: "4:5" } } }));
      expect(empty.statusCode).toBe(422);
      expect(empty.json().error.message).toBe("Fix 2 problems first: Facebook: Caption has words; Instagram: Caption has words.");
      // (live 2026-12-22) words on Facebook but only hashtags on Instagram: refused, naming Instagram
      const tagsOnly = await a.post(`/v1/posts/${p.id}/submit`, draft({ versions: { facebook: { captions: { en: "Linen season is here." }, hashtags: [], ratio: "4:5" }, instagram: { captions: { en: "#FashionStore #SummerCollection #LinenSeason #OOTD" }, hashtags: [], ratio: "4:5" } } }));
      expect(tagsOnly.statusCode).toBe(422);
      expect(tagsOnly.json().error.message).toBe("Fix 1 problem first: Instagram: Caption has words.");
    });

    it("If-Match: a stale version is a conflict; Idempotency-Key returns the first post", async () => {
      const t = await team();
      const a = t.as("editor");
      const p = await newPost(a);
      const ok = await a.put(`/v1/posts/${p.id}`, draft({ title: "Tab one" }), { headers: { "if-match": String(p.version) } });
      expect(ok.statusCode, ok.body).toBe(200);
      const stale = await a.put(`/v1/posts/${p.id}`, draft({ title: "Tab two" }), { headers: { "if-match": String(p.version) } });
      expect(stale.statusCode).toBe(409);
      expect(stale.json().error.code).toBe("conflict");
      expect((await a.get(`/v1/posts/${p.id}`)).json().title).toBe("Tab one");

      const key = { "idempotency-key": "studio-create-123" };
      const first = (await a.post("/v1/posts", { start: "ai", brief: "a rainy day sale" }, { headers: key })).json();
      const again = (await a.post("/v1/posts", { start: "ai", brief: "a rainy day sale" }, { headers: key })).json();
      expect(again.id).toBe(first.id);
      expect((await a.post("/v1/posts", { start: "ai", brief: " " })).statusCode).toBe(422);
    });

    it("calendar moves: not into the past, not once out; delete and Undo", async () => {
      const t = await team();
      const a = t.as("editor");
      const p = await newPost(a);
      expect((await a.post(`/v1/posts/${p.id}/reschedule`, { at: "2026-04-01T10:00" })).statusCode).toBe(422);
      expect((await a.post(`/v1/posts/${p.id}/reschedule`, { at: "2026-04-09T12:00" })).json().scheduledAt).toBe("2026-04-09T12:00");
      await withWorkspace(h.db.db, t.ws.id, (s) => postsRepo.update(s, p.id, { status: "published" }));
      const moved = await a.post(`/v1/posts/${p.id}/reschedule`, { at: "2026-04-10T12:00" });
      expect(moved.statusCode).toBe(409);
      expect(moved.json().error.message).toBe("This post has already gone out, so it can't move.");
      expect((await a.del(`/v1/posts/${p.id}`)).statusCode).toBe(409);
      expect((await a.put(`/v1/posts/${p.id}`, draft())).statusCode).toBe(409);

      const q = await newPost(a);
      const gone = (await a.del(`/v1/posts/${q.id}`)).json();
      expect(gone.post.id).toBe(q.id);
      expect((await a.get(`/v1/posts/${q.id}`)).statusCode).toBe(404);
      expect((await a.post(`/v1/posts/${q.id}/restore`)).json().id).toBe(q.id);
      expect((await a.post(`/v1/posts/${q.id}/restore`)).statusCode).toBe(200); // a second Undo click is harmless
    });

    it("bulk approve approves what it can and names the rest", async () => {
      const t = await team();
      const a = t.as("editor");
      const good = await newPost(a);
      await a.post(`/v1/posts/${good.id}/submit`, draft({ versions: good.versions }));
      const asked = await newPost(a);
      await a.post(`/v1/posts/${asked.id}/submit`, draft({ title: "Asked", versions: asked.versions }));
      await t.as("approver").post(`/v1/posts/${asked.id}/reject`, { reason: "Image" });
      await withWorkspace(h.db.db, t.ws.id, (s) => postsRepo.update(s, asked.id, { status: "review" })); // back in review, changes still asked
      const idea = await newPost(a);
      const res = await t.as("approver").post("/v1/posts/approve-many", { ids: [good.id, asked.id, idea.id] });
      expect(res.json()).toEqual({ approved: 1, skipped: ["Asked", "Spring hello"] });
    });

    it("Autopilot: a post on Autopilot platforms that passes the rules goes straight to the schedule (within the daily cap)", async () => {
      const t = await team();
      const owner = t.as("owner");
      for (const pl of ["facebook", "instagram"]) await owner.put(`/v1/workspace/modes/${pl}`, { mode: "autopilot" });
      await owner.patch("/v1/automation", { minScore: 0, alwaysAsk: [], maxPerDay: 1 });
      const a = t.as("editor");
      const p = await newPost(a, "Fresh linen for warm days.");
      const sent = (await a.post(`/v1/posts/${p.id}/submit`, draft({ versions: p.versions }))).json();
      expect(sent.status).toBe("scheduled");
      expect(await audits(t.ws.id)).toContain(`Autopilot approved “Spring hello”`);
      // the cap: a second post the same day waits for a person
      const q = await newPost(a);
      expect((await a.post(`/v1/posts/${q.id}/submit`, draft({ versions: q.versions }))).json().status).toBe("review");
      // an Always-ask topic also waits
      await owner.patch("/v1/automation", { alwaysAsk: ["linen"], maxPerDay: 5 });
      const r = await newPost(a, "New linen dresses.");
      expect((await a.post(`/v1/posts/${r.id}/submit`, draft({ scheduledAt: "2026-04-08T18:00", versions: r.versions }))).json().status).toBe("review");
      // rules: only owners change them; reset puts the recommended ones back
      expect((await a.patch("/v1/automation", { minScore: 10 })).statusCode).toBe(403);
      const reset = AutomationRulesSchema.parse((await owner.post("/v1/automation/reset")).json());
      expect(reset).toMatchObject({ minScore: 90, maxPerDay: 3 });
    });

    it("(V1 fix round 1) a scheduled post: a change the rules send to a person takes it off the schedule; the time alone doesn't", async () => {
      const t = await team();
      const owner = t.as("owner");
      await owner.put("/v1/workspace/modes/facebook", { mode: "autopilot" });
      await owner.put("/v1/workspace/modes/instagram", { mode: "approval" });
      await owner.patch("/v1/automation", { minScore: 0, alwaysAsk: ["discount"], maxPerDay: 5 });
      const a = t.as("editor");
      const made = ContentItemSchema.parse((await a.post("/v1/posts", { start: "blank" })).json());
      const fbOnly = (caption: string, over: Record<string, unknown> = {}) => draft({ platforms: ["facebook"], versions: { facebook: { captions: { en: caption }, hashtags: [], ratio: "4:5" } }, ...over });
      const sent = (await a.post(`/v1/posts/${made.id}/submit`, fbOnly("Fresh linen for warm days."))).json();
      expect(sent.status).toBe("scheduled"); // Autopilot on Facebook
      // the time (and the name) only: still scheduled
      const moved = await a.put(`/v1/posts/${made.id}`, fbOnly("Fresh linen for warm days.", { title: "Linen hello", scheduledAt: "2026-04-07T19:00" }));
      expect(moved.json()).toMatchObject({ status: "scheduled", scheduledAt: "2026-04-07T19:00" });
      // the browser test: adding Instagram (on Approval) and saving must not keep it scheduled there
      const both = { title: "Linen hello", scheduledAt: "2026-04-07T19:00", platforms: ["facebook", "instagram"], versions: { facebook: { captions: { en: "Fresh linen for warm days." }, hashtags: [], ratio: "4:5" }, instagram: { captions: { en: "Fresh linen for warm days." }, hashtags: [], ratio: "4:5" } } };
      const added = await a.put(`/v1/posts/${made.id}`, both);
      expect(added.statusCode, added.body).toBe(200);
      expect(added.json()).toMatchObject({ status: "draft", platforms: ["facebook", "instagram"] });
      expect(await audits(t.ws.id)).toContain("Took “Linen hello” off the schedule: the change needs an approval (Instagram is on Approval)");
      // "Send for approval" works: the gate passes and Instagram's Approval sends it to a person
      const again = await a.post(`/v1/posts/${made.id}/submit`, both);
      expect(again.statusCode, again.body).toBe(200);
      expect(again.json().status).toBe("review");
      // approved by a person, then an always-ask topic in the words: off the schedule again
      expect((await t.as("approver").post(`/v1/posts/${made.id}/approve`, {})).json().status).toBe("scheduled");
      const topic = await a.put(`/v1/posts/${made.id}`, { ...both, versions: { ...both.versions, facebook: { captions: { en: "A discount on linen." }, hashtags: [], ratio: "4:5" } } });
      expect(topic.json().status).toBe("draft");
      // a refused submit on a scheduled post saves the draft off the schedule too (never scheduled with unapproved changes)
      const p2 = ContentItemSchema.parse((await a.post("/v1/posts", { start: "blank" })).json());
      expect((await a.post(`/v1/posts/${p2.id}/submit`, fbOnly("Fresh linen for the weekend.", { scheduledAt: "2026-04-08T18:00" }))).json().status).toBe("scheduled");
      const refused = await a.post(`/v1/posts/${p2.id}/submit`, { ...both, scheduledAt: "2026-04-08T18:00", versions: { facebook: { captions: { en: "x".repeat(4000) }, hashtags: [], ratio: "4:5" }, instagram: { captions: { en: "x".repeat(4000) }, hashtags: [], ratio: "4:5" } } });
      expect(refused.statusCode).toBe(422);
      expect(ContentItemSchema.parse((await a.get(`/v1/posts/${p2.id}`)).json())).toMatchObject({ status: "draft", platforms: ["facebook", "instagram"] });
    });

    it("Autopilot rules: changes sent at the same moment all stick (none overwrites another)", async () => {
      const t = await team();
      const owner = t.as("owner");
      const before = AutomationRulesSchema.parse((await owner.get("/v1/automation")).json());
      const res = await Promise.all([
        owner.patch("/v1/automation", { maxPerDay: before.maxPerDay + 1 }),
        owner.patch("/v1/automation", { alwaysAsk: [...before.alwaysAsk, "Charity events"] }),
        owner.patch("/v1/automation", { minScore: before.minScore - 1 }),
      ]);
      expect(res.map((r) => r.statusCode)).toEqual([200, 200, 200]);
      const after = AutomationRulesSchema.parse((await owner.get("/v1/automation")).json());
      expect(after).toMatchObject({ maxPerDay: before.maxPerDay + 1, minScore: before.minScore - 1 });
      expect(after.alwaysAsk).toContain("Charity events");
    });

    it("a post of another workspace is not found", async () => {
      const t1 = await team();
      const t2 = await team();
      const p = await newPost(t1.as("editor"));
      expect((await t2.as("owner").get(`/v1/posts/${p.id}`)).statusCode).toBe(404);
      expect((await t2.as("owner").post(`/v1/posts/${p.id}/approve`, {})).statusCode).toBe(404);
      expect((await t2.as("owner").del(`/v1/posts/${p.id}`)).statusCode).toBe(404);
    });
  });

  describe("campaigns", () => {
    it("propose saves nothing; create makes the campaign and one idea per slot; edit, pause, duplicate, fill slots", async () => {
      const t = await team();
      const a = t.as("editor");
      const prods = [await makeProduct(h.db.db, t.ws.id, { name: "Linen Dress" }), await makeProduct(h.db.db, t.ws.id, { name: "Silk Scarf" })];
      const input = { type: "Sale", name: "Spring Sale", goal: "Clear stock", start: "2026-04-10", end: "2026-04-16", productIds: prods.map((p) => p.id), platforms: ["facebook", "instagram"] };
      const proposed = AiJobSchema.parse((await a.post("/v1/campaigns/propose", input)).json());
      expect(proposed).toMatchObject({ task: "plan.campaign", status: "done" });
      const plan = ProposedPostSchema.array().parse((proposed.result as { proposals: unknown }).proposals);
      // (A5 fix) The steps line up with the campaign's dates.
      expect(plan.find((p) => p.step === "Launch")?.date).toBe("2026-04-10");
      expect(plan.find((p) => p.step === "Last chance")?.date).toBe("2026-04-16");
      expect(plan.length).toBeGreaterThan(2);
      expect((await a.get("/v1/campaigns")).json()).toEqual([]);

      expect((await a.post("/v1/campaigns", { ...input, start: "2026-04-01" })).statusCode).toBe(422);
      expect((await a.post("/v1/campaigns", { ...input, productIds: [] })).json().error.message).toBe("Pick at least one product.");

      const c = CampaignSchema.parse((await a.post("/v1/campaigns", { ...input, proposals: plan.slice(0, 3) })).json());
      expect(c).toMatchObject({ status: "draft", slots: 3, sequence: plan.slice(0, 3).map((p) => p.step), coverProductId: prods[0].id });
      const posts = (await a.get(`/v1/posts?campaignId=${c.id}`)).json();
      expect(posts.map((p: { status: string }) => p.status)).toEqual(["idea", "idea", "idea"]);

      expect((await a.patch(`/v1/campaigns/${c.id}`, { end: "2026-04-01" })).statusCode).toBe(422);
      expect((await a.patch(`/v1/campaigns/${c.id}`, { paused: true })).json().paused).toBe(true);
      expect(await audits(t.ws.id)).toContain("Paused campaign “Spring Sale”");

      const copy = CampaignSchema.parse((await a.post(`/v1/campaigns/${c.id}/duplicate`)).json());
      expect(copy).toMatchObject({ name: "Spring Sale (copy)", status: "draft", start: "2026-04-10", productIds: c.productIds });

      await a.del(`/v1/posts/${posts[1].id}`);
      const filled = async () => (AiJobSchema.parse((await a.post(`/v1/campaigns/${c.id}/fill-slots`)).json()).result as { count: number }).count;
      expect(await filled()).toBe(1);
      expect(await filled()).toBe(0);
      expect((await a.post("/v1/campaigns/00000000-0000-7000-8000-000000000000/fill-slots")).statusCode).toBe(404);
      // (A5 fix) A plan sent back with a launch off the start date is refused.
      const moved = plan.map((p) => (p.step === "Launch" ? { ...p, date: "2026-04-12" } : p));
      expect((await a.post("/v1/campaigns", { ...input, proposals: moved })).statusCode).toBe(422);
      expect((await t.as("viewer").post(`/v1/campaigns/${c.id}/fill-slots`)).statusCode).toBe(403);
    });
  });

  describe("video", () => {
    it("make, edit (render back to idle), render, use (a reel)", async () => {
      const t = await team();
      const a = t.as("editor");
      const prod = await makeProduct(h.db.db, t.ws.id, { name: "Linen Dress" });
      const p = ContentItemSchema.parse((await a.post("/v1/posts", { start: "product", productId: prod.id })).json());
      expect(VideoProjectSchema.parse((await a.get(`/v1/posts/${p.id}/video`)).json()).scenes).toEqual([]);
      expect((await a.post(`/v1/posts/${p.id}/video/use`)).statusCode).toBe(422);
      expect((await a.post(`/v1/posts/${p.id}/video/make`, { template: "nope" })).statusCode).toBe(422);
      const made = VideoProjectSchema.parse((await a.post(`/v1/posts/${p.id}/video/make`, { template: F.video.templates[0].key })).json());
      expect(made.scenes.length).toBeGreaterThan(0);
      expect(made.render.state).toBe("done");
      const edited = VideoProjectSchema.parse((await a.patch(`/v1/posts/${p.id}/video`, { textStyle: "clean", music: F.video.music[1].title })).json());
      expect(edited).toMatchObject({ textStyle: "clean", render: { state: "idle" } });
      expect(edited.music.find((m) => m.selected)?.title).toBe(F.video.music[1].title);
      expect(VideoProjectSchema.parse((await a.post(`/v1/posts/${p.id}/video/render`)).json()).render.state).toBe("done");
      expect(VideoProjectSchema.parse((await a.get(`/v1/posts/${p.id}/video`)).json())).toMatchObject({ engine: "off", render: { state: "done" } });
      // (A8 browser test) the AI off makes a scene preview, not a file: nothing to put on the post
      const refused = await a.post(`/v1/posts/${p.id}/video/use`);
      expect(refused.statusCode).toBe(422);
      expect(refused.json().error.message).toMatch(/Video making is off/);
      expect(ContentItemSchema.parse((await a.get(`/v1/posts/${p.id}`)).json()).hasVideo ?? false).toBe(false);
    });

    it("(A8 browser test) a post without a product: a video of its own words, never other products", async () => {
      const t = await team();
      const a = t.as("editor");
      await makeProduct(h.db.db, t.ws.id, { name: "Unrelated Lamp" });
      const p = await newPost(a, "We stay open until 10 pm. Come by after work! #friday");
      const made = VideoProjectSchema.parse((await a.post(`/v1/posts/${p.id}/video/make`, { template: F.video.templates[0].key })).json());
      expect(made.scenes.length).toBeGreaterThan(0);
      expect(made.scenes.every((s) => s.productId === "")).toBe(true);
      expect(made.scenes[0].text).toBe(p.title);
      expect(made.scenes.map((s) => s.text)).toContain("We stay open until 10 pm.");
      expect(made.scenes.map((s) => s.text).join(" ")).not.toMatch(/Lamp|#friday/);
    });
  });

  describe("onboarding", () => {
    it("finishing setup turns the first week into idea posts", async () => {
      const me = await signUp(h.app);
      // The plan screen's count is exactly what finishing creates (slots already past today are left out of both).
      const plan = (await me.agent.post("/v1/onboarding/first-plan", onboardingDraft())).json();
      const res = await me.agent.post("/v1/onboarding/finish", onboardingDraft());
      expect(res.statusCode, res.body).toBe(200);
      const posts = (await me.agent.get("/v1/posts")).json().map((p: unknown) => ContentItemSchema.parse(p));
      expect(posts.length).toBeGreaterThan(0);
      expect(posts).toHaveLength(plan.length);
      expect(new Set(posts.map((p: { status: string }) => p.status))).toEqual(new Set(["idea"]));
    });
  });
});
