/* B9 on the real API with a fake Bot API: the webhook secret, update dedupe, linking by code (expired, reused, wrong,
   too many tries), unlinked chats, notices by role and alert setting, every button through the same services as the
   app (approve, reject with a reason, edit + typed change + undo, new image, change time, retry), repeated and
   simultaneous taps, roles on Telegram, unlinking in the app, a blocked bot, the chat log, the test message, and the
   daily and weekly reports. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { analyticsRepo, auditRepo, notificationsRepo, prefsRepo, publishingRepo, schema, withWorkspace } from "@contentbee/db";
import { rebuildAnalytics } from "@contentbee/engine";
import { makeAccount, makePost } from "@contentbee/db/testing";
import { mockControls } from "@contentbee/shared/platforms/mock/adapter";
import { ContentItemSchema, TelegramLinkCodeSchema, TelegramMessageSchema, TelegramStatusSchema } from "@contentbee/shared/contract";
import { registry } from "@contentbee/shared/platforms/registry";
import { reportsTick, type InlineButton } from "@contentbee/telegram";
import { eq } from "drizzle-orm";
import { uuidv7 } from "@contentbee/config";
import { resetLinkTries } from "../telegram/handle";
import { Agent, makeHarness, signUp, teamWorkspace, TG_BOT, TG_SECRET, type Harness, type Role } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";
const TOMORROW = "2026-04-07T18:00";
/** (LI1) A platform with its own way of writing. */
const OWN = registry.enabled().find((m) => m.writing)!;
const draft = (over: Record<string, unknown> = {}) => ({ title: "Spring hello", platforms: ["facebook", "instagram"], versions: {}, scheduledAt: TOMORROW, ...over });

describe.skipIf(!run)("Telegram bot (B9)", () => {
  let h: Harness;
  let people: Record<Role, Awaited<ReturnType<typeof signUp>>>;
  let updateId = 1;
  let tgUser = 7000;
  beforeAll(async () => {
    h = await makeHarness({ telegram: true });
    people = { owner: await signUp(h.app, { name: "Olive Owner" }), editor: await signUp(h.app, { name: "Ed Editor" }), approver: await signUp(h.app, { name: "Ann Approver" }), viewer: await signUp(h.app, { name: "Vic Viewer" }) };
  });
  afterAll(async () => h?.close());

  const team = async () => {
    const t = await teamWorkspace(h.db.db, people, { planId: "growth", timezone: "UTC" });
    const as = (role: Role) => {
      const a = new Agent(h.app);
      a.cookies = new Map(people[role].agent.cookies);
      a.workspace = t.ws.id;
      return a;
    };
    // each role gets its own Telegram user and private chat in this workspace
    const base = (tgUser += 10);
    const chat = { owner: base + 1, editor: base + 2, approver: base + 3, viewer: base + 4 } as Record<Role, number>;
    return { ...t, as, chat };
  };
  type Team = Awaited<ReturnType<typeof team>>;

  const webhook = (body: unknown, secret: string | null = TG_SECRET) =>
    h.app.inject({ method: "POST", url: "/v1/webhooks/telegram", headers: secret ? { "x-telegram-bot-api-secret-token": secret } : {}, payload: body as object });
  const say = (chatId: number, text: string, from = chatId) => webhook({ update_id: updateId++, message: { message_id: updateId, chat: { id: chatId, type: "private" }, from: { id: from, first_name: "T" }, text } });
  const audits = async (ws: string) => (await withWorkspace(h.db.db, ws, (s) => auditRepo.list(s))).map((e) => ({ what: (e.detail as { what: string }).what, via: e.via }));
  const lastText = (chatId: number) => h.tg.to(chatId).at(-1)?.text ?? "";

  async function link(t: Team, role: Role) {
    const c = await t.as(role).post("/v1/telegram/link-code");
    expect(c.statusCode, c.body).toBe(200);
    const code = TelegramLinkCodeSchema.parse(c.json());
    expect(code.bot).toBe(TG_BOT);
    expect(code.url).toBe(`https://t.me/${TG_BOT}?start=${code.code}`);
    expect((await say(t.chat[role], `/start ${code.code}`)).statusCode).toBe(200);
    expect(lastText(t.chat[role]) + h.tg.to(t.chat[role]).map((m) => m.text).join("\n")).toMatch(/Linked to/);
    return code.code;
  }

  /** The button with this label in the newest message to the chat that has it; taps it as `from`. */
  async function tap(chatId: number, label: string | RegExp, from = chatId) {
    const msgs = [...h.tg.to(chatId)].reverse();
    for (const m of msgs) {
      const b = (m.buttons ?? []).flat().find((x): x is Extract<InlineButton, { callback_data: string }> => "callback_data" in x && (typeof label === "string" ? x.text === label : label.test(x.text)));
      if (b) return tapData(chatId, m.messageId, b.callback_data, from);
    }
    throw new Error(`no button ${label} in chat ${chatId}`);
  }
  const answers: string[] = [];
  async function tapData(chatId: number, messageId: number, data: string, from = chatId) {
    const id = `cb${updateId}`;
    const res = await webhook({ update_id: updateId++, callback_query: { id, from: { id: from }, message: { message_id: messageId, chat: { id: chatId, type: "private" } }, data } });
    expect(res.statusCode).toBe(200);
    const a = h.tg.answers.find((x) => x.id === id)?.text ?? "";
    answers.push(a);
    return a;
  }
  /** Runs the worker's queue for this workspace only (other tests share the database). */
  const work = async (ws: string) => {
    const mine = h.engine.queue.published.filter((p) => p.ref.workspaceId === ws);
    h.engine.queue.published.length = 0;
    h.engine.queue.published.push(...mine);
    return h.engine.runAll(20, ws);
  };
  const buttonsOf = (chatId: number) => (h.tg.to(chatId).at(-1)?.buttons ?? []).flat().map((b) => b.text);

  /** `own`: the post also goes to a platform with its own way of writing, with this text of its own (LI1). */
  async function reviewPost(t: Team, caption = "Fresh linen for warm days.", own?: string) {
    const a = t.as("editor");
    const made = ContentItemSchema.parse((await a.post("/v1/posts", { start: "blank" })).json());
    const versions = { facebook: { captions: { en: caption }, hashtags: [], ratio: "4:5" }, instagram: { captions: { en: caption }, hashtags: [], ratio: "4:5" }, ...(own ? { [OWN.id]: { captions: { en: own }, hashtags: [], ratio: "4:5" } } : {}) };
    const body = draft({ versions, platforms: Object.keys(versions) });
    expect((await a.put(`/v1/posts/${made.id}`, body)).statusCode).toBe(200);
    const sent = await a.post(`/v1/posts/${made.id}/submit`, body);
    expect(sent.statusCode, sent.body).toBe(200);
    expect(sent.json().status).toBe("review");
    return ContentItemSchema.parse(sent.json());
  }
  const post = async (t: Team, id: string) => ContentItemSchema.parse((await t.as("owner").get(`/v1/posts/${id}`)).json());

  describe("the webhook", () => {
    it("refuses a missing or wrong secret and answers each update id once", async () => {
      expect((await webhook({ update_id: 1 }, null)).statusCode).toBe(403);
      expect((await webhook({ update_id: 1 }, "x".repeat(40))).statusCode).toBe(403);
      const u = { update_id: 900001, message: { message_id: 1, chat: { id: 5555, type: "private" }, from: { id: 5555 }, text: "hello" } };
      expect((await webhook(u)).json()).toEqual({ ok: true });
      expect((await webhook(u)).json()).toEqual({ ok: true, duplicate: true });
      expect(h.tg.to(5555)).toHaveLength(1); // the second delivery did nothing
    });

    it("an unlinked chat only gets the linking instructions; a group gets told to use a private chat", async () => {
      await say(5601, "approve everything");
      expect(lastText(5601)).toMatch(/send me the code/);
      await say(5601, "/start");
      expect(lastText(5601)).toMatch(/send me the code/);
      await webhook({ update_id: updateId++, message: { message_id: 2, chat: { id: -100, type: "group" }, from: { id: 5601 }, text: "hi" } });
      expect(lastText(-100)).toMatch(/private chat/);
    });

    it("without a bot configured, linking and the webhook answer that Telegram is off", async () => {
      const off = await makeHarness();
      try {
        const p = await signUp(off.app);
        expect((await p.agent.post("/v1/telegram/link-code")).statusCode).toBe(422);
        expect(TelegramStatusSchema.parse((await p.agent.get("/v1/telegram/status")).json())).toEqual({ linked: false, bot: null });
        expect((await off.app.inject({ method: "POST", url: "/v1/webhooks/telegram", headers: { "x-telegram-bot-api-secret-token": TG_SECRET }, payload: { update_id: 1 } })).statusCode).toBe(404);
      } finally {
        await off.close();
      }
    });
  });

  describe("linking by code", () => {
    it("links the member's chat once; a used, expired or wrong code fails; the app shows it linked", async () => {
      resetLinkTries();
      const t = await team();
      expect(TelegramStatusSchema.parse((await t.as("approver").get("/v1/telegram/status")).json())).toEqual({ linked: false, bot: TG_BOT });
      expect((await t.as("approver").get("/v1/telegram/messages")).json()).toEqual([]);
      const code = await link(t, "approver");
      expect(TelegramStatusSchema.parse((await t.as("approver").get("/v1/telegram/status")).json()).linked).toBe(true);
      const members = (await t.as("owner").get("/v1/members")).json() as { id: string; telegramLinked: boolean }[];
      expect(members.find((m) => m.id === t.members.approver)?.telegramLinked).toBe(true);
      expect(await audits(t.ws.id)).toContainEqual({ what: "Linked Telegram", via: "telegram" });

      // the same code again (another chat) does nothing
      await say(t.chat.viewer, code);
      expect(lastText(t.chat.viewer)).toMatch(/didn't work/);
      // an expired one
      const late = TelegramLinkCodeSchema.parse((await t.as("viewer").post("/v1/telegram/link-code")).json());
      h.clock.tick(11 * 60_000);
      await say(t.chat.viewer, late.code.toLowerCase().replace("-", " "));
      expect(lastText(t.chat.viewer)).toMatch(/didn't work/);
      h.clock.tick(-11 * 60_000);
      // two tabs, two codes: the older one still works, and linking ends the other
      const first = TelegramLinkCodeSchema.parse((await t.as("viewer").post("/v1/telegram/link-code")).json());
      const second = TelegramLinkCodeSchema.parse((await t.as("viewer").post("/v1/telegram/link-code")).json());
      await say(t.chat.viewer, `/start ${first.code}`);
      expect(lastText(t.chat.viewer)).toMatch(/Linked to .* \(Viewer\)/);
      await say(5702, second.code);
      expect(lastText(5702)).toMatch(/didn't work/);
      // past 5 live codes the oldest stops working
      const many = [];
      for (let i = 0; i < 6; i++) many.push(TelegramLinkCodeSchema.parse((await t.as("viewer").post("/v1/telegram/link-code")).json()));
      await say(5703, many[0].code);
      expect(lastText(5703)).toMatch(/didn't work/);
      // only the hash is stored
      const rows = await withWorkspace(h.db.db, t.ws.id, (s) => s.tx.select().from(schema.telegramLinkCodes));
      expect(JSON.stringify(rows)).not.toContain(second.code);
    });

    it("(A8 re-test 3) a workspace with no name yet: the bot names it plainly; the deep link's /start@bot form links too", async () => {
      resetLinkTries();
      const t = await team();
      await withWorkspace(h.db.db, t.ws.id, (s) => s.tx.update(schema.workspaces).set({ name: "" }).where(eq(schema.workspaces.id, t.ws.id)));
      const code = TelegramLinkCodeSchema.parse((await t.as("editor").post("/v1/telegram/link-code")).json());
      await say(t.chat.editor, `/start@${TG_BOT} ${code.code}`);
      const linked = h.tg.to(t.chat.editor).map((m) => m.text).join("\n");
      expect(linked).toMatch(/Linked to your new ContentBee workspace as Editor \(Editor\)/);
      expect(linked).not.toMatch(/Linked to {2}as/);
      // /start again in a linked chat names it the same way
      await say(t.chat.editor, "/start");
      expect(lastText(t.chat.editor)).toMatch(/You're linked to your new ContentBee workspace\./);
    });

    it("stops a chat after 5 wrong codes in 10 minutes", async () => {
      resetLinkTries();
      for (let i = 0; i < 6; i++) await say(5701, "BEE-ZZZZZZ");
      expect(lastText(5701)).toMatch(/Too many codes/);
    });

    it("linking shows the posts already waiting to someone who approves", async () => {
      resetLinkTries();
      const t = await team();
      const p = await reviewPost(t);
      await link(t, "owner");
      const preview = h.tg.to(t.chat.owner).find((m) => m.text.includes(p.title));
      expect(preview?.text).toMatch(/Quality \d+\/100/);
      expect(buttonsOf(t.chat.owner)).toEqual(["✅ Approve", "✏️ Edit", "❌ Reject", "🖼 New image", "🕒 Change time"]);
    });
  });

  describe("notices and buttons", () => {
    it("a post sent for approval goes to linked people who approve (by alert setting), never to editors or viewers", async () => {
      resetLinkTries();
      const t = await team();
      for (const r of ["owner", "editor", "approver", "viewer"] as Role[]) await link(t, r);
      await t.as("owner").put("/v1/settings/notify", { key: "approval_waiting", channel: "telegram", on: false });
      h.tg.clear();
      const p = await reviewPost(t);
      expect(h.tg.to(t.chat.approver).map((m) => m.text).join()).toContain(p.title);
      expect(buttonsOf(t.chat.approver)).toEqual(["✅ Approve", "❌ Reject"]); // an approver can't edit
      expect(h.tg.to(t.chat.owner)).toHaveLength(0); // turned off
      expect(h.tg.to(t.chat.editor)).toHaveLength(0);
      expect(h.tg.to(t.chat.viewer)).toHaveLength(0);
    });

    it("(A4 fix) an Autopilot pre-write that failed tells linked people who can edit, with the reason and a link", async () => {
      resetLinkTries();
      const t = await team();
      for (const r of ["owner", "editor", "approver", "viewer"] as Role[]) await link(t, r);
      const post = await makePost(h.db.db, t.ws.id, "idea", { platforms: ["facebook"], title: "Gone Tunic" });
      h.tg.clear();
      await h.bot!.notify(t.ws.id, { kind: "autopilot_failed", postId: post.id, reason: "Gone Tunic is out of stock, so the AI doesn't write posts that promote it." });
      for (const r of ["owner", "editor"] as Role[]) expect(h.tg.to(t.chat[r]).map((m) => m.text).join()).toMatch(/Autopilot couldn't write “Gone Tunic”: Gone Tunic is out of stock/);
      expect(h.tg.to(t.chat.approver)).toHaveLength(0);
      expect(h.tg.to(t.chat.viewer)).toHaveLength(0);
    });

    it("✅ Approve approves the post in the app (audit via Telegram); a second tap is told it was already answered", async () => {
      resetLinkTries();
      const t = await team();
      await link(t, "approver");
      await link(t, "owner");
      const p = await reviewPost(t);
      expect(await tap(t.chat.approver, "✅ Approve")).toBe("✅ Approved by you");
      expect((await post(t, p.id)).status).toBe("scheduled");
      expect(lastText(t.chat.approver)).toMatch(/will publish .* on Facebook and Instagram/);
      expect(await audits(t.ws.id)).toContainEqual({ what: `Approved “${p.title}”`, via: "telegram" });
      const approvals = await withWorkspace(h.db.db, t.ws.id, (s) => s.tx.select().from(schema.approvals).where(eq(schema.approvals.postId, p.id)));
      expect(approvals).toMatchObject([{ action: "approve", via: "telegram", memberId: t.members.approver }]);
      // the same button again, and the owner's copy of the preview (closed for them)
      expect(await tap(t.chat.approver, "✅ Approve")).toBe("That was already answered.");
      expect(await tap(t.chat.owner, "✅ Approve")).toBe("That was already answered.");
      expect(h.tg.cleared.some((c) => c.chatId === t.chat.owner)).toBe(true);
      // the web log shows it
      const log = (await t.as("approver").get("/v1/telegram/messages")).json().map((m: unknown) => TelegramMessageSchema.parse(m));
      expect(log.find((m: { kind: string; postId?: string }) => m.kind === "preview" && m.postId === p.id)?.done).toMatchObject({ tone: "ok", text: "✅ Approved by you" });
    });

    it("taps at the same moment approve once", async () => {
      resetLinkTries();
      const t = await team();
      await link(t, "approver");
      const p = await reviewPost(t);
      const m = h.tg.to(t.chat.approver).find((x) => x.text.includes(p.title))!;
      const data = (m.buttons![0][0] as { callback_data: string }).callback_data;
      const both = await Promise.all([tapData(t.chat.approver, m.messageId, data), tapData(t.chat.approver, m.messageId, data)]);
      expect(both.sort()).toEqual(["That was already answered.", "✅ Approved by you"]);
      const approvals = await withWorkspace(h.db.db, t.ws.id, (s) => s.tx.select().from(schema.approvals).where(eq(schema.approvals.postId, p.id)));
      expect(approvals).toHaveLength(1);
    });

    it("approved in the app first: the Telegram button says so", async () => {
      resetLinkTries();
      const t = await team();
      await link(t, "approver");
      const p = await reviewPost(t);
      await t.as("owner").post(`/v1/posts/${p.id}/approve`, {});
      expect(await tap(t.chat.approver, "✅ Approve")).toMatch(/isn't waiting|not waiting|can't/i);
    });

    it("❌ Reject asks why, then sends the post back with the reason", async () => {
      resetLinkTries();
      const t = await team();
      await link(t, "approver");
      const p = await reviewPost(t);
      await tap(t.chat.approver, "❌ Reject");
      expect(lastText(t.chat.approver)).toMatch(/What was wrong/);
      await tap(t.chat.approver, "• Tone");
      expect(await post(t, p.id)).toMatchObject({ status: "draft", changesRequested: true, note: "Tone" });
      expect(await audits(t.ws.id)).toContainEqual({ what: `Sent back “${p.title}”: Tone`, via: "telegram" });
    });

    it("roles hold on Telegram: a forged Edit tap from an approver, typed changes from an approver, a viewer's tap", async () => {
      resetLinkTries();
      const t = await team();
      await link(t, "approver");
      await link(t, "owner");
      const p = await reviewPost(t);
      // the approver's keyboard has no Edit, so forge the tap with the owner preview's Edit index on the approver's message
      const m = h.tg.to(t.chat.approver).find((x) => x.text.includes(p.title))!;
      const approveData = (m.buttons![0][0] as { callback_data: string }).callback_data;
      const editData = approveData.replace(/:\d+$/, ":1");
      expect(await tapData(t.chat.approver, m.messageId, editData)).toMatch(/As approver you can't do that/);
      await say(t.chat.approver, "make it shorter");
      expect(lastText(t.chat.approver)).toMatch(/can approve or reject, but not change posts/);
      expect((await post(t, p.id)).captions.en).toBe("Fresh linen for warm days.");
      // someone else's message from another chat: refused
      const ownerMsg = h.tg.to(t.chat.owner).find((x) => x.text.includes(p.title))!;
      expect(await tapData(t.chat.approver, ownerMsg.messageId, (ownerMsg.buttons![0][0] as { callback_data: string }).callback_data)).toBe("That button no longer works.");
      // the owner can do everything
      expect(await tap(t.chat.owner, "✅ Approve")).toBe("✅ Approved by you");
    });

    it("✏️ Edit + a typed change saves a new caption; ↩️ Undo puts it back; a typed time moves the post", async () => {
      resetLinkTries();
      const t = await team();
      await link(t, "owner");
      const p = await reviewPost(t, "Fresh linen for warm days. Soft, light and made to last all summer long.");
      await tap(t.chat.owner, "✏️ Edit");
      expect(lastText(t.chat.owner)).toMatch(/Tell me what to change/);
      await say(t.chat.owner, "make it shorter");
      const changed = await post(t, p.id);
      expect(changed.captions.en).not.toBe(p.captions.en);
      expect(changed.status).toBe("review");
      expect(lastText(t.chat.owner)).toMatch(/shorter version/);
      expect(buttonsOf(t.chat.owner)).toEqual(["✅ Approve", "↩️ Undo", "✏️ Edit again"]);
      await tap(t.chat.owner, "↩️ Undo");
      expect((await post(t, p.id)).captions.en).toBe(p.captions.en);

      await say(t.chat.owner, "post it at 9 pm instead");
      expect((await post(t, p.id)).scheduledAt).toBe("2026-04-07T21:00");
      expect(lastText(t.chat.owner)).toMatch(/Moved/);
      await tap(t.chat.owner, /^↩️ Keep/);
      expect((await post(t, p.id)).scheduledAt).toBe(TOMORROW);

      // a language the workspace doesn't write in
      await say(t.chat.owner, "write it in Spanish");
      expect(lastText(t.chat.owner)).toMatch(/isn't one of your caption languages/);
      const asked = (await audits(t.ws.id)).filter((a) => a.via === "telegram" && a.what.startsWith("Asked for a change"));
      expect(asked.length).toBeGreaterThanOrEqual(3);
    });

    it("(LI1) a platform's own text is shown in the preview, changed as itself, and put back by ↩️ Undo", async () => {
      resetLinkTries();
      const t = await team();
      await link(t, "owner");
      const usual = "Fresh linen for warm days. Soft, light and made to last all summer long.";
      const own = "Most of us sit in warm rooms all day.\n\nLinen lets the air through, so a long day stays comfortable. It also gets softer with every wash.\n\nWhat do you wear to work in summer?";
      const p = await reviewPost(t, usual, own);
      expect(lastText(t.chat.owner)).toContain(`${usual}\n\nThe text for ${OWN.name}:\n${own}\n\nNew post for Facebook, Instagram, and ${OWN.name} · `);

      await say(t.chat.owner, "make it shorter");
      const changed = await post(t, p.id);
      const text = (item: typeof p, pf: string) => item.versions![pf as "facebook"]!.captions.en;
      expect(text(changed, "facebook")).not.toBe(usual);
      expect(text(changed, "instagram")).toBe(text(changed, "facebook"));
      // its own text, shorter; never the other platforms' text
      expect(text(changed, OWN.id).length).toBeLessThan(own.length);
      expect(text(changed, OWN.id)).toMatch(/^Most of us sit in warm rooms/);
      const reply = lastText(t.chat.owner);
      expect(reply).toContain(`“${text(changed, "facebook")}”`);
      expect(reply).toContain(`The text for ${OWN.name}:\n“${text(changed, OWN.id)}”`);
      expect(reply).toMatch(/Quality \d+\/100|Needs a person/);

      await tap(t.chat.owner, "↩️ Undo");
      const back = await post(t, p.id);
      expect(["facebook", "instagram", OWN.id].map((pf) => text(back, pf))).toEqual([usual, usual, own]);
    });

    it("🕒 Change time offers times ahead and moves the post; 🖼 New image sends a new preview", async () => {
      resetLinkTries();
      const t = await team();
      await link(t, "owner");
      const p = await reviewPost(t);
      await tap(t.chat.owner, "🕒 Change time");
      const options = buttonsOf(t.chat.owner);
      expect(options.length).toBeGreaterThan(0);
      expect(options[0]).toMatch(/^⭐ .*\(best\)$/);
      await tap(t.chat.owner, options[0]);
      expect((await post(t, p.id)).scheduledAt).not.toBe(TOMORROW);
      // the preview was answered by "Change time": a new post for the image
      expect(await tap(t.chat.owner, "🖼 New image")).toBe("That was already answered.");
      const q = await reviewPost(t);
      await tap(t.chat.owner, "🖼 New image");
      expect(lastText(t.chat.owner)).toMatch(/New image · same product/);
      expect((await post(t, q.id)).imageSeed).toBe(1);
      expect(buttonsOf(t.chat.owner)[0]).toBe("✅ Approve"); // the new preview can be approved
    });

    it("published and failed posts are announced by the engine; 🔁 Retry needs the owner", async () => {
      resetLinkTries();
      const t = await team();
      await link(t, "owner");
      await link(t, "editor");
      await makeAccount(h.db.db, t.ws.id, "facebook", { status: "connected", tokenExpiresAt: new Date("2026-06-01T00:00:00Z") });
      const p = await makePost(h.db.db, t.ws.id, "scheduled", { platforms: ["facebook"], scheduledAt: new Date("2026-04-07T18:00:00Z") });
      h.tg.clear();
      const now = await t.as("owner").post(`/v1/posts/${p.id}/publish-now`, {}, { headers: { "idempotency-key": `tg-${p.id}` } });
      expect(now.statusCode, now.body).toBe(200);
      await work(t.ws.id);
      expect(lastText(t.chat.owner).startsWith(`✅ Published on Facebook: “${p.title}”.`)).toBe(true);
      expect(lastText(t.chat.editor).startsWith(`✅ Published on Facebook: “${p.title}”.`)).toBe(true);

      // a failed post: the editor may edit it, only the owner may retry
      const failed = await makePost(h.db.db, t.ws.id, "failed", { platforms: ["facebook"], failReason: "The platform said no." });
      h.tg.clear();
      await h.bot!.notify(t.ws.id, { kind: "publish_failed", postId: failed.id });
      expect(lastText(t.chat.owner)).toMatch(/didn't post on Facebook\. The platform said no\./);
      expect(buttonsOf(t.chat.owner)).toEqual(["🔁 Retry now", "✏️ Edit"]);
      expect(buttonsOf(t.chat.editor)).toEqual(["✏️ Edit"]);
      const m = h.tg.to(t.chat.editor).at(-1)!;
      const edit = (m.buttons![0][0] as { callback_data: string }).callback_data;
      expect(await tapData(t.chat.editor, m.messageId, edit.replace(/:\d+$/, ":0"))).toMatch(/As editor you can't do that/);
      expect(await tap(t.chat.owner, "🔁 Retry now")).toMatch(/Nothing failed on this post any more/); // no failed job behind this one

      // (X1 round 9) a browser post we pressed Publish on but couldn't confirm is never posted again from Telegram
      const unsure = await makePost(h.db.db, t.ws.id, "failed", { platforms: ["facebook"], failReason: "We pressed Publish on Facebook but couldn't confirm the post." });
      await withWorkspace(h.db.db, t.ws.id, (s) => s.tx.insert(schema.publishJobs).values({ id: uuidv7(), workspaceId: t.ws.id, postId: unsure.id, platform: "facebook", idempotencyKey: `pub-${unsure.id}-facebook`, state: "failed", step: 4, outcomeUnknown: true, checkpoint: { route: "browser", publishCalledAt: "2026-04-07T18:00:00Z", needsCheck: true } }));
      h.tg.clear();
      await h.bot!.notify(t.ws.id, { kind: "publish_failed", postId: unsure.id });
      expect(await tap(t.chat.owner, "🔁 Retry now")).toMatch(/couldn't confirm the post\. Check your page, then choose “It's there” or “Post again” in ContentBee/);
      expect(await withWorkspace(h.db.db, t.ws.id, (s) => s.tx.select().from(schema.publishJobs).where(eq(schema.publishJobs.postId, unsure.id)))).toEqual([expect.objectContaining({ state: "failed" })]);

      // a login ending in 7 days and an ended one
      h.tg.clear();
      await h.bot!.notify(t.ws.id, { kind: "reconnect", platform: "instagram", daysLeft: 7 });
      await h.bot!.notify(t.ws.id, { kind: "reconnect", platform: "instagram" });
      expect(h.tg.to(t.chat.owner).map((x) => x.text)).toEqual([expect.stringMatching(/Instagram login ends in 7 days/), expect.stringMatching(/Instagram needs a new login/)]);
      // http in tests, so the link is a line in the text, not a button
      expect(lastText(t.chat.owner)).toContain("Reconnect: http://app.test/app/accounts");
    });

    it("unlinking in the app ends the chat's powers at once", async () => {
      resetLinkTries();
      const t = await team();
      await link(t, "approver");
      const p = await reviewPost(t);
      expect((await t.as("approver").del(`/v1/members/${t.members.approver}/telegram`)).statusCode).toBe(200);
      expect(await tap(t.chat.approver, "✅ Approve")).toMatch(/isn't linked any more/);
      expect((await post(t, p.id)).status).toBe("review");
      await say(t.chat.approver, "make it shorter");
      expect(lastText(t.chat.approver)).toMatch(/send me the code/);
    });

    it("a removed member's chat can do nothing", async () => {
      resetLinkTries();
      const t = await team();
      await link(t, "approver");
      const p = await reviewPost(t);
      expect((await t.as("owner").del(`/v1/members/${t.members.approver}`)).statusCode).toBe(200);
      expect(await tap(t.chat.approver, "✅ Approve")).toMatch(/isn't linked any more/);
      expect((await post(t, p.id)).status).toBe("review");
    });

    it("a chat that blocked the bot is unlinked and the member gets an in-app notice", async () => {
      resetLinkTries();
      const t = await team();
      await link(t, "approver");
      h.tg.failNext(403);
      await reviewPost(t);
      expect(TelegramStatusSchema.parse((await t.as("approver").get("/v1/telegram/status")).json()).linked).toBe(false);
      const notes = await withWorkspace(h.db.db, t.ws.id, (s) => notificationsRepo.list(s, 10, t.members.approver));
      expect(notes[0]).toMatchObject({ kind: "telegram_stopped", memberId: t.members.approver });
    });

    it("quiet hours send silently", async () => {
      resetLinkTries();
      const t = await team();
      await link(t, "approver");
      await withWorkspace(h.db.db, t.ws.id, (s) => prefsRepo.upsert(s, t.members.approver, { quietOn: true, quietFrom: "14:00", quietTo: "16:00" }));
      await reviewPost(t);
      expect(h.tg.to(t.chat.approver).at(-1)?.silent).toBe(true);
    });

    it("the test message and the chat log", async () => {
      resetLinkTries();
      const t = await team();
      expect((await t.as("editor").post("/v1/telegram/test")).statusCode).toBe(422);
      await link(t, "editor");
      expect((await t.as("editor").post("/v1/telegram/test")).json()).toEqual({ sent: true });
      expect(lastText(t.chat.editor)).toMatch(/This is a test from ContentBee/);
      await say(t.chat.editor, "hello?");
      const log = (await t.as("editor").get("/v1/telegram/messages")).json().map((m: unknown) => TelegramMessageSchema.parse(m));
      expect(log.map((m: { kind: string }) => m.kind)).toEqual(["system", "bot", "me", "bot"]);
      // another member sees only their own chat
      expect((await t.as("owner").get("/v1/telegram/messages")).json()).toEqual([]);
    });
  });

  describe("planning and schedule notices", () => {
    it("new posts planned: told to the others who can edit, not to who pressed the button or to approvers", async () => {
      resetLinkTries();
      const t = await team();
      for (const r of ["owner", "editor", "approver"] as Role[]) await link(t, r);
      h.tg.clear();
      const made = await t.as("editor").post("/v1/posts/generate-week", { date: "2026-04-13" });
      expect(made.statusCode, made.body).toBe(202);
      const n = (made.json().result as { count: number }).count;
      expect(n).toBeGreaterThan(0);
      await expect.poll(() => lastText(t.chat.owner)).toMatch(new RegExp(`^🗓 ContentBee planned ${n === 1 ? "a new post" : `${n} new posts`} for the week of (April 13|13 April)\\.`)); // in the workspace's own date style
      expect(lastText(t.chat.owner)).toContain("Open the plan: http://app.test/app/calendar");
      expect(h.tg.to(t.chat.editor)).toHaveLength(0);
      expect(h.tg.to(t.chat.approver)).toHaveLength(0);
      // turned off → nothing
      await t.as("owner").put("/v1/settings/notify", { key: "posts_planned", channel: "telegram", on: false });
      h.tg.clear();
      await t.as("editor").post("/v1/posts/generate-week", { date: "2026-04-20" });
      await new Promise((r) => setTimeout(r, 300));
      expect(h.tg.to(t.chat.owner)).toHaveLength(0);
    });

    it("a post delayed by a platform error is told once, with the time of the next try", async () => {
      resetLinkTries();
      const t = await team();
      await link(t, "owner");
      await makeAccount(h.db.db, t.ws.id, "facebook", { status: "connected", tokenExpiresAt: new Date("2026-06-01T00:00:00Z") });
      const p = await makePost(h.db.db, t.ws.id, "scheduled", { platforms: ["facebook"], scheduledAt: new Date("2026-04-07T18:00:00Z") });
      h.tg.clear();
      mockControls.failNext.push("facebook:transient", "facebook:transient");
      try {
        expect((await t.as("owner").post(`/v1/posts/${p.id}/publish-now`, {}, { headers: { "idempotency-key": `tg-delay-${p.id}` } })).statusCode).toBe(200);
        await work(t.ws.id);
      } finally {
        mockControls.reset();
      }
      const delayed = h.tg.to(t.chat.owner).filter((m) => m.text.startsWith("⏳"));
      expect(delayed).toHaveLength(1); // two failed tries, one message
      expect(delayed[0].text).toMatch(new RegExp(`^⏳ “${p.title}” is delayed on Facebook\\. .+ Trying again at \\d`));
    });

    it("a post going out within the hour gets one reminder; a later time is not reminded yet", async () => {
      resetLinkTries();
      const t = await team();
      await link(t, "owner");
      await link(t, "viewer");
      const soon = await makePost(h.db.db, t.ws.id, "scheduled", { platforms: ["facebook"], scheduledAt: new Date(h.clock.now().getTime() + 30 * 60_000) });
      const later = await makePost(h.db.db, t.ws.id, "scheduled", { platforms: ["facebook"], scheduledAt: new Date(h.clock.now().getTime() + 3 * 3600_000) });
      h.tg.clear();
      await reportsTick(h.bot!);
      const reminders = (chat: number) => h.tg.to(chat).filter((m) => m.text.startsWith("⏰"));
      expect(reminders(t.chat.owner).map((m) => m.text)).toEqual([expect.stringMatching(new RegExp(`^⏰ “${soon.title}” goes out at .+ on Facebook\\.`))]);
      expect(reminders(t.chat.viewer)).toHaveLength(1);
      expect(reminders(t.chat.owner).some((m) => m.text.includes(later.title))).toBe(false);
      await reportsTick(h.bot!);
      expect(reminders(t.chat.owner)).toHaveLength(1);
    });
  });

  describe("reports", () => {
    it("the daily summary goes once after the report hour; the weekly one on the first day of the week", async () => {
      resetLinkTries();
      const t = await team();
      await link(t, "owner");
      await withWorkspace(h.db.db, t.ws.id, (s) => s.tx.insert(schema.automationRules).values({ workspaceId: t.ws.id, report: "Daily at 15:00 on Telegram" }).onConflictDoUpdate({ target: schema.automationRules.workspaceId, set: { report: "Daily at 15:00 on Telegram" } }));
      h.tg.clear();
      // 2026-04-06 is a Monday; the clock is 15:00 UTC
      const r1 = await reportsTick(h.bot!);
      expect(r1.daily).toBeGreaterThanOrEqual(1);
      const mine = h.tg.to(t.chat.owner).map((m) => m.text);
      expect(mine.find((x) => x.startsWith("🌙 Today in short"))).toMatch(/waiting for you/);
      expect(mine.find((x) => x.startsWith("📊 Your week"))).toMatch(/people reached/);
      await reportsTick(h.bot!);
      expect(h.tg.to(t.chat.owner).filter((m) => m.text.startsWith("🌙"))).toHaveLength(1);
    });

    it("(B10) the reports show collected reach, engagement and the best post", async () => {
      resetLinkTries();
      const t = await team();
      await link(t, "owner");
      await withWorkspace(h.db.db, t.ws.id, (s) => s.tx.insert(schema.automationRules).values({ workspaceId: t.ws.id, report: "Daily at 15:00 on Telegram" }).onConflictDoUpdate({ target: schema.automationRules.workspaceId, set: { report: "Daily at 15:00 on Telegram" } }));
      // Two weeks of account numbers and one measured post yesterday.
      const made = await makePost(h.db.db, t.ws.id, "published", { platforms: ["facebook"], title: "Scarf colours of the week", scheduledAt: new Date("2026-04-05T18:00:00Z") });
      await withWorkspace(h.db.db, t.ws.id, async (s) => {
        for (let i = 1; i <= 14; i++) {
          const day = new Date(Date.parse("2026-04-06T00:00:00Z") - i * 864e5).toISOString().slice(0, 10);
          await analyticsRepo.upsertAccountDay(s, { platform: "facebook", day, followers: 1000 + (14 - i) * 5, reach: i <= 7 ? 2000 : 1000, engagement: i <= 7 ? 100 : 40, linkClicks: 10 });
        }
        const job = (await publishingRepo.insert(s, { postId: made.id, platform: "facebook", socialAccountId: null, idempotencyKey: `b10-${made.id}`, postVersionHash: "", runAt: new Date("2026-04-05T18:00:00Z") }))!;
        await publishingRepo.update(s, job.id, { state: "published", step: 6, finishedAt: new Date("2026-04-05T18:00:00Z") });
        await publishingRepo.addMetrics(s, { jobId: job.id, window: "24h", takenAt: new Date("2026-04-06T18:00:00Z"), reach: 1500, likes: 180, comments: 10, saves: 5, shares: 5, clicks: 0, raw: {} });
      });
      await rebuildAnalytics(h.engine.e, t.ws.id);
      h.tg.clear();
      await reportsTick(h.bot!);
      const mine = h.tg.to(t.chat.owner).map((m) => m.text);
      expect(mine.find((x) => x.startsWith("🌙 Today in short"))).toContain("👀 2,000 people reached yesterday · 5% engagement");
      const week = mine.find((x) => x.startsWith("📊 Your week"))!;
      expect(week).toContain("👀 14K people reached (+100%)");
      expect(week).toContain("💬 5% engagement (+1 pts)");
      expect(week).toContain("🏆 Best post: “Scarf colours of the week” (13.3% engagement)");
    });
  });
});
