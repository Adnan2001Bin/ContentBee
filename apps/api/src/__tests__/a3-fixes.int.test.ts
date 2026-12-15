/* A3 browser-test fixes through the API (TEST_INFRA=1, FakeLlm): a giveaway post can't be written until the owner sets
   its prize, how to enter and last day (then they are facts for the writer); "Check with AI" on unchanged captions keeps
   the verdict the reviewer already gave (no second review call); "more professional" on Telegram drops the emoji. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { aiRepo, schema, withSystem, withWorkspace } from "@contentbee/db";
import { makePost, makeProduct } from "@contentbee/db/testing";
import { runQueued } from "@contentbee/ai";
import { AiJobSchema, ContentItemSchema, TelegramLinkCodeSchema } from "@contentbee/shared/contract";
import { GIVEAWAY_MISSING } from "@contentbee/shared/rules/facts";
import { Agent, makeHarness, signUp, teamWorkspace, TG_SECRET, type Harness, type Role } from "../testing/harness";
import { resetLinkTries } from "../telegram/handle";

const run = process.env.TEST_INFRA === "1";
const TOMORROW = new Date("2026-04-07T15:00:00Z");
const EMOJI = /\p{Extended_Pictographic}/u;

describe.skipIf(!run)("A3 browser-test fixes through the API", () => {
  let h: Harness;
  let who: Record<Role, Awaited<ReturnType<typeof signUp>>>;
  beforeAll(async () => {
    h = await makeHarness({ ai: true, telegram: true });
    who = { owner: await signUp(h.app), editor: await signUp(h.app), approver: await signUp(h.app), viewer: await signUp(h.app) };
  });
  afterAll(async () => h?.close());

  async function team(title = "Breezy Cotton Tunic") {
    const t = await teamWorkspace(h.db.db, who, { planId: "growth", timezone: "UTC", captionLanguages: ["en"], defaultLanguage: "en" });
    await withSystem(h.db.db, (s) => s.tx.insert(schema.brandKits).values({ workspaceId: t.ws.id, ctas: ["Shop now"], hashtags: ["#FashionStore"] }).onConflictDoUpdate({ target: schema.brandKits.workspaceId, set: { ctas: ["Shop now"], hashtags: ["#FashionStore"] } }));
    const as = (role: Role) => {
      const a = new Agent(h.app);
      a.cookies = new Map(who[role].agent.cookies);
      a.workspace = t.ws.id;
      return a;
    };
    const product = await makeProduct(h.db.db, t.ws.id, { name: "Breezy Cotton Tunic", price: 54, priceKnown: true, sizes: "S, M, L", stock: 5 });
    const idea = await makePost(h.db.db, t.ws.id, "idea", { productId: product.id, platforms: ["facebook", "instagram"], scheduledAt: TOMORROW, title });
    return { ...t, as, product, idea };
  }
  const get = async (a: Agent, id: string) => ContentItemSchema.parse((await a.get(`/v1/posts/${id}`)).json());
  const reviews = async (ws: string) => (await withWorkspace(h.db.db, ws, (s) => aiRepo.usageRows(s))).filter((u) => u.task === "post.review").length;
  const generate = async (a: Agent, id: string) => {
    const res = await a.post(`/v1/posts/${id}/generate`, {});
    expect(res.statusCode, res.body).toBe(202);
    await runQueued(h.ai!, h.ai!.memQueue.drain());
    return AiJobSchema.parse((await a.get(`/v1/ai/jobs/${res.json().id}`)).json());
  };
  const draft = (giveaway: unknown) => ({ title: "Tie-dye scarf giveaway", platforms: ["facebook", "instagram"], scheduledAt: "2026-04-07T15:00", versions: {}, giveaway });

  it("a giveaway post: Write it is refused until the details are set; incomplete details are refused; then it is written", async () => {
    const t = await team("Tie-dye scarf giveaway");
    const a = t.as("editor");
    const refused = await a.post(`/v1/posts/${t.idea.id}/generate`, {});
    expect(refused.statusCode).toBe(422);
    expect(refused.json().error).toMatchObject({ code: "invalid", message: GIVEAWAY_MISSING });
    const half = await a.put(`/v1/posts/${t.idea.id}`, draft({ prize: "a scarf", howToEnter: "", endsOn: "2026-04-10" }));
    expect(half.statusCode).toBe(422);
    expect(half.json().error.message).toMatch(/Say how people enter/);
    const ok = await a.put(`/v1/posts/${t.idea.id}`, draft({ prize: "a scarf", howToEnter: "tag a friend in the comments", endsOn: "2026-04-10" }));
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ContentItemSchema.parse(ok.json()).giveaway).toEqual({ prize: "a scarf", howToEnter: "tag a friend in the comments", endsOn: "2026-04-10" });
    expect((await generate(a, t.idea.id)).status).toBe("done");
    const w = await get(a, t.idea.id);
    expect(w.giveaway?.prize).toBe("a scarf");
    expect(Object.values(w.captions).some((c) => !!c?.trim())).toBe(true);
  });

  it("Check with AI on unchanged captions keeps the verdict it already got (no second review call)", async () => {
    const t = await team();
    const a = t.as("editor");
    await generate(a, t.idea.id);
    const before = await reviews(t.ws.id);
    const first = ContentItemSchema.parse((await a.post(`/v1/posts/${t.idea.id}/review`, {})).json());
    const second = ContentItemSchema.parse((await a.post(`/v1/posts/${t.idea.id}/review`, {})).json());
    expect(await reviews(t.ws.id)).toBe(before);
    expect(second.review?.needsPerson).toBe(first.review?.needsPerson);
    expect(second.score).toBe(first.score);
  });

  it("Telegram: 'more professional' drops the emoji", async () => {
    let updateId = 80_000;
    const webhook = (body: unknown) => h.app.inject({ method: "POST", url: "/v1/webhooks/telegram", headers: { "x-telegram-bot-api-secret-token": TG_SECRET }, payload: body as object });
    const say = (chatId: number, text: string) => webhook({ update_id: updateId++, message: { message_id: updateId, chat: { id: chatId, type: "private" }, from: { id: chatId, first_name: "T" }, text } });
    async function tap(chatId: number, label: string) {
      const m = [...h.tg.to(chatId)].reverse().find((x) => (x.buttons ?? []).flat().some((b) => b.text === label))!;
      const b = m.buttons!.flat().find((x) => x.text === label) as { callback_data: string };
      await webhook({ update_id: updateId++, callback_query: { id: `cb${updateId}`, from: { id: chatId }, message: { message_id: m.messageId, chat: { id: chatId, type: "private" } }, data: b.callback_data } });
    }
    resetLinkTries();
    const t = await team();
    const owner = t.as("owner");
    const chat = 992_001 + Math.floor(Math.random() * 1000);
    const code = TelegramLinkCodeSchema.parse((await owner.post("/v1/telegram/link-code")).json());
    await say(chat, `/start ${code.code}`);
    const text = "Breezy Cotton Tunic 🌸✨ Light cotton for warm days! Shop now 🛍️";
    const sent = await owner.post(`/v1/posts/${t.idea.id}/submit`, { title: "Breezy Cotton Tunic", platforms: ["facebook", "instagram"], scheduledAt: "2026-04-07T15:00", versions: { facebook: { captions: { en: text }, hashtags: ["#FashionStore"], ratio: "4:5" }, instagram: { captions: { en: text }, hashtags: ["#FashionStore", "#cotton"], ratio: "4:5" } } });
    expect(sent.statusCode, sent.body).toBe(200);
    await tap(chat, "✏️ Edit");
    await say(chat, "make it more professional");
    const after = await get(owner, t.idea.id);
    for (const v of Object.values(after.versions ?? {})) expect((v as { captions?: Record<string, string> } | undefined)?.captions?.en ?? "").not.toMatch(EMOJI);
    expect(after.captions.en ?? "").not.toMatch(EMOJI);
  });
});
