/* (AWP) The automatic weekly plan on the database (TEST_INFRA=1, FakeLlm, the fake Bot API): after a workspace's weekly
   research ContentBee plans NEXT week by itself with the same `plan.week` job as "Generate next week"; it runs once per
   week per workspace (idempotent), never when the workspace's setting is off, never twice with a click (same job and key;
   a week with a plan isn't planned again), skips (and says why) when posting is paused, no platform is connected or
   the plan has no posts left, respects AI_RESEARCH_AUTORUN with the AI on, and plans at once with the rule planner when
   the AI is off. The approvers get the Telegram summary with a link to that week; the posts are idea posts marked
   "Planned by ContentBee", the audit log says so, and Autopilot's pre-write picks them up like any other. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { aiRepo, auditRepo, postsRepo, withWorkspace } from "@contentbee/db";
import { makeAccount, makePost, makeProduct } from "@contentbee/db/testing";
import { workspacePlatformModes } from "@contentbee/db/schema";
import { withSystem } from "@contentbee/db";
import { autoPlanOne, autoPlanSweep, prewriteSweep, runQueued, weeklyTick } from "@contentbee/ai";
import { AiJobSchema, AutomationRulesSchema, TelegramLinkCodeSchema } from "@contentbee/shared/contract";
import { wallTimeToInstant } from "@contentbee/shared/rules/format";
import { Agent, makeHarness, signUp, teamWorkspace, TG_SECRET, type Harness, type Role } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";
// The harness clock: Monday 2026-04-06 15:00 UTC; the workspaces are UTC with Monday weeks: next week starts 2026-04-13.
const NEXT = "2026-04-13";
const NEXT_END = "2026-04-20";

describe.skipIf(!run)("automatic weekly plan (AWP)", () => {
  let h: Harness;
  let off: Harness;
  let who: Record<Role, Awaited<ReturnType<typeof signUp>>>;
  let whoOff: Record<Role, Awaited<ReturnType<typeof signUp>>>;
  let updateId = 1;
  let tgUser = 9000;
  beforeAll(async () => {
    h = await makeHarness({ ai: true, telegram: true });
    off = await makeHarness({ telegram: true });
    who = { owner: await signUp(h.app), editor: await signUp(h.app), approver: await signUp(h.app), viewer: await signUp(h.app) };
    whoOff = { owner: await signUp(off.app), editor: await signUp(off.app), approver: await signUp(off.app), viewer: await signUp(off.app) };
  });
  afterAll(async () => {
    await h?.close();
    await off?.close();
  });

  /** A UTC, Monday-week workspace on the Growth plan with Facebook and Instagram connected, two products, and the owner
   *  and the approver linked to Telegram (their own chats). */
  async function team(hh: Harness, people: typeof who, o: { accounts?: boolean; link?: boolean; plan?: string } = {}) {
    const t = await teamWorkspace(hh.db.db, people, { planId: o.plan ?? "growth", timezone: "UTC", weekStart: "monday" });
    const as = (role: Role) => {
      const a = new Agent(hh.app);
      a.cookies = new Map(people[role].agent.cookies);
      a.workspace = t.ws.id;
      return a;
    };
    if (o.accounts !== false) for (const p of ["facebook", "instagram"]) await makeAccount(hh.db.db, t.ws.id, p);
    await makeProduct(hh.db.db, t.ws.id, { name: "Linen Dress", stock: 5 });
    await makeProduct(hh.db.db, t.ws.id, { name: "Straw Hat", stock: 3 });
    const base = (tgUser += 10);
    const chat = { owner: base + 1, editor: base + 2, approver: base + 3, viewer: base + 4 } as Record<Role, number>;
    if (o.link !== false)
      for (const role of ["owner", "approver"] as Role[]) {
        const c = TelegramLinkCodeSchema.parse((await as(role).post("/v1/telegram/link-code")).json());
        const res = await hh.app.inject({ method: "POST", url: "/v1/webhooks/telegram", headers: { "x-telegram-bot-api-secret-token": TG_SECRET }, payload: { update_id: updateId++, message: { message_id: updateId, chat: { id: chat[role], type: "private" }, from: { id: chat[role], first_name: "T" }, text: `/start ${c.code}` } } });
        expect(res.statusCode).toBe(200);
      }
    return { ...t, as, chat };
  }
  const nextWeekPosts = (hh: Harness, ws: string) => withWorkspace(hh.db.db, ws, (s) => postsRepo.list(s, { from: wallTimeToInstant(`${NEXT}T00:00`, "UTC"), to: wallTimeToInstant(`${NEXT_END}T00:00`, "UTC") }));
  const weekRuns = (hh: Harness, ws: string) => withWorkspace(hh.db.db, ws, (s) => aiRepo.weekPlanRuns(s, NEXT, "2026-04-19"));
  const audits = async (hh: Harness, ws: string) => (await withWorkspace(hh.db.db, ws, (s) => auditRepo.list(s))).map((e) => ({ who: e.actorLabel, what: (e.detail as { what?: string }).what ?? "", action: e.action }));
  const drain = async (hh: Harness) => {
    if (hh.ai)
      for (let i = 0; i < 5; i++) {
        const refs = hh.ai.memQueue.drain();
        if (!refs.length) break;
        await runQueued(hh.ai, refs);
      }
  };
  /** The worker's weekly tick and the `ai` queue until it is empty (the research job starts the plan when it ends);
   *  with the AI on, `plans` is the next hourly sweep's view (the research jobs were still queued during the tick). */
  async function tick(hh: Harness, autorun = true) {
    const out = await weeklyTick({ ai: hh.ai, db: hh.db.db, systemDb: hh.db.db, clock: hh.clock, notifier: hh.bot, autorun });
    if (!hh.ai || !autorun) return out;
    await drain(hh);
    const plans = await autoPlanSweep({ db: hh.db.db, clock: hh.clock, rt: hh.ai, notifier: hh.bot }, hh.db.db);
    await drain(hh);
    return { ...out, plans };
  }
  const mine = (plans: unknown, ws: string) => (Array.isArray(plans) ? plans.filter((p: { workspaceId: string }) => p.workspaceId === ws) : []);

  it("after the weekly research, TrendBerry plans next week once: idea posts marked as its own, the audit line, and the Telegram summary to the approvers", async () => {
    const t = await team(h, who);
    await tick(h);
    const posts = await nextWeekPosts(h, t.ws.id);
    expect(posts.length).toBeGreaterThan(0);
    for (const p of posts) {
      expect(p.status).toBe("idea");
      expect(p.plan).toMatchObject({ auto: true, by: "ai", why: expect.any(String) });
      expect(p.createdBy).toBeNull();
    }
    // the button's job and key: plan.week with {date: next week's first day}, started by no one (ContentBee)
    const runs = await weekRuns(h, t.ws.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ task: "plan.week", status: "done", memberId: null, input: { date: NEXT }, idemKey: expect.stringContaining(`:week:${NEXT}:`) });
    // the research ran first, by the schedule
    expect((await audits(h, t.ws.id)).some((a) => a.action === "research.ran")).toBe(true);
    const line = (await audits(h, t.ws.id)).find((a) => a.action === "posts.auto_planned");
    expect(line).toMatchObject({ who: "TrendBerry", what: expect.stringMatching(new RegExp(`^Planned by TrendBerry automatically after the weekly research: ${posts.length} posts? for the week of \\S`)) });
    // (A9 follow-up) the week's date as the workspace writes dates, never ISO
    expect(line!.what).not.toContain(NEXT);
    // Telegram: the owner and the approver (both may approve), with the count per platform and a link to that week
    const fb = posts.filter((p) => p.versions.some((v) => v.platform === "facebook")).length;
    const ig = posts.filter((p) => p.versions.some((v) => v.platform === "instagram")).length;
    for (const role of ["owner", "approver"] as Role[]) {
      const msgs = h.tg.to(t.chat[role]).filter((m) => m.text.includes("Next week is planned"));
      expect(msgs, role).toHaveLength(1);
      expect(msgs[0].text).toContain(`Next week is planned: ${posts.length} post${posts.length === 1 ? "" : "s"} (${[fb ? `${fb} Facebook` : "", ig ? `${ig} Instagram` : ""].filter(Boolean).join(", ")})`);
      expect(msgs[0].text).toContain("tap to review");
      expect(msgs[0].text).toMatch(new RegExp(`Review next week: https?://\\S+/app/calendar\\?date=${NEXT}$`));
      // no second, generic "planned" message
      expect(h.tg.to(t.chat[role]).some((m) => m.text.includes("TrendBerry planned"))).toBe(false);
    }
    expect(h.tg.to(t.chat.editor)).toHaveLength(0);
  });

  it("runs once per week per workspace: a second tick, a later hour and a later day add nothing (skipped: planned)", async () => {
    const t = await team(h, who);
    await tick(h);
    const first = (await nextWeekPosts(h, t.ws.id)).map((p) => p.id).sort();
    const out = await tick(h);
    // the research is done this week, so the sweep looks again and skips with the reason
    expect(mine(out.plans, t.ws.id)).toEqual([expect.objectContaining({ outcome: "skipped", skip: "planned", week: NEXT })]);
    h.clock.tick("2d");
    try {
      const later = await autoPlanSweep({ db: h.db.db, clock: h.clock, rt: h.ai, notifier: h.bot }, h.db.db);
      expect(mine(later, t.ws.id)).toEqual([expect.objectContaining({ outcome: "skipped", skip: "planned" })]);
    } finally {
      h.clock.set("2026-04-06T15:00:00Z");
    }
    expect((await nextWeekPosts(h, t.ws.id)).map((p) => p.id).sort()).toEqual(first);
    expect(await weekRuns(h, t.ws.id)).toHaveLength(1);
    expect(h.tg.to(t.chat.owner).filter((m) => m.text.includes("Next week is planned"))).toHaveLength(1);
  });

  it("the setting off means nothing runs; the change has its own audit line; on again plans", async () => {
    const t = await team(h, who);
    const res = await t.as("owner").patch("/v1/automation", { planNextWeek: false });
    expect(res.statusCode, res.body).toBe(200);
    expect(AutomationRulesSchema.parse(res.json()).planNextWeek).toBe(false);
    expect((await audits(h, t.ws.id)).find((a) => a.action === "automation.plan_next_week")?.what).toBe("Turned off “Plan next week automatically”");
    // the Autopilot rules didn't change, so no "Changed the Autopilot rules" line
    expect((await audits(h, t.ws.id)).some((a) => a.what === "Changed the Autopilot rules")).toBe(false);
    const out = await tick(h);
    expect(mine(out.plans, t.ws.id)).toEqual([expect.objectContaining({ outcome: "skipped", skip: "off" })]);
    expect(await nextWeekPosts(h, t.ws.id)).toHaveLength(0);
    expect(await weekRuns(h, t.ws.id)).toHaveLength(0);
    expect(h.tg.to(t.chat.owner).some((m) => m.text.includes("Next week is planned"))).toBe(false);
    // an editor can't change it (publish access)
    expect((await t.as("editor").patch("/v1/automation", { planNextWeek: true })).statusCode).toBe(403);
    expect(AutomationRulesSchema.parse((await t.as("owner").patch("/v1/automation", { planNextWeek: true })).json()).planNextWeek).toBe(true);
    expect((await audits(h, t.ws.id)).some((a) => a.what === "Turned on “Plan next week automatically”")).toBe(true);
    await tick(h);
    expect((await nextWeekPosts(h, t.ws.id)).length).toBeGreaterThan(0);
  });

  it("a click and the automatic run never make two plans: the same job while it runs, nothing new once the week has a plan", async () => {
    const t = await team(h, who);
    // ContentBee starts first (queued); the click on a Wednesday of that week joins the same job
    const auto = await autoPlanOne({ db: h.db.db, clock: h.clock, rt: h.ai, notifier: h.bot }, t.ws.id);
    expect(auto).toMatchObject({ outcome: "started", week: NEXT });
    const click = AiJobSchema.parse((await t.as("editor").post("/v1/posts/generate-week", { date: "2026-04-15" })).json());
    expect(click.id).toBe(auto.jobId);
    await runQueued(h.ai!, h.ai!.memQueue.drain());
    const made = await nextWeekPosts(h, t.ws.id);
    expect(made.length).toBeGreaterThan(0);
    // a click after it: the week already has its plan (nothing added; the page says "That week already has posts planned")
    const again = AiJobSchema.parse((await t.as("editor").post("/v1/posts/generate-week", { date: "2026-04-17" })).json());
    expect(again.id).not.toBe(auto.jobId);
    await runQueued(h.ai!, h.ai!.memQueue.drain());
    const view = AiJobSchema.parse((await t.as("editor").get(`/v1/ai/jobs/${again.id}`)).json());
    expect(view.result).toMatchObject({ count: 0, already: true, week: NEXT });
    expect(await nextWeekPosts(h, t.ws.id)).toHaveLength(made.length);

    // the other way round: a click first, then the weekly tick skips the planned week
    const u = await team(h, who);
    const job = AiJobSchema.parse((await u.as("editor").post("/v1/posts/generate-week", { date: NEXT })).json());
    await runQueued(h.ai!, h.ai!.memQueue.drain());
    const clicked = await nextWeekPosts(h, u.ws.id);
    expect(clicked.length).toBeGreaterThan(0);
    expect(clicked.every((p) => !(p.plan as { auto?: boolean }).auto)).toBe(true);
    const out = await tick(h);
    expect(mine(out.plans, u.ws.id)).toEqual([expect.objectContaining({ outcome: "skipped", skip: "planned" })]);
    expect(await nextWeekPosts(h, u.ws.id)).toHaveLength(clicked.length);
    expect((await weekRuns(h, u.ws.id)).map((r) => r.id)).toEqual([job.id]);
    // deleting that plan's posts lets the week be planned again
    for (const p of clicked) expect((await u.as("editor").del(`/v1/posts/${p.id}`)).statusCode).toBeLessThan(300);
    await tick(h);
    const replanned = await nextWeekPosts(h, u.ws.id);
    expect(replanned.length).toBeGreaterThan(0);
    expect(replanned.every((p) => (p.plan as { auto?: boolean }).auto)).toBe(true);
    expect(await weekRuns(h, u.ws.id)).toHaveLength(2);
  });

  it("skips and says why: paused for next week, no platform connected, no posts left on the plan, enough posts already", async () => {
    const paused = await team(h, who);
    expect((await paused.as("owner").post("/v1/workspace/pause", { until: "forever" })).statusCode).toBe(200);
    const bare = await team(h, who, { accounts: false });
    const full = await team(h, who, { plan: "starter" });
    // the Starter plan's 30 posts this month are on the calendar already
    for (let i = 0; i < 30; i++) await makePost(h.db.db, full.ws.id, "scheduled", { platforms: ["facebook"], scheduledAt: new Date(Date.parse("2026-04-01T09:00:00Z") + i * 3_600_000) });
    const busy = await team(h, who);
    for (let i = 0; i < 7; i++) await makePost(h.db.db, busy.ws.id, "scheduled", { platforms: ["instagram"], scheduledAt: new Date(Date.parse(`${NEXT}T12:00:00Z`) + i * 864e5) });
    const out = await tick(h);
    // a workspace paused for good gets no weekly research either (A4), so its plan is skipped by the plan's own check
    const pausedPlan = await autoPlanOne({ db: h.db.db, clock: h.clock, rt: h.ai, notifier: h.bot }, paused.ws.id);
    expect(pausedPlan).toMatchObject({ outcome: "skipped", skip: "paused", why: "posting is paused for all of next week" });
    expect(mine(out.plans, bare.ws.id)).toEqual([expect.objectContaining({ outcome: "skipped", skip: "no_platform" })]);
    expect(mine(out.plans, full.ws.id)).toEqual([expect.objectContaining({ outcome: "skipped", skip: "no_posts_left" })]);
    expect(mine(out.plans, busy.ws.id)).toEqual([expect.objectContaining({ outcome: "skipped", skip: "enough_posts" })]);
    for (const t of [paused, bare, full]) expect(await nextWeekPosts(h, t.ws.id), t.ws.id).toHaveLength(0);
    expect(await nextWeekPosts(h, busy.ws.id)).toHaveLength(7);
  });

  it("with the AI on and AI_RESEARCH_AUTORUN off nothing runs by itself (no research, no plan, nothing spent)", async () => {
    const t = await team(h, who);
    const calls = h.ai!.fake.calls.length;
    const out = await tick(h, false);
    // (R3) the trend check too
    expect(out).toEqual({ research: { off: true }, plans: { off: true }, trendChecks: { off: true } });
    expect(h.ai!.memQueue.drain()).toEqual([]);
    expect(h.ai!.fake.calls.length).toBe(calls);
    expect(await nextWeekPosts(h, t.ws.id)).toHaveLength(0);
  });

  it("the planned posts follow the usual rules: Autopilot's pre-write takes those on an Autopilot platform 48 hours ahead", async () => {
    const t = await team(h, who);
    await withSystem(h.db.db, (s) => s.tx.insert(workspacePlatformModes).values({ workspaceId: t.ws.id, platform: "instagram", mode: "autopilot" }));
    await tick(h);
    const posts = await nextWeekPosts(h, t.ws.id);
    const onIg = posts.filter((p) => p.versions.some((v) => v.platform === "instagram"));
    expect(onIg.length).toBeGreaterThan(0);
    h.clock.set(new Date(onIg[0].scheduledAt!.getTime() - 24 * 3_600_000));
    try {
      expect((await prewriteSweep(h.ai!, h.db.db)).started).toBeGreaterThan(0);
      const refs = h.ai!.memQueue.drain();
      await runQueued(h.ai!, refs);
      const p = await withWorkspace(h.db.db, t.ws.id, (s) => postsRepo.get(s, onIg[0].id));
      // written by Autopilot: no longer an empty idea (scheduled when the gate passes, else waiting for a person)
      expect(p!.status).not.toBe("idea");
      expect((p!.plan as { auto?: boolean }).auto).toBe(true);
    } finally {
      h.clock.set("2026-04-06T15:00:00Z");
    }
  });

  it("with the AI off: the simple research, then the rule planner right away (one plan, the summary, idempotent; a click joins nothing new)", async () => {
    const t = await team(off, whoOff);
    const out = await tick(off);
    expect(mine(out.plans, t.ws.id)).toEqual([expect.objectContaining({ outcome: "planned", week: NEXT, count: expect.any(Number) })]);
    const posts = await nextWeekPosts(off, t.ws.id);
    expect(posts.length).toBeGreaterThan(0);
    for (const p of posts) expect(p.plan).toMatchObject({ auto: true, by: "rules", fallback: "off" });
    const runs = await weekRuns(off, t.ws.id);
    expect(runs).toEqual([expect.objectContaining({ status: "done", memberId: null, provider: "stand-in", input: { date: NEXT } })]);
    expect(off.tg.to(t.chat.approver).filter((m) => m.text.includes("Next week is planned"))).toHaveLength(1);
    expect(mine((await tick(off)).plans, t.ws.id)).toEqual([expect.objectContaining({ outcome: "skipped", skip: "planned" })]);
    // the button on that week (AI off: the rule planner inline, the same key): nothing new
    const click = AiJobSchema.parse((await t.as("editor").post("/v1/posts/generate-week", { date: "2026-04-18" })).json());
    expect(click).toMatchObject({ status: "done", result: { count: 0, already: true } });
    expect(await nextWeekPosts(off, t.ws.id)).toHaveLength(posts.length);
  });
});
