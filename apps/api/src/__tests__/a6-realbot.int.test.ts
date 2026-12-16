/* A6 real-bot test fixes through the API (TEST_INFRA=1, FakeLlm, the fake Bot API):
   1. code searches every post the member can see for the message's words, so a post far beyond the nearest 8 reaches
      the agent; a miss is said honestly (the closest posts and the calendar), never "it isn't in your plan";
   2. "which posts are coming up?" is a list code writes (title · time · status) with a count;
   3. after Undo / Keep / No the tapped message keeps what happened in the chat;
   4. unlinking in the app tells the chat;
   5. a chat Telegram doesn't know ("chat not found") loses its link once instead of failing every notice. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { notificationsRepo, withWorkspace } from "@contentbee/db";
import { makePost } from "@contentbee/db/testing";
import { ContentItemSchema, TelegramLinkCodeSchema, TelegramStatusSchema } from "@contentbee/shared/contract";
import type { InlineButton } from "@contentbee/telegram";
import { resetLinkTries } from "../telegram/handle";
import { resetChatLimits } from "../telegram/chat";
import { Agent, makeHarness, signUp, teamWorkspace, TG_SECRET, type Harness, type Role } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";
const TOMORROW = "2026-04-07T18:00";

describe.skipIf(!run)("A6 real-bot test fixes", () => {
  let h: Harness;
  let people: Record<Role, Awaited<ReturnType<typeof signUp>>>;
  let updateId = 120_000;
  let tgUser = 121_000;
  beforeAll(async () => {
    h = await makeHarness({ ai: true, telegram: true });
    people = { owner: await signUp(h.app), editor: await signUp(h.app), approver: await signUp(h.app), viewer: await signUp(h.app) };
  });
  afterAll(async () => {
    await h?.close();
  });

  async function team() {
    resetLinkTries();
    resetChatLimits();
    const t = await teamWorkspace(h.db.db, people, { planId: "growth", timezone: "UTC" });
    const as = (role: Role) => {
      const a = new Agent(h.app);
      a.cookies = new Map(people[role].agent.cookies);
      a.workspace = t.ws.id;
      return a;
    };
    const base = (tgUser += 10);
    const chat = { owner: base + 1, editor: base + 2, approver: base + 3, viewer: base + 4 } as Record<Role, number>;
    return { ...t, as, chat };
  }
  type Team = Awaited<ReturnType<typeof team>>;

  const webhook = (body: unknown) => h.app.inject({ method: "POST", url: "/v1/webhooks/telegram", headers: { "x-telegram-bot-api-secret-token": TG_SECRET }, payload: body as object });
  const say = (t: Team, role: Role, text: string) => webhook({ update_id: updateId++, message: { message_id: updateId, chat: { id: t.chat[role], type: "private" }, from: { id: t.chat[role], first_name: "T" }, text } });
  const sent = (t: Team, role: Role) => h.tg.to(t.chat[role]);
  const lastText = (t: Team, role: Role) => sent(t, role).at(-1)?.text ?? "";
  const buttons = (t: Team, role: Role) => (sent(t, role).at(-1)?.buttons ?? []).flat().map((b) => b.text);
  async function link(t: Team, role: Role) {
    const code = TelegramLinkCodeSchema.parse((await t.as(role).post("/v1/telegram/link-code")).json());
    await say(t, role, `/start ${code.code}`);
    expect(sent(t, role).map((m) => m.text).join("\n")).toMatch(/Linked to/);
  }
  /** Taps a button; returns the toast and the tapped message's Telegram id. */
  async function tap(t: Team, role: Role, label: string | RegExp) {
    for (const m of [...sent(t, role)].reverse()) {
      const b = (m.buttons ?? []).flat().find((x): x is Extract<InlineButton, { callback_data: string }> => "callback_data" in x && (typeof label === "string" ? x.text === label : label.test(x.text)));
      if (!b) continue;
      const id = `cb${updateId}`;
      await webhook({ update_id: updateId++, callback_query: { id, from: { id: t.chat[role] }, message: { message_id: m.messageId, chat: { id: t.chat[role], type: "private" } }, data: b.callback_data } });
      return { toast: h.tg.answers.find((x) => x.id === id)?.text ?? "", messageId: m.messageId };
    }
    throw new Error(`no button ${label}`);
  }
  const editedText = (messageId: number) => h.tg.edited.filter((e) => e.messageId === messageId).at(-1)?.text ?? "";
  const post = async (t: Team, id: string) => ContentItemSchema.parse((await t.as("owner").get(`/v1/posts/${id}`)).json());
  async function reviewPost(t: Team, title = "Linen Shirt in the sun", caption = "Fresh linen for warm days. Light, breathable and easy to wear all summer long. Made to last.") {
    const a = t.as("editor");
    const made = ContentItemSchema.parse((await a.post("/v1/posts", { start: "blank" })).json());
    const versions = { facebook: { captions: { en: caption }, hashtags: [], ratio: "4:5" }, instagram: { captions: { en: caption }, hashtags: [], ratio: "4:5" } };
    const body = { title, platforms: ["facebook", "instagram"], versions, scheduledAt: TOMORROW };
    expect((await a.put(`/v1/posts/${made.id}`, body)).statusCode).toBe(200);
    const res = await a.post(`/v1/posts/${made.id}/submit`, body);
    expect(res.statusCode, res.body).toBe(200);
    return ContentItemSchema.parse(res.json());
  }
  /** 10 posts over the next days, then the thank-you post two weeks out (beyond the 8 the agent saw before). */
  async function busyPlan(t: Team) {
    for (let i = 0; i < 10; i++) {
      await makePost(h.db.db, t.ws.id, "draft", { title: `Styling tip ${i + 1}`, pillar: "Styling", scheduledAt: new Date(Date.UTC(2026, 3, 7 + i, 12)), platforms: ["facebook"] });
    }
    return makePost(h.db.db, t.ws.id, "review", { title: "Thank you for a wonderful season", pillar: "Community", scheduledAt: new Date("2026-04-19T18:00:00Z"), platforms: ["instagram"] });
  }

  describe("1. the post a message names, among every visible post", () => {
    it("with more than 8 posts, 'move the thank-you post to 9 pm' finds the far one, confirms and moves it", async () => {
      const t = await team();
      await link(t, "owner");
      const thanks = await busyPlan(t);
      await say(t, "owner", "move the thank-you post to 9 pm");
      expect(lastText(t, "owner")).toMatch(/Do you mean “Thank you for a wonderful season”/);
      expect(lastText(t, "owner")).not.toMatch(/can't find|not in your plan/i);
      await tap(t, "owner", "✅ Yes, do it");
      expect((await post(t, thanks.id)).scheduledAt).toBe("2026-04-19T21:00");
    });

    it("a post no visible post matches: the closest posts and the calendar, nothing moves, never 'not in your plan'", async () => {
      const t = await team();
      await link(t, "owner");
      const thanks = await busyPlan(t);
      await say(t, "owner", "move the giveaway post to 9 pm");
      expect(lastText(t, "owner")).toMatch(/^I couldn't match that to one post\. Here are the closest:/);
      expect(lastText(t, "owner")).toMatch(/\/app\/calendar/);
      expect(buttons(t, "owner").some((b) => /Styling tip 1 ·/.test(b))).toBe(true);
      expect((await post(t, thanks.id)).scheduledAt).toBe("2026-04-19T18:00");
    });

    it("a model reply that says a post isn't in the plan never goes out: code says what it checked", async () => {
      const t = await team();
      await link(t, "owner");
      await busyPlan(t);
      await say(t, "owner", "is the giveaway not in my plan?");
      const text = lastText(t, "owner");
      expect(text).not.toMatch(/can't find|isn't in your plan/i);
      expect(text).toMatch(/I looked through your 11 planned posts and none mentions “giveaway”\. The next ones:\n• “Styling tip 1” · .* · draft/);
    });
  });

  describe("2. lists of posts are written by code", () => {
    it("'which posts are coming up?' lists title · time · status with a count", async () => {
      const t = await team();
      await link(t, "owner");
      await busyPlan(t);
      await say(t, "owner", "which posts are coming up?");
      const text = lastText(t, "owner");
      expect(text).toMatch(/^Coming up \(the next 8 of 11\):\n• “Styling tip 1” · .+ · draft\n/);
      expect(text.split("\n").filter((l) => l.startsWith("• "))).toHaveLength(8);
      expect(text).not.toMatch(/\bP\d\b|sales|I'll/);
      await say(t, "owner", "which posts are waiting for approval?");
      expect(lastText(t, "owner")).toMatch(/^Waiting for approval \(1\):\n• “Thank you for a wonderful season” · .+ · waiting for approval/);
    });

    it("a free reply's posts show their status too", async () => {
      const t = await team();
      await link(t, "owner");
      await reviewPost(t);
      await say(t, "owner", "tell me about my posts");
      expect(lastText(t, "owner")).toMatch(/Your posts:\n• “Linen Shirt in the sun” · .+ · waiting for approval/);
    });
  });

  describe("3. a tapped message keeps what happened", () => {
    it("Undo, Keep and No edit the message with the result", async () => {
      const t = await team();
      await link(t, "owner");
      const p = await reviewPost(t);
      await say(t, "owner", "make it shorter");
      const undo = await tap(t, "owner", "↩️ Undo");
      expect((await post(t, p.id)).captions.en).toBe(p.captions.en);
      expect(editedText(undo.messageId)).toMatch(/Quality \d+\/100|Needs a person/);
      expect(editedText(undo.messageId)).toMatch(/\n\n↩️ Undone: back to the earlier version$/);
      expect(h.tg.edited.find((e) => e.messageId === undo.messageId)?.buttons).toEqual([]);

      await say(t, "owner", "post it at 9 pm");
      expect(lastText(t, "owner")).toMatch(/Moved/);
      const keep = await tap(t, "owner", /^↩️ Keep/);
      expect((await post(t, p.id)).scheduledAt).toBe(TOMORROW);
      expect(keep.toast).toMatch(/^🕒 Kept /);
      expect(editedText(keep.messageId)).toMatch(/^🕒 Moved “Linen Shirt in the sun” to .+\n\n🕒 Kept .*18:00/);

      const other = await makePost(h.db.db, t.ws.id, "draft", { title: "Behind the scenes", scheduledAt: new Date("2026-04-09T12:00:00Z"), platforms: ["facebook"] });
      await say(t, "owner", "move behind the scenes to 8 pm");
      const no = await tap(t, "owner", "✖️ No");
      expect(editedText(no.messageId)).toMatch(/^Do you mean “Behind the scenes”.*\n\n✖️ Cancelled\. Nothing changed\.$/s);
      expect((await post(t, other.id)).scheduledAt).toBe("2026-04-09T12:00");
      // the app's chat log shows the same result on the message
      const log = (await t.as("owner").get("/v1/telegram/messages")).json() as { text: string; done?: { text: string } }[];
      expect(log.filter((m) => m.done).map((m) => m.done!.text)).toEqual(expect.arrayContaining(["↩️ Undone: back to the earlier version", "✖️ Cancelled. Nothing changed."]));
    });
  });

  describe("4./5. links that end", () => {
    it("unlinking in the app tells the chat (and never fails the unlink)", async () => {
      const t = await team();
      await link(t, "editor");
      expect((await t.as("editor").del(`/v1/members/${t.members.editor}/telegram`)).statusCode).toBe(200);
      expect(lastText(t, "editor")).toBe(`🔌 This chat is no longer linked to ${t.ws.name}. Posts won't come here any more. To link it again, open ContentBee → Telegram.`);
      // a chat the bot can't reach doesn't stop the unlink
      await link(t, "approver");
      h.tg.failNext(400, "Bad Request: chat not found");
      expect((await t.as("approver").del(`/v1/members/${t.members.approver}/telegram`)).statusCode).toBe(200);
      expect(TelegramStatusSchema.parse((await t.as("approver").get("/v1/telegram/status")).json()).linked).toBe(false);
    });

    it("'chat not found' ends the link once: no more sends to it, one in-app notice", async () => {
      const t = await team();
      await link(t, "approver");
      h.tg.failNext(400, "Bad Request: chat not found");
      await reviewPost(t, "First");
      expect(TelegramStatusSchema.parse((await t.as("approver").get("/v1/telegram/status")).json()).linked).toBe(false);
      const before = sent(t, "approver").length;
      await reviewPost(t, "Second");
      expect(sent(t, "approver")).toHaveLength(before);
      const notes = (await withWorkspace(h.db.db, t.ws.id, (s) => notificationsRepo.list(s, 10, t.members.approver))).filter((n) => n.kind === "telegram_stopped");
      expect(notes).toHaveLength(1);
    });
  });
});
