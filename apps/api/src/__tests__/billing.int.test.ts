/* (B11a) Billing on the fake provider: sign-up asks for a card (the free trial), the fake hosted checkout, the trial's
   limits, reminders (once each), the day-14 charge (paid, or failed → grace → read-only), cancel (access to the trial's
   end, then read-only) and resubscribe, one trial per card / account / connected account, the plan's posts at 80% and
   100% with upgrade (pro-rata), top-ups (plan credits first, the rest carried over) and the reset, plan gates (with the
   trial's), signed and idempotent webhooks, and the dev test tools. No real payment, social or Telegram call. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { adminBusinessRepo, billingRepo, schema, settingsRepo, syncPlans, withSystem, withWorkspace, workspacesRepo } from "@contentbee/db";
import { makeAccount, makeMember, makePost, makeWorkspace } from "@contentbee/db/testing";
import { ApiErrorBodySchema, BillingViewSchema, FakeSessionSchema, PlansOutSchema, SessionSchema, WorkspaceSchema } from "@contentbee/shared/contract";
import { plans as planData } from "@contentbee/shared/fixtures";
import { fillRegistryText } from "@contentbee/shared/rules/registry-text";
import { registry } from "@contentbee/shared/platforms/registry";
import { TRIAL } from "@contentbee/shared/rules/billing";
import { cleanPlanEdit, trialEditOf } from "@contentbee/shared/rules/plan-edit";
import { sweep, type BillingDeps } from "@contentbee/billing";
import { Meter } from "@contentbee/ai";
import { eq, sql } from "drizzle-orm";
import { billingTools, card } from "../testing/billing";
import { Agent, BILLING_SECRET, makeHarness, ORIGIN, signUp, type Harness } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";

const OK = "4242 4242 4242 4242";
const OK2 = "5555 5555 5555 4444";
const DECLINE = "4000 0000 0000 0002";
const FAIL_LATER = "4000 0000 0000 0341";

describe.skipIf(!run)("billing (fake provider)", () => {
  let h: Harness;
  beforeAll(async () => {
    h = await makeHarness({ billing: { devTools: true } });
  });
  afterAll(async () => h?.close());

  const err = (body: string) => ApiErrorBodySchema.parse(JSON.parse(body)).error;
  const deps = (): BillingDeps => ({ db: h.db.db, clock: h.clock, provider: h.billing!, appOrigin: ORIGIN, mailer: { send: (m) => h.email.send({ ...m }) } });
  const view = async (a: Agent) => BillingViewSchema.parse((await a.get("/v1/billing")).json());
  const billingNotes = async (ws: string) => (await withWorkspace(h.db.db, ws, (s) => s.tx.select().from(schema.notifications).where(eq(schema.notifications.workspaceId, ws)))).filter((n) => n.kind === "billing").map((n) => n.text);
  const sub = (ws: string) => withWorkspace(h.db.db, ws, (s) => billingRepo.subscription(s));
  const wsStatus = async (ws: string) => (await withWorkspace(h.db.db, ws, (s) => workspacesRepo.getCurrent(s)))!.status;

  const { subscribe, trialOwner } = billingTools(() => h);
  const days = (n: number) => n * 864e5;
  const at = (ms: number) => h.clock.set(new Date(ms));

  describe("sign-up and the trial", () => {
    it("a new owner starts in checkout: the session says so, changes are refused until a card is added", async () => {
      const me = await signUp(h.app);
      const s = SessionSchema.parse((await me.agent.get("/v1/session")).json());
      expect(s.workspace).toMatchObject({ status: "setup", billing: "checkout" });
      const res = await me.agent.put("/v1/onboarding/draft", { step: 1 });
      expect(res.statusCode).toBe(402);
      expect(err(res.body)).toMatchObject({ code: "plan_limit", fields: { billing: "checkout" } });
      const v = await view(me.agent);
      expect(v).toMatchObject({ state: "checkout", trialAvailable: true, trial: null, nextCharge: null });
      expect(v.plans.map((p) => p.id)).toEqual(["starter", "growth", "agency"]);
      expect(v.plans.every((p) => !("images" in p))).toBe(true);
    });

    it("the fake hosted checkout: nothing to pay today with the trial; a declined card is refused; a test card starts the 14-day trial", async () => {
      const me = await signUp(h.app);
      const res = await me.agent.post("/v1/billing/checkout", { plan: "growth", cycle: "month", trial: true });
      expect(res.statusCode).toBe(200);
      const id = new URL(res.json().url).searchParams.get("session")!;
      const page = new Agent(h.app);
      const session = FakeSessionSchema.parse((await page.get(`/v1/billing/fake/sessions/${id}`)).json());
      expect(session).toMatchObject({ kind: "subscribe", status: "open", trialDays: 14, amountToday: 0, plan: { id: "growth" } });
      const declined = await page.post(`/v1/billing/fake/sessions/${id}/pay`, { card: DECLINE, exp: "12/30", cvc: "123" });
      expect(declined.statusCode).toBe(422);
      expect(err(declined.body).message).toMatch(/declined/);
      expect((await page.post(`/v1/billing/fake/sessions/${id}/pay`, { card: "1234", exp: "12/30", cvc: "123" })).statusCode).toBe(422);
      const paid = await page.post(`/v1/billing/fake/sessions/${id}/pay`, { card: OK, exp: "12/30", cvc: "123" });
      expect(paid.statusCode).toBe(200);
      expect(paid.json().returnUrl).toBe(`${ORIGIN}/onboarding?checkout=done`);
      // paying twice is refused
      expect((await page.post(`/v1/billing/fake/sessions/${id}/pay`, { card: OK, exp: "12/30", cvc: "123" })).statusCode).toBe(409);

      const s = SessionSchema.parse((await me.agent.get("/v1/session")).json());
      expect(s.workspace.billing).toBe("trialing");
      const v = await view(me.agent);
      expect(v.state).toBe("trialing");
      expect(v.trial).toMatchObject({ daysLeft: 14, chargeAmount: v.plans.find((p) => p.id === "growth")!.month, posts: { used: 0, of: TRIAL.posts }, researchRuns: { of: 2 }, weekPlans: { of: 2 } });
      expect(v.billing.method?.label).toBe("Visa ending 4242");
      expect(v.invoices).toEqual([]); // nothing charged for 14 days
      expect(v.nextCharge?.on).toBe(v.trial!.chargeOn);
      // onboarding is open now, and the workspace has every Growth feature
      expect((await me.agent.post("/v1/onboarding/finish", onboarding())).statusCode).toBe(200);
      const w = WorkspaceSchema.parse((await me.agent.get("/v1/workspace")).json());
      expect(w.access).toMatchObject({ state: "trialing", trialDaysLeft: 14, readOnly: false });
      expect(w.access!.gates).toEqual(expect.arrayContaining(["autopilot", "campaigns", "trend_check", "insights", "playbook", "learning_report"]));
      expect(w.access!.gates).not.toContain("clients");
    });

    it("picking Starter: the trial is on Starter but has the trial's limits and Growth's features", async () => {
      const me = await trialOwner({ plan: "starter" });
      const v = await view(me.agent);
      expect(v).toMatchObject({ currentPlan: "starter", state: "trialing" });
      const w = WorkspaceSchema.parse((await me.agent.get("/v1/workspace")).json());
      expect(w.access!.gates).toContain("autopilot");
      // 2 seats in the trial: one invite fits, the next is refused
      expect((await me.agent.post("/v1/members/invites", { email: `a-${randomUUID()}@shop.test`, role: "editor", telegram: false })).statusCode).toBe(200);
      const third = await me.agent.post("/v1/members/invites", { email: `b-${randomUUID()}@shop.test`, role: "editor", telegram: false });
      expect(third.statusCode).toBe(402);
    });

    it("invited members don't pay: an invite sign-up joins without a checkout", async () => {
      const owner = await trialOwner();
      const email = `inv-${randomUUID()}@shop.test`;
      await owner.agent.post("/v1/members/invites", { email, role: "editor", telegram: false });
      const link = h.email.last(email, "invite")!.link!;
      const joined = await signUp(h.app, { email, invite: new URL(link).searchParams.get("invite")! });
      const s = SessionSchema.parse((await joined.agent.get("/v1/session")).json());
      expect(s.workspace.id).toBe(owner.ownWorkspace);
      expect(s.workspaces).toHaveLength(1);
      expect(s.workspace.billing).toBe("trialing");
    });
  });

  describe("trial limits", () => {
    it("15 posts: the 80% and 100% notices once each, then new posts are refused with the choices; approved posts still publish", async () => {
      const me = await trialOwner();
      await me.agent.post("/v1/onboarding/finish", onboarding());
      const used = (await view(me.agent)).posts.used;
      expect(used).toBeLessThanOrEqual(TRIAL.posts);
      // up to 80%: the notice once
      const to80 = Math.ceil(TRIAL.posts * 0.8) - used;
      if (to80 > 0) expect((await me.agent.post("/v1/billing/dev/posts", { count: to80 })).statusCode).toBe(200);
      expect((await billingNotes(me.ownWorkspace)).filter((t) => /80%/.test(t))).toHaveLength(1);
      // the rest: the 100% notice once; a request for more than are left makes only what's left
      const v = BillingViewSchema.parse((await me.agent.post("/v1/billing/dev/posts", { count: 10 })).json());
      expect(v.posts).toMatchObject({ used: TRIAL.posts, left: 0, level: 100 });
      const n = await billingNotes(me.ownWorkspace);
      expect(n.filter((t) => /80%/.test(t))).toHaveLength(1);
      expect(n.filter((t) => /used|100%/.test(t) && !/80%/.test(t))).toHaveLength(1);
      // no new post (studio or planner); the refusal names the choices
      const refused = await me.agent.post("/v1/posts", { start: "blank" });
      expect(refused.statusCode).toBe(402);
      expect(err(refused.body)).toMatchObject({ code: "plan_limit", fields: { billing: "posts" } });
      expect(err(refused.body).message).toMatch(/free trial includes 15 posts/);
      expect((await me.agent.post("/v1/posts/generate-week", { date: "2026-04-13" })).statusCode).toBe(402);
      // a post already approved and due is still published at the limit
      const platform = registry.enabled()[0].id;
      await makeAccount(h.db.db, me.ownWorkspace, platform, { tokenExpiresAt: new Date("2026-12-01T00:00:00Z") });
      const due = await makePost(h.db.db, me.ownWorkspace, "scheduled", { scheduledAt: new Date(h.clock.now().getTime() - 60_000), platforms: [platform], format: "text" });
      expect((await me.agent.post(`/v1/posts/${due.id}/publish-now`)).statusCode).toBe(200);
      await h.engine.runAll(20, me.ownWorkspace);
      const [p] = await withWorkspace(h.db.db, me.ownWorkspace, (s) => s.tx.select().from(schema.posts).where(eq(schema.posts.id, due.id)));
      expect(p.status).toBe("published");
    });

    it("2 research runs and 2 week plans in the trial (the third is refused)", async () => {
      const me = await trialOwner();
      await me.agent.post("/v1/onboarding/finish", onboarding());
      // research (AI off: the simple version, already finished)
      expect((await me.agent.post("/v1/research/run")).statusCode).toBeLessThan(300);
      h.clock.tick("1m");
      expect((await me.agent.post("/v1/research/run")).statusCode).toBeLessThan(300);
      const third = await me.agent.post("/v1/research/run");
      expect(third.statusCode).toBe(402);
      expect(err(third.body).message).toMatch(/2 research runs/);
      // week plans: give posts room with a top-up first (plan credits first, then the top-up)
      await me.agent.post("/v1/billing/topups", { pack: "posts-30" });
      expect((await me.agent.post("/v1/posts/generate-week", { date: "2026-04-13" })).statusCode).toBeLessThan(300);
      expect((await me.agent.post("/v1/posts/generate-week", { date: "2026-04-20" })).statusCode).toBeLessThan(300);
      const w3 = await me.agent.post("/v1/posts/generate-week", { date: "2026-04-27" });
      expect(w3.statusCode).toBe(402);
      expect(err(w3.body).message).toMatch(/2 week plans/);
    });

    it("the hidden $2 AI cap for the whole trial (reported like the month's cap)", async () => {
      const me = await trialOwner();
      const meter = new Meter({ db: h.db.db, clock: h.clock, caps: { monthlyUsd: 15, dailyUsd: 3, globalMonthlyUsd: 1000 } });
      const ref = { workspaceId: me.ownWorkspace, memberId: me.memberId };
      await meter.reserve(ref, "post.generate", "fake", "m", 1_500_000);
      h.clock.tick("1d");
      const refused = await meter.reserve(ref, "post.generate", "fake", "m", 600_000).catch((e: unknown) => e);
      expect(refused).toBeInstanceOf(Error);
      expect((refused as { kind?: string }).kind).toBe("cap");
      // a paid plan has only the per-workspace safety caps
      const paid = await signUp(h.app);
      await subscribe(paid.agent, { trial: false });
      await meter.reserve({ workspaceId: paid.ownWorkspace, memberId: paid.memberId }, "post.generate", "fake", "m", 1_500_000);
      await meter.reserve({ workspaceId: paid.ownWorkspace, memberId: paid.memberId }, "post.generate", "fake", "m", 1_000_000);
    });

    it("(AD2) staff change the trial's settings: its posts, runs and AI cap follow at once, for running trials too", async () => {
      const me = await trialOwner();
      await me.agent.post("/v1/onboarding/finish", onboarding());
      const set = (over: object) => withSystem(h.db.db, (s) => settingsRepo.put(s, "trial", { ...trialEditOf(), ...over }, null, h.clock.now()));
      try {
        await set({ posts: 40, researchRuns: 1, weekPlans: 0, aiCapUsd: 1 });
        const v = await view(me.agent);
        expect(v.trial).toMatchObject({ posts: { of: 40 }, researchRuns: { of: 1 }, weekPlans: { of: 0 } });
        expect(v.posts.plan).toBe(40);
        expect((await me.agent.post("/v1/research/run")).statusCode).toBeLessThan(300);
        const second = await me.agent.post("/v1/research/run");
        expect(second.statusCode).toBe(402);
        expect(err(second.body).message).toMatch(/includes 1 research run, and it's used/);
        const week = await me.agent.post("/v1/posts/generate-week", { date: "2026-04-13" });
        expect(week.statusCode).toBe(402);
        expect(err(week.body).message).toMatch(/doesn't include week plans/);
        const meter = new Meter({ db: h.db.db, clock: h.clock, caps: { monthlyUsd: 15, dailyUsd: 3, globalMonthlyUsd: 1000 } });
        const ref = { workspaceId: me.ownWorkspace, memberId: me.memberId };
        await meter.reserve(ref, "post.generate", "fake", "m", 800_000);
        expect(((await meter.reserve(ref, "post.generate", "fake", "m", 300_000).catch((e: unknown) => e)) as { kind?: string }).kind).toBe("cap");
        await set({ aiCapUsd: 3 });
        await meter.reserve(ref, "post.generate", "fake", "m", 1_500_000);
      } finally {
        await withSystem(h.db.db, (s) => settingsRepo.clear(s, "trial"));
      }
    });
  });

  describe("reminders and the first charge", () => {
    it("reminds 3 days and 1 day before the first charge (app, email), once each; day 14 charges the plan", async () => {
      const t0 = h.clock.now().getTime();
      const me = await trialOwner();
      const end = (await sub(me.ownWorkspace))!.trialEndsAt!.getTime();
      at(end - days(3) + 3_600_000);
      await sweep(deps());
      await sweep(deps());
      at(end - days(2));
      await sweep(deps());
      let n = await billingNotes(me.ownWorkspace);
      expect(n.filter((t) => /in 3 days/.test(t))).toHaveLength(1);
      at(end - days(1) + 60_000);
      await sweep(deps());
      await sweep(deps());
      n = await billingNotes(me.ownWorkspace);
      expect(n.filter((t) => /tomorrow/.test(t))).toHaveLength(1);
      expect(h.email.sent.filter((m) => m.to === me.email && m.kind === "billing")).toHaveLength(2);
      // the charge at the trial's end
      at(end + 60_000);
      await sweep(deps());
      const v = await view(me.agent);
      expect(v.state).toBe("active");
      expect(v.trial).toBeNull();
      expect(v.invoices).toHaveLength(1);
      expect(v.invoices[0]).toMatchObject({ status: "paid", amount: v.plans.find((p) => p.id === "growth")!.month, kind: "subscription" });
      expect(v.posts.plan).toBe(v.plans.find((p) => p.id === "growth")!.posts);
      at(t0);
    });

    it("a failed charge: past due with a 7-day grace (still working), then read-only; a new card recovers", async () => {
      const t0 = h.clock.now().getTime();
      const me = await trialOwner({ card: FAIL_LATER });
      await me.agent.post("/v1/onboarding/finish", onboarding());
      const end = (await sub(me.ownWorkspace))!.trialEndsAt!.getTime();
      at(end + 60_000);
      await sweep(deps());
      let v = await view(me.agent);
      expect(v.state).toBe("past_due");
      expect(v.graceUntil).toBeTruthy();
      expect(v.invoices[0]).toMatchObject({ status: "failed" });
      expect((await billingNotes(me.ownWorkspace)).some((t) => /couldn't charge/.test(t))).toBe(true);
      // still working during the grace period
      expect((await me.agent.post("/v1/posts", { start: "blank" })).statusCode).toBe(200);
      // the grace ends: read-only
      at(end + days(8));
      await sweep(deps());
      v = await view(me.agent);
      expect(v.state).toBe("read_only");
      expect(v.readOnlyUntil).toBeTruthy();
      expect(await wsStatus(me.ownWorkspace)).toBe("read_only");
      const blocked = await me.agent.post("/v1/posts", { start: "blank" });
      expect(blocked.statusCode).toBe(402);
      expect(err(blocked.body).fields).toEqual({ billing: "read_only" });
      // seen and exported
      expect((await me.agent.get("/v1/posts?from=2026-01-01&to=2027-01-01")).statusCode).toBeLessThan(500);
      expect((await me.agent.post("/v1/settings/export")).statusCode).toBe(200);
      // resubscribing (no trial the second time) with a good card brings everything back
      const again = await subscribe(me.agent, { trial: false, card: OK2 });
      expect(again.pay!.statusCode).toBe(200);
      v = await view(me.agent);
      expect(v.state).toBe("active");
      expect(await wsStatus(me.ownWorkspace)).toBe("active");
      expect((await me.agent.post("/v1/posts", { start: "blank" })).statusCode).toBe(200);
      at(t0);
    });
  });

  describe("cancel and resubscribe", () => {
    it("one-click cancel keeps access to day 14 (no charge), then read-only; resume undoes it; resubscribing restores", async () => {
      const t0 = h.clock.now().getTime();
      const me = await trialOwner();
      await me.agent.post("/v1/onboarding/finish", onboarding());
      let v = BillingViewSchema.parse((await me.agent.post("/v1/billing/cancel")).json());
      expect(v.billing.cancelAt).toBe(v.trial!.endsOn);
      expect(v.nextCharge).toBeNull();
      v = BillingViewSchema.parse((await me.agent.del("/v1/billing/cancel")).json());
      expect(v.billing.cancelAt).toBeNull();
      await me.agent.post("/v1/billing/cancel");
      // no reminders for a cancelled trial
      const end = (await sub(me.ownWorkspace))!.trialEndsAt!.getTime();
      at(end - days(1) + 60_000);
      await sweep(deps());
      expect((await billingNotes(me.ownWorkspace)).some((t) => /tomorrow/.test(t))).toBe(false);
      // still working until the end
      expect((await me.agent.post("/v1/posts", { start: "blank" })).statusCode).toBe(200);
      at(end + 60_000);
      await sweep(deps());
      v = await view(me.agent);
      expect(v.state).toBe("read_only");
      expect(v.invoices).toEqual([]);
      expect(v.trialAvailable).toBe(false);
      expect((await me.agent.post("/v1/posts", { start: "blank" })).statusCode).toBe(402);
      // a second trial is refused; subscribing without it works (charged now) and everything is back
      const t2 = await me.agent.post("/v1/billing/checkout", { plan: "growth", cycle: "month", trial: true });
      expect(t2.statusCode).toBe(409);
      const again = await subscribe(me.agent, { trial: false });
      expect(again.pay!.statusCode).toBe(200);
      v = await view(me.agent);
      expect(v.state).toBe("active");
      expect(v.invoices[0]).toMatchObject({ status: "paid", kind: "subscription" });
      expect((await me.agent.post("/v1/posts", { start: "blank" })).statusCode).toBe(200);
      at(t0);
    });
  });

  describe("one trial each", () => {
    it("per card: a second trial with the same card is refused at the webhook, with the option to subscribe now", async () => {
      const same = card();
      await trialOwner({ card: same });
      const other = await signUp(h.app);
      const { pay } = await subscribe(other.agent, { card: same });
      expect(pay!.statusCode).toBe(200);
      const v = await view(other.agent);
      expect(v.state).toBe("checkout");
      expect(v.trialAvailable).toBe(false);
      expect((await sub(other.ownWorkspace))!.trialRefused).toBe("card");
      const t2 = await other.agent.post("/v1/billing/checkout", { plan: "growth", cycle: "month", trial: true });
      expect(t2.statusCode).toBe(409);
      expect(err(t2.body).message).toMatch(/This card already had a free trial/);
      const now = await subscribe(other.agent, { trial: false });
      expect(now.pay!.statusCode).toBe(200);
      expect((await view(other.agent)).state).toBe("active");
    });

    it("per account: the same person can't start a second trial in another workspace", async () => {
      const me = await trialOwner({ card: card() });
      const ws2 = await makeWorkspace(h.db.db, { status: "setup", planId: "growth" });
      await makeMember(h.db.db, ws2.id, "owner", { userId: me.userId, email: me.email });
      await withWorkspace(h.db.db, ws2.id, (s) => billingRepo.upsert(s, { planId: "growth", currency: "USD", status: "incomplete" }));
      const a = new Agent(h.app);
      a.cookies = new Map(me.agent.cookies);
      a.workspace = ws2.id;
      const res = await a.post("/v1/billing/checkout", { plan: "growth", cycle: "month", trial: true });
      expect(res.statusCode).toBe(409);
      expect(err(res.body)).toMatchObject({ fields: { trial: "user" } });
      expect(err(res.body).message).toMatch(/Your account already had a free trial/);
    });

    it("per connected account (a Facebook Page): a second workspace with the same Page gets no trial", async () => {
      const platform = registry.enabled()[0].id;
      const me = await trialOwner({ card: card() });
      // the trial claims the Page when it is connected
      const ok = await withWorkspace(h.db.db, me.ownWorkspace, (s) => billingRepo.claimAccountForTrial(s, platform, "page-123"));
      expect(ok).toBe(true);
      await makeAccount(h.db.db, me.ownWorkspace, platform, { externalId: "page-123" });
      // another trial connecting it is refused
      const other = await trialOwner({ card: card() });
      expect(await withWorkspace(h.db.db, other.ownWorkspace, (s) => billingRepo.claimAccountForTrial(s, platform, "page-123"))).toBe(false);
      // and a workspace that has it can't start a trial
      const third = await signUp(h.app);
      await makeAccount(h.db.db, third.ownWorkspace, platform, { externalId: "page-123" });
      const res = await third.agent.post("/v1/billing/checkout", { plan: "growth", cycle: "month", trial: true });
      expect(res.statusCode).toBe(409);
      expect(err(res.body)).toMatchObject({ fields: { trial: "page" } });
    });
  });

  describe("plans, limits, top-ups", () => {
    /** An active (paid) Starter owner. */
    async function starterOwner() {
      const me = await signUp(h.app);
      const { pay } = await subscribe(me.agent, { plan: "starter", trial: false, card: card() });
      expect(pay!.statusCode).toBe(200);
      await me.agent.post("/v1/onboarding/finish", onboarding());
      return me;
    }

    it("Starter shows Growth features locked: Autopilot, campaigns, trend check, learning are refused with the upgrade sentence", async () => {
      const me = await starterOwner();
      const w = WorkspaceSchema.parse((await me.agent.get("/v1/workspace")).json());
      expect(w.access).toMatchObject({ state: "active", gates: [] });
      const platform = registry.enabled()[0].id;
      const auto = await me.agent.put(`/v1/workspace/modes/${platform}`, { mode: "autopilot" });
      expect(auto.statusCode).toBe(402);
      expect(err(auto.body)).toMatchObject({ fields: { gate: "autopilot" } });
      expect(err(auto.body).message).toMatch(/Autopilot is part of Growth/);
      expect((await me.agent.put(`/v1/workspace/modes/${platform}`, { mode: "approval" })).statusCode).toBe(200);
      const camp = await me.agent.post("/v1/campaigns/propose", { type: "Sale", name: "Spring", goal: "Sell", start: "2026-04-20", end: "2026-04-25", productIds: [], platforms: [platform] });
      expect([402, 422]).toContain(camp.statusCode);
      if (camp.statusCode === 402) expect(err(camp.body).fields).toEqual({ gate: "campaigns" });
      expect((await me.agent.post("/v1/analytics/learn")).statusCode).toBe(402);
    });

    it("at 100%: upgrade (pro-rata now, new limits at once), a top-up (plan credits first; the rest carries over), and the reset", async () => {
      const t0 = h.clock.now().getTime();
      const me = await starterOwner();
      let v = await view(me.agent);
      const starter = v.plans.find((p) => p.id === "starter")!;
      const growth = v.plans.find((p) => p.id === "growth")!;
      await me.agent.post("/v1/billing/dev/posts", { count: Math.min(50, starter.posts - v.posts.used) });
      v = await view(me.agent);
      expect(v.posts.left).toBe(0);
      expect((await me.agent.post("/v1/posts", { start: "blank" })).statusCode).toBe(402);
      // a top-up: one-time charge, 10 more posts at once
      const top = await me.agent.post("/v1/billing/topups", { pack: "posts-10" });
      expect(top.json()).toEqual({ posts: 10, charged: 5 });
      v = await view(me.agent);
      expect(v.posts).toMatchObject({ topup: 10, left: 10 });
      expect(v.invoices[0]).toMatchObject({ kind: "topup", amount: 5, status: "paid" });
      await me.agent.post("/v1/billing/dev/posts", { count: 4 });
      v = await view(me.agent);
      expect(v.posts).toMatchObject({ fromTopup: 4, left: 6 });
      // the period ends: 4 top-up posts were used (plan credits first), 6 carry over; the plan's posts reset
      const end = (await sub(me.ownWorkspace))!.currentPeriodEnd!.getTime();
      at(end + 60_000);
      await sweep(deps());
      v = await view(me.agent);
      expect(v.posts).toMatchObject({ used: 0, plan: starter.posts, topup: 6, left: starter.posts + 6 });
      // upgrade: charged the difference for the rest of the period, Growth's limits and features at once
      at(end + days(10));
      const up = await me.agent.post("/v1/billing/plan", { plan: "growth", cycle: "month" });
      expect(up.statusCode).toBe(200);
      expect(up.json().starts).toBe("now");
      expect(up.json().charged).toBeGreaterThan(0);
      expect(up.json().charged).toBeLessThan(growth.month - starter.month);
      v = await view(me.agent);
      expect(v.currentPlan).toBe("growth");
      expect(v.posts.plan).toBe(growth.posts);
      expect(v.invoices[0]).toMatchObject({ kind: "proration", status: "paid" });
      const w = WorkspaceSchema.parse((await me.agent.get("/v1/workspace")).json());
      expect(w.access!.gates).toContain("autopilot");
      // a downgrade waits for the period's end; Autopilot goes back to Approval mode then
      const platform = registry.enabled()[0].id;
      expect((await me.agent.put(`/v1/workspace/modes/${platform}`, { mode: "autopilot" })).statusCode).toBe(200);
      const down = await me.agent.post("/v1/billing/plan", { plan: "starter", cycle: "month" });
      expect(down.json()).toMatchObject({ charged: 0 });
      expect(down.json().starts).not.toBe("now");
      v = await view(me.agent);
      expect(v.pendingPlan).toMatchObject({ plan: "starter" });
      expect(v.currentPlan).toBe("growth");
      at((await sub(me.ownWorkspace))!.currentPeriodEnd!.getTime() + 60_000);
      await sweep(deps());
      v = await view(me.agent);
      expect(v.currentPlan).toBe("starter");
      const modes = await withWorkspace(h.db.db, me.ownWorkspace, (s) => workspacesRepo.modes(s));
      expect(modes[platform]).toBe("approval");
      expect((await billingNotes(me.ownWorkspace)).some((t) => /Autopilot/.test(t))).toBe(true);
      at(t0);
    });

    it("(AD2) after a plan's price is edited: a scheduled change taken back keeps the old price, a new cycle pays today's", async () => {
      const t0 = h.clock.now().getTime();
      const me = await signUp(h.app);
      await subscribe(me.agent, { trial: false });
      const g = planData.find((p) => p.id === "growth")!;
      const change = (body: object) => me.agent.post("/v1/billing/plan", body);
      try {
        await withSystem(h.db.db, (s) => adminBusinessRepo.editPlan(s, "growth", { ...cleanPlanEdit(g), month: 59, year: 590 }, "USD", h.clock.now()));
        expect(await view(me.agent)).toMatchObject({ price: 49, nextCharge: { amount: 49 } });
        expect((await change({ plan: "starter", cycle: "month" })).statusCode).toBe(200);
        expect(await view(me.agent)).toMatchObject({ pendingPlan: { plan: "starter" }, nextCharge: { amount: 19 } });
        expect((await change({ plan: "growth", cycle: "month" })).statusCode).toBe(200);
        expect(await view(me.agent)).toMatchObject({ pendingPlan: null, price: 49, nextCharge: { amount: 49 } });
        // the renewal charges the old price; paying yearly from now on is a new choice, at today's price
        at((await sub(me.ownWorkspace))!.currentPeriodEnd!.getTime() + 60_000);
        await sweep(deps(), me.ownWorkspace);
        expect((await view(me.agent)).invoices[0]).toMatchObject({ amount: 49, status: "paid" });
        expect((await change({ plan: "growth", cycle: "year" })).statusCode).toBe(200);
        expect(await view(me.agent)).toMatchObject({ pendingPlan: null, price: 590, nextCharge: { amount: 590 } });
      } finally {
        await withSystem(h.db.db, (s) => adminBusinessRepo.resetPlan(s, "growth"));
        at(t0);
      }
    });

    it("the trial ending on Starter turns Autopilot off (Approval mode) with a notice", async () => {
      const t0 = h.clock.now().getTime();
      const me = await trialOwner({ plan: "starter", card: card() });
      await me.agent.post("/v1/onboarding/finish", onboarding());
      const platform = registry.enabled()[0].id;
      expect((await me.agent.put(`/v1/workspace/modes/${platform}`, { mode: "autopilot" })).statusCode).toBe(200);
      at((await sub(me.ownWorkspace))!.trialEndsAt!.getTime() + 60_000);
      await sweep(deps());
      expect((await view(me.agent)).state).toBe("active");
      expect((await withWorkspace(h.db.db, me.ownWorkspace, (s) => workspacesRepo.modes(s)))[platform]).toBe("approval");
      at(t0);
    });

    it("start the plan now during the trial (charged at once, the trial's limits end)", async () => {
      const me = await trialOwner({ card: card() });
      const v = BillingViewSchema.parse((await me.agent.post("/v1/billing/start-now")).json());
      expect(v.state).toBe("active");
      expect(v.trial).toBeNull();
      expect(v.invoices[0]).toMatchObject({ status: "paid", kind: "subscription" });
      expect(v.posts.plan).toBe(v.plans.find((p) => p.id === "growth")!.posts);
    });
  });

  describe("webhooks", () => {
    it("checks the signature, applies an event once, and ignores unknown workspaces", async () => {
      const me = await trialOwner({ card: card() });
      const s0 = (await sub(me.ownWorkspace))!;
      const tx = { id: `txn_${randomUUID()}`, subscriptionId: s0.providerSubscriptionId, customerId: s0.providerCustomerId!, amount: 5, currency: "USD", kind: "topup", status: "paid", at: h.clock.now().toISOString(), description: "10 extra posts", custom: { workspaceId: me.ownWorkspace, pack: "posts-10" } };
      const ev = { id: `evt_${randomUUID()}`, type: "payment.succeeded", at: tx.at, transaction: tx } as const;
      const { raw, headers } = h.billing!.signed(ev as never);
      const post = (body: string, hd: Record<string, string>, path = "/v1/webhooks/billing/fake") => h.app.inject({ method: "POST", url: path, headers: hd, payload: body });
      // forged (another secret), changed body, missing header: refused
      expect((await post(raw, h.billing!.signed(ev as never, "another-secret-0123456789").headers)).statusCode).toBe(403);
      expect((await post(raw.replace("10 extra", "99 extra"), headers)).statusCode).toBe(403);
      expect((await post(raw, { "content-type": "application/json" })).statusCode).toBe(403);
      expect((await post(raw, headers, "/v1/webhooks/billing/paddle")).statusCode).toBe(404);
      // once: the second delivery is a duplicate and adds nothing
      const first = await post(raw, headers);
      expect(first.statusCode).toBe(200);
      expect(first.json()).toEqual({ ok: true });
      const second = await post(raw, headers);
      expect(second.json()).toEqual({ ok: true, duplicate: true });
      const v = await view(me.agent);
      expect(v.posts.topup).toBe(10);
      expect(v.invoices.filter((i) => i.kind === "topup")).toHaveLength(1);
      // an event for a workspace that doesn't exist is acknowledged and ignored
      const ghost = { ...ev, id: `evt_${randomUUID()}`, transaction: { ...tx, id: `txn_${randomUUID()}`, custom: { workspaceId: randomUUID() } } };
      const g = h.billing!.signed(ghost as never);
      expect((await post(g.raw, g.headers)).statusCode).toBe(200);
      void BILLING_SECRET;
    });
  });

  describe("fix round 1 (after the browser test)", () => {
    const dayMs = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);

    it("(1) plan rows made before a plan change follow the shared plan data after the sync (/v1/public/plans and /start's list)", async () => {
      await h.db.db.execute(sql`update plans set features = '["{enabledPlatforms}", "Weekly research", "Best-time scheduling", "Client approval links"]'::jsonb, gates = '[]'::jsonb`);
      const stale = PlansOutSchema.parse((await new Agent(h.app).get("/v1/public/plans")).json());
      expect(stale.plans[0].features).toContain("Client approval links"); // the API reads the table
      await h.db.db.transaction((tx) => syncPlans(tx));
      const pub = PlansOutSchema.parse((await new Agent(h.app).get("/v1/public/plans")).json());
      expect(pub.plans.map((p) => p.id)).toEqual(planData.map((p) => p.id));
      for (const p of planData) {
        const got = pub.plans.find((x) => x.id === p.id)!;
        expect(got).toMatchObject({ name: p.name, month: p.month, year: p.year, posts: p.posts, workspaces: p.workspaces, seats: p.seats, gates: [...p.gates] });
        expect(got.features).toEqual(p.features.map((f) => fillRegistryText(f)));
      }
      expect(JSON.stringify(pub.plans)).not.toMatch(/Client approval links|Best-time scheduling/);
      // the plan page after sign-up (/start) lists the same plans
      const me = await signUp(h.app);
      const v = await view(me.agent);
      expect(v.plans.map((p) => p.features)).toEqual(pub.plans.map((p) => p.features));
    });

    it("(3) an active paid plan shows its next charge on the renewal day, also for an older row; a cancelled one shows none", async () => {
      const me = await signUp(h.app);
      expect((await subscribe(me.agent, { plan: "starter", trial: false, card: card() })).pay!.statusCode).toBe(200);
      await me.agent.post("/v1/onboarding/finish", onboarding());
      let v = await view(me.agent);
      const starter = v.plans.find((p) => p.id === "starter")!;
      expect(v.state).toBe("active");
      expect(v.nextCharge).toEqual({ on: v.billing.renewsOn, amount: starter.month });
      // a row from before B11a: no period start, a period end long past
      await withWorkspace(h.db.db, me.ownWorkspace, (s) => billingRepo.update(s, { currentPeriodStart: null, currentPeriodEnd: new Date(h.clock.now().getTime() - days(230)) }));
      v = await view(me.agent);
      expect(v.state).toBe("active");
      expect(v.nextCharge).not.toBeNull();
      expect(v.nextCharge!.on).toBe(v.billing.renewsOn);
      expect(v.nextCharge!.amount).toBe(starter.month);
      expect(dayMs(h.clock.now().toISOString().slice(0, 10), v.billing.renewsOn)).toBeGreaterThanOrEqual(0);
      expect(dayMs(h.clock.now().toISOString().slice(0, 10), v.billing.renewsOn)).toBeLessThanOrEqual(32);
      // cancelled: it ends, nothing more is charged
      v = BillingViewSchema.parse((await me.agent.post("/v1/billing/cancel")).json());
      expect(v.billing.cancelAt).toBeTruthy();
      expect(v.nextCharge).toBeNull();
    });

    it("(4) read-only lasts 30 days from the end of access, also when the test tools jump past it; (5) its notice opens Resubscribe", async () => {
      const me = await trialOwner({ card: card() });
      await me.agent.post("/v1/onboarding/finish", onboarding());
      await me.agent.post("/v1/billing/cancel");
      // 20 days on: the trial ended 6 days ago
      let v = BillingViewSchema.parse((await me.agent.post("/v1/billing/dev/advance", { days: 20 })).json());
      expect(v.state).toBe("read_only");
      expect(v.nextCharge).toBeNull();
      expect(v.billing.cancelAt).toBeTruthy();
      expect(dayMs(v.billing.cancelAt!, v.readOnlyUntil!)).toBe(30);
      const s1 = (await sub(me.ownWorkspace))!;
      expect(s1.readOnlyUntil!.getTime() - s1.readOnlyAt!.getTime()).toBe(days(30));
      expect(Math.abs(s1.readOnlyAt!.getTime() - (h.clock.now().getTime() - days(6)))).toBeLessThan(days(1));
      // another week: both move together
      v = BillingViewSchema.parse((await me.agent.post("/v1/billing/dev/advance", { days: 7 })).json());
      expect(dayMs(v.billing.cancelAt!, v.readOnlyUntil!)).toBe(30);
      // the notice says the same day and its button opens the Resubscribe dialog
      const notes = await withWorkspace(h.db.db, me.ownWorkspace, (s) => s.tx.select().from(schema.notifications).where(eq(schema.notifications.workspaceId, me.ownWorkspace)));
      const ended = notes.filter((n) => n.kind === "billing" && /read-only until/.test(n.text));
      expect(ended).toHaveLength(1);
      expect(ended[0].link).toBe("/app/billing?resubscribe=1");
    });
  });

  describe("development test tools", () => {
    it("moves this workspace's billing days forward (others untouched) and runs the sweep", async () => {
      const me = await trialOwner({ card: card() });
      const other = await trialOwner({ card: card() });
      const v = BillingViewSchema.parse((await me.agent.post("/v1/billing/dev/advance", { days: 11.5 })).json());
      expect(v.trial!.daysLeft).toBeLessThanOrEqual(3);
      expect((await billingNotes(me.ownWorkspace)).some((t) => /in 3 days/.test(t))).toBe(true);
      expect((await view(other.agent)).trial!.daysLeft).toBe(14);
      const after = BillingViewSchema.parse((await me.agent.post("/v1/billing/dev/advance", { days: 3 })).json());
      expect(after.state).toBe("active");
      expect(after.invoices).toHaveLength(1);
    });
  });
});

/** A complete onboarding draft (the onboarding routes refuse anything less). */
function onboarding() {
  return {
    step: 6, starterId: "fashion", name: "Test Shop", city: "Leeds", country: "United Kingdom", captions: ["en"], special: [], who: "Everyone",
    ages: [], buyers: [], palette: [{ hex: "#C2477A", role: "primary" }], suggested: [], logoAuto: false, tone: "Friendly", products: [], accounts: {}, telegram: false, modes: {},
  };
}

