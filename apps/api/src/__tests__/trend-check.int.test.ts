/* (R3) The trend check through the API and the worker's weekly tick (TEST_INFRA=1), FakeLlm and the fake Telegram Bot
   API: "Check now" (editor up) starts the window's check; a strong fresh trend makes ONE extra post that waits for
   approval in the app and on Telegram (the card says it is the trend check's extra post), even with the platform on
   Autopilot; a second "Check now" or the tick in the same window makes none; the switch (Settings, manage) turns it off
   and "Check now" then refuses; no signals means no extra post; the Research report and GET /v1/trends show the last
   check; AI off answers with the code-only check right away. Never real Telegram, never a platform page. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runQueued, weeklyTick } from "@contentbee/ai";
import { uuidv7 } from "@contentbee/config";
import { auditRepo, postsRepo, trendsRepo, withSystem, withWorkspace } from "@contentbee/db";
import { makeAccount, makeProduct } from "@contentbee/db/testing";
import { workspacePlatformModes } from "@contentbee/db/schema";
import { AiJobSchema, ResearchReportSchema, TelegramLinkCodeSchema, TrendStatusSchema } from "@contentbee/shared/contract";
import { trendCheckTexts } from "@contentbee/shared/rules/trend-check";
import { Agent, makeHarness, signUp, teamWorkspace, TG_SECRET, type Harness, type Role } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";

describe.skipIf(!run)("(R3) the trend check through the API", () => {
  let h: Harness;
  let off: Harness;
  let who: Record<Role, Awaited<ReturnType<typeof signUp>>>;
  let whoOff: Record<Role, Awaited<ReturnType<typeof signUp>>>;
  let updateId = 1;
  let tgUser = 9100;
  beforeAll(async () => {
    h = await makeHarness({ ai: true, telegram: true });
    off = await makeHarness();
    who = { owner: await signUp(h.app), editor: await signUp(h.app), approver: await signUp(h.app), viewer: await signUp(h.app) };
    whoOff = { owner: await signUp(off.app), editor: await signUp(off.app), approver: await signUp(off.app), viewer: await signUp(off.app) };
  });
  afterAll(async () => {
    await h?.close();
    await off?.close();
  });

  async function team(hh: Harness, people: typeof who, o: { signals?: boolean; autopilot?: boolean } = {}) {
    const t = await teamWorkspace(hh.db.db, people, { planId: "growth", timezone: "UTC", weekStart: "monday", about: "Light cotton clothes for women." });
    for (const name of ["Cotton Tunic", "Wool Scarf"]) await makeProduct(hh.db.db, t.ws.id, { name, stock: 5 });
    await makeAccount(hh.db.db, t.ws.id, "instagram");
    if (o.autopilot) await withSystem(hh.db.db, (s) => s.tx.insert(workspacePlatformModes).values({ workspaceId: t.ws.id, platform: "instagram", mode: "autopilot" }));
    if (o.signals !== false) {
      const readAt = new Date(hh.clock.now().getTime() - 2 * 3600_000);
      const page = (target: string, kind: string, formats: string[]) => {
        const jobId = uuidv7();
        return formats.map((format, i) => ({ jobId, platform: "instagram", kind, target, url: `https://www.instagram.com/p/${target}${i}/`, format, likes: 300, comments: 4, views: null, snippet: "", hook: "", hashtags: [], sound: null, postedAt: null, readAt }));
      };
      await withWorkspace(hh.db.db, t.ws.id, (s) => trendsRepo.addSignals(s, [...page("cotton", "hashtag", ["reel", "reel", "reel", "image"]), ...page("explore", "explore", ["reel", "reel", "reel", "carousel"])]));
    }
    const as = (role: Role) => {
      const a = new Agent(hh.app);
      a.cookies = new Map(people[role].agent.cookies);
      a.workspace = t.ws.id;
      return a;
    };
    return { ...t, as, chat: (tgUser += 10) + 1 };
  }
  type Team = Awaited<ReturnType<typeof team>>;
  const webhook = (body: unknown) => h.app.inject({ method: "POST", url: "/v1/webhooks/telegram", headers: { "x-telegram-bot-api-secret-token": TG_SECRET }, payload: body as object });
  async function linkOwner(t: Team) {
    const c = TelegramLinkCodeSchema.parse((await t.as("owner").post("/v1/telegram/link-code")).json());
    await webhook({ update_id: updateId++, message: { message_id: updateId, chat: { id: t.chat, type: "private" }, from: { id: t.chat, first_name: "O" }, text: `/start ${c.code}` } });
  }
  const extra = async (hh: Harness, ws: string) => (await withWorkspace(hh.db.db, ws, (s) => postsRepo.list(s))).filter((p) => (p.plan as { trend?: unknown } | null)?.trend);
  const drain = async () => {
    for (let i = 0; i < 4; i++) await runQueued(h.ai!, h.ai!.memQueue.drain());
  };

  it("Check now: one extra post waiting for approval (app + Telegram card), even on Autopilot; a repeat makes none", async () => {
    const t = await team(h, who, { autopilot: true });
    await linkOwner(t);
    expect((await t.as("viewer").post("/v1/trends/check")).statusCode).toBe(403);
    const res = await t.as("editor").post("/v1/trends/check");
    expect(res.statusCode, res.body).toBe(202);
    const job = AiJobSchema.parse(res.json());
    expect(job.task).toBe("trend.check");
    await drain();
    expect(AiJobSchema.parse((await t.as("editor").get(`/v1/ai/jobs/${job.id}`)).json()).status).toBe("done");
    const posts = await extra(h, t.ws.id);
    expect(posts).toHaveLength(1);
    const [p] = posts;
    expect(p.status).toBe("review");
    expect(p.versions.map((v) => v.platform)).toEqual(["instagram"]);
    // the approval card on Telegram, marked as the trend check's extra post
    const cards = h.tg.to(t.chat).filter((m) => m.text.includes("📈"));
    expect(cards).toHaveLength(1);
    expect(cards[0].text).toContain("Extra post from the trend check");
    expect(cards[0].text).toContain("You approve it first");
    // a second Check now (same window): the window's check, no second post, no second card
    const again = AiJobSchema.parse((await t.as("owner").post("/v1/trends/check")).json());
    await drain();
    void again;
    expect(await extra(h, t.ws.id)).toHaveLength(1);
    expect(h.tg.to(t.chat).filter((m) => m.text.includes("📈"))).toHaveLength(1);
    // the worker's tick in the same window: nothing new either
    await weeklyTick({ ai: h.ai, db: h.db.db, systemDb: h.db.db, clock: h.clock, notifier: h.bot, autorun: true });
    await drain();
    expect(await extra(h, t.ws.id)).toHaveLength(1);
    // the last check shows on the Research page and in Settings
    const st = TrendStatusSchema.parse((await t.as("viewer").get("/v1/trends")).json());
    expect(st.check).toMatchObject({ on: true, last: { outcome: "suggested", postId: p.id } });
    const report = ResearchReportSchema.parse((await t.as("viewer").get("/v1/research")).json());
    expect(report.trendCheck?.last?.postId).toBe(p.id);
    // audited
    expect((await withWorkspace(h.db.db, t.ws.id, (s) => auditRepo.list(s))).filter((a) => a.action === "trends.check")).toHaveLength(1);
  });

  it("the switch: off in Settings (manage only) means no check; Check now refuses", async () => {
    const t = await team(h, who);
    expect((await t.as("editor").put("/v1/trends", { checkOn: false })).statusCode).toBe(403);
    const saved = await t.as("owner").put("/v1/trends", { checkOn: false });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(TrendStatusSchema.parse(saved.json()).check).toMatchObject({ on: false, next: null });
    const res = await t.as("editor").post("/v1/trends/check");
    expect(res.statusCode).toBe(422);
    expect(res.json().error.message).toBe(trendCheckTexts.off);
    await weeklyTick({ ai: h.ai, db: h.db.db, systemDb: h.db.db, clock: h.clock, notifier: h.bot, autorun: true });
    await drain();
    expect(await extra(h, t.ws.id)).toHaveLength(0);
    expect((await withWorkspace(h.db.db, t.ws.id, (s) => auditRepo.list(s))).some((a) => a.action === "trends.check_off")).toBe(true);
  });

  it("no signals: no extra post, and the check says why", async () => {
    const t = await team(h, who, { signals: false });
    const job = AiJobSchema.parse((await t.as("editor").post("/v1/trends/check")).json());
    await drain();
    expect(AiJobSchema.parse((await t.as("editor").get(`/v1/ai/jobs/${job.id}`)).json()).status).toBe("done");
    expect(await extra(h, t.ws.id)).toHaveLength(0);
    const st = TrendStatusSchema.parse((await t.as("viewer").get("/v1/trends")).json());
    expect(st.check.last).toMatchObject({ outcome: "none" });
    expect(st.check.last?.text).toBe("No platform signals were read this week, so there was nothing to check.");
  });

  it("AI off: the code-only check answers at once (a finished job) and its extra post waits for approval", async () => {
    const t = await team(off, whoOff);
    const res = await t.as("editor").post("/v1/trends/check");
    expect(res.statusCode, res.body).toBe(202);
    expect(AiJobSchema.parse(res.json()).status).toBe("done");
    const posts = await extra(off, t.ws.id);
    expect(posts).toHaveLength(1);
    expect(posts[0].status).toBe("review");
  });
});
