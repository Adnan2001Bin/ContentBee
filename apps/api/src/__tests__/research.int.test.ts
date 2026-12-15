/* A4 research through the API (TEST_INFRA=1): "Run again" starts a `research.run` job (202 + its id, FakeLlm and
   FakeSearch); the report then carries code-set labels, sources with URL and date, competitor notes (ESTIMATED, public
   pages) and the search count. AI off: the simple version right away as a finished job, saying why. A viewer can't
   run it. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runQueued } from "@contentbee/ai";
import { AiJobSchema, ResearchReportSchema } from "@contentbee/shared/contract";
import { Agent, makeHarness, signUp, teamWorkspace, type Harness, type Role } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";

describe.skipIf(!run)("research through the API (A4)", () => {
  let h: Harness;
  let off: Harness;
  let who: Record<Role, Awaited<ReturnType<typeof signUp>>>;
  let whoOff: Record<Role, Awaited<ReturnType<typeof signUp>>>;
  beforeAll(async () => {
    h = await makeHarness({ ai: true });
    off = await makeHarness();
    who = { owner: await signUp(h.app), editor: await signUp(h.app), approver: await signUp(h.app), viewer: await signUp(h.app) };
    whoOff = { owner: await signUp(off.app), editor: await signUp(off.app), approver: await signUp(off.app), viewer: await signUp(off.app) };
  });
  afterAll(async () => {
    await h?.close();
    await off?.close();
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

  it("Run again is a job; the new report has code-set labels, sources with URL and date, ESTIMATED competitor notes", async () => {
    const t = await team(h, who);
    const a = t.as("editor");
    const res = await a.post("/v1/research/run", {});
    expect(res.statusCode, res.body).toBe(202);
    const job = AiJobSchema.parse(res.json());
    expect(job.task).toBe("research.run");
    // A repeat while it is queued returns the same job.
    expect(AiJobSchema.parse((await a.post("/v1/research/run", {})).json()).id).toBe(job.id);
    await runQueued(h.ai!, h.ai!.memQueue.drain());
    expect(AiJobSchema.parse((await a.get(`/v1/ai/jobs/${job.id}`)).json()).status).toBe("done");
    const r = ResearchReportSchema.parse((await a.get("/v1/research")).json());
    expect(r).toMatchObject({ by: "ai", fallback: null, searches: 2 });
    const verified = r.findings.find((f) => f.label === "verified" && f.sources?.some((s) => s.kind === "web"))!;
    expect(verified.sources![0]).toMatchObject({ url: "https://trends.example.org/linen-2026", date: "2026-12-10", quote: expect.stringContaining("40%") });
    expect(verified.basis).toMatch(/Quoted from trends\.example\.org/);
    expect(r.findings.some((f) => f.label === "ai" && !f.sources?.length)).toBe(true);
    expect(r.competitors).toEqual([expect.objectContaining({ name: "Rival Boutique", label: "estimated", url: "https://www.facebook.com/example.rival.boutique" })]);
    expect(r.top.ideas.some((i) => /giveaway/i.test(i))).toBe(false);
    // A finding's figure is a statistic, not an offer: it can go in the plan.
    expect((await a.post(`/v1/research/findings/${verified.id}/plan`)).json()).toBe(true);
  });

  it("a viewer can't run it", async () => {
    const t = await team(h, who);
    const res = await t.as("viewer").post("/v1/research/run", {});
    expect(res.statusCode).toBe(403);
  });

  it("AI off: the simple version right away (a finished job), saying why", async () => {
    const t = await team(off, whoOff);
    const a = t.as("owner");
    const res = await a.post("/v1/research/run", {});
    expect(res.statusCode, res.body).toBe(202);
    expect(AiJobSchema.parse(res.json()).status).toBe("done");
    const r = ResearchReportSchema.parse((await a.get("/v1/research")).json());
    expect(r).toMatchObject({ by: "stand-in", fallback: "off", searches: 0, competitors: [] });
    expect(r.findings.every((f) => f.label !== "verified" || f.sources?.length)).toBe(true);
  });
});
