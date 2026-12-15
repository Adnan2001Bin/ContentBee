/* A3 through the API (specs/ai/testing.md §4, TEST_INFRA=1), with FakeLlm: the quality gate on submit runs the hard
   rules, the fact rules (an offer the business never set and a size the product doesn't have refuse the submit, the
   draft kept) and the AI reviewer (an unbacked claim never blocks a person, it flags "needs a person"); the review and
   score come back with the post; Autopilot schedules only when the gate passes, and AI text only after the AI reviewer
   checked it; "Check with AI" (posts.review) runs the gate on the saved post for editors; Telegram changes run the same
   gate and say the score or why a person must look. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { aiRepo, schema, withSystem, withWorkspace } from "@contentbee/db";
import { makePost, makeProduct } from "@contentbee/db/testing";
import { runQueued } from "@contentbee/ai";
import { AiJobSchema, ContentItemSchema, TelegramLinkCodeSchema } from "@contentbee/shared/contract";
import { Agent, makeHarness, signUp, teamWorkspace, TG_SECRET, type Harness, type Role } from "../testing/harness";
import { resetLinkTries } from "../telegram/handle";

const run = process.env.TEST_INFRA === "1";
const TOMORROW = new Date("2026-04-07T15:00:00Z");

describe.skipIf(!run)("A3: the quality gate with the AI reviewer through the API", () => {
  let h: Harness;
  let off: Harness;
  const people: Partial<Record<"on" | "off", Record<Role, Awaited<ReturnType<typeof signUp>>>>> = {};
  beforeAll(async () => {
    h = await makeHarness({ ai: true, telegram: true });
    off = await makeHarness();
    const four = async (hh: Harness) => ({ owner: await signUp(hh.app), editor: await signUp(hh.app), approver: await signUp(hh.app), viewer: await signUp(hh.app) });
    people.on = await four(h);
    people.off = await four(off);
  });
  afterAll(async () => {
    await h?.close();
    await off?.close();
  });

  async function team(hh: Harness = h, who = people.on!) {
    const t = await teamWorkspace(hh.db.db, who, { planId: "growth", timezone: "UTC", captionLanguages: ["en"], defaultLanguage: "en" });
    await withSystem(hh.db.db, (s) => s.tx.insert(schema.brandKits).values({ workspaceId: t.ws.id, ctas: ["Shop now"], hashtags: ["#FashionStore"] }).onConflictDoUpdate({ target: schema.brandKits.workspaceId, set: { ctas: ["Shop now"], hashtags: ["#FashionStore"] } }));
    const as = (role: Role) => {
      const a = new Agent(hh.app);
      a.cookies = new Map(who[role].agent.cookies);
      a.workspace = t.ws.id;
      return a;
    };
    const product = await makeProduct(hh.db.db, t.ws.id, { name: "Breezy Cotton Tunic", price: 54, priceKnown: true, sizes: "S, M, L", stock: 5 });
    const idea = await makePost(hh.db.db, t.ws.id, "idea", { productId: product.id, platforms: ["facebook", "instagram"], scheduledAt: TOMORROW, title: "Breezy Cotton Tunic" });
    return { ...t, as, product, idea };
  }
  const get = async (a: Agent, id: string) => ContentItemSchema.parse((await a.get(`/v1/posts/${id}`)).json());
  const usage = (hh: Harness, ws: string) => withWorkspace(hh.db.db, ws, (s) => aiRepo.usageRows(s));
  const generate = async (a: Agent, id: string, hh: Harness = h) => {
    const res = await a.post(`/v1/posts/${id}/generate`, {});
    expect(res.statusCode, res.body).toBe(202);
    if (hh.ai) await runQueued(hh.ai, hh.ai.memQueue.drain());
    return AiJobSchema.parse((await a.get(`/v1/ai/jobs/${res.json().id}`)).json());
  };
  /** A person's own words on both platforms. */
  const mine = (text: string) => ({
    title: "Breezy Cotton Tunic",
    platforms: ["facebook", "instagram"],
    scheduledAt: "2026-04-07T15:00",
    versions: { facebook: { captions: { en: text }, hashtags: ["#FashionStore"], ratio: "4:5" }, instagram: { captions: { en: text }, hashtags: ["#FashionStore", "#cotton"], ratio: "4:5" } },
  });

  it("Write it stores the AI review; submit reuses it while the captions are unchanged (no second review call)", async () => {
    const t = await team();
    const a = t.as("editor");
    await generate(a, t.idea.id);
    const w = await get(a, t.idea.id);
    expect(w.review).toMatchObject({ by: "ai", needsPerson: false, tries: 1 });
    expect(w.score).toBeGreaterThan(0);
    const reviews = (await usage(h, t.ws.id)).filter((u) => u.task === "post.review").length;
    const sent = await a.post(`/v1/posts/${t.idea.id}/submit`, { title: w.title, platforms: w.platforms, versions: w.versions, scheduledAt: w.scheduledAt });
    expect(sent.statusCode, sent.body).toBe(200);
    expect(ContentItemSchema.parse(sent.json())).toMatchObject({ status: "review", review: { by: "ai", needsPerson: false } });
    expect((await usage(h, t.ws.id)).filter((u) => u.task === "post.review")).toHaveLength(reviews);
  });

  it("an offer the business never set or a size the product doesn't have refuses the submit (the draft kept); removing it passes", async () => {
    const t = await team();
    const a = t.as("editor");
    const offer = await a.post(`/v1/posts/${t.idea.id}/submit`, mine("Breezy Cotton Tunic, 30% off this weekend. Shop now."));
    expect(offer.statusCode).toBe(422);
    expect(offer.json().error.message).toMatch(/offer/i);
    expect(Number(offer.json().error.fields.version)).toBeGreaterThan(0);
    expect((await get(a, t.idea.id)).captions.en).toContain("30% off");
    const size = await a.post(`/v1/posts/${t.idea.id}/submit`, mine("Breezy Cotton Tunic, now in XXL. Shop now."));
    expect(size.statusCode).toBe(422);
    expect(size.json().error.message).toMatch(/size/i);
    const fine = await a.post(`/v1/posts/${t.idea.id}/submit`, mine("Breezy Cotton Tunic, light cotton in S, M and L. Shop now."));
    expect(fine.statusCode, fine.body).toBe(200);
  });

  it("an unbacked claim never blocks a person: the post goes for approval flagged 'needs a person', with the reason and a lower score", async () => {
    const t = await team();
    const a = t.as("editor");
    const clean = ContentItemSchema.parse((await a.post(`/v1/posts/${t.idea.id}/submit`, mine("Breezy Cotton Tunic, light cotton for warm days. Shop now."))).json());
    const other = await makePost(h.db.db, t.ws.id, "draft", { productId: t.product.id, platforms: ["facebook", "instagram"], scheduledAt: TOMORROW });
    const res = await a.post(`/v1/posts/${other.id}/submit`, mine("Breezy Cotton Tunic. We love seeing your photos wearing it! Shop now."));
    expect(res.statusCode, res.body).toBe(200);
    const flagged = ContentItemSchema.parse(res.json());
    expect(flagged.status).toBe("review");
    expect(flagged.review).toMatchObject({ by: "ai", needsPerson: true });
    expect(flagged.review!.reasons.join(" ")).toMatch(/business info/);
    expect(flagged.score!).toBeLessThan(clean.score!);
    const checks = (await a.get(`/v1/posts/${other.id}/quality`)).json() as { label: string; status: string }[];
    expect(checks).toContainEqual(expect.objectContaining({ label: "Only claims your business info backs", status: "fail" }));
  });

  it("Autopilot schedules AI text only when the gate passes; a flagged post waits for a person", async () => {
    const t = await team();
    const owner = t.as("owner");
    for (const pl of ["facebook", "instagram"]) await owner.put(`/v1/workspace/modes/${pl}`, { mode: "autopilot" });
    await owner.patch("/v1/automation", { minScore: 0, alwaysAsk: [], maxPerDay: 5 });
    const a = t.as("editor");
    await generate(a, t.idea.id);
    const w = await get(a, t.idea.id);
    const sent = ContentItemSchema.parse((await a.post(`/v1/posts/${t.idea.id}/submit`, { title: w.title, platforms: w.platforms, versions: w.versions, scheduledAt: w.scheduledAt })).json());
    expect(sent.status).toBe("scheduled");
    const other = await makePost(h.db.db, t.ws.id, "draft", { productId: t.product.id, platforms: ["facebook", "instagram"], scheduledAt: TOMORROW });
    const held = ContentItemSchema.parse((await a.post(`/v1/posts/${other.id}/submit`, mine("Breezy Cotton Tunic. Visit our shop to try it on."))).json());
    expect(held.status).toBe("review");
    expect(held.review?.needsPerson).toBe(true);
  });

  it("Check with AI (posts.review) runs the gate on the saved post; editors can, viewers can't; another workspace's post is 404", async () => {
    const t = await team();
    const a = t.as("editor");
    await a.put(`/v1/posts/${t.idea.id}`, mine("Breezy Cotton Tunic. Free shipping this week!"));
    const res = await a.post(`/v1/posts/${t.idea.id}/review`);
    expect(res.statusCode, res.body).toBe(200);
    const item = ContentItemSchema.parse(res.json());
    expect(item.status).toBe("draft");
    expect(item.review?.by).toBe("ai");
    expect((await t.as("viewer").post(`/v1/posts/${t.idea.id}/review`)).statusCode).toBe(403);
    const elsewhere = await team();
    expect((await elsewhere.as("editor").post(`/v1/posts/${t.idea.id}/review`)).statusCode).toBe(404);
  });

  it("with AI off the gate keeps code's checks (by rules, 'off'); a person's text still goes on Autopilot", async () => {
    const t = await team(off, people.off!);
    const owner = t.as("owner");
    for (const pl of ["facebook", "instagram"]) await owner.put(`/v1/workspace/modes/${pl}`, { mode: "autopilot" });
    await owner.patch("/v1/automation", { minScore: 0, alwaysAsk: [], maxPerDay: 5 });
    const sent = ContentItemSchema.parse((await t.as("editor").post(`/v1/posts/${t.idea.id}/submit`, mine("Breezy Cotton Tunic, light cotton for warm days. Shop now."))).json());
    expect(sent.review).toMatchObject({ by: "rules", unavailable: "off" });
    expect(sent.status).toBe("scheduled");
  });

  it("Telegram: a typed change runs the same gate and says the score", async () => {
    let updateId = 70_000;
    const webhook = (body: unknown) => h.app.inject({ method: "POST", url: "/v1/webhooks/telegram", headers: { "x-telegram-bot-api-secret-token": TG_SECRET }, payload: body as object });
    const say = (chatId: number, text: string) => webhook({ update_id: updateId++, message: { message_id: updateId, chat: { id: chatId, type: "private" }, from: { id: chatId, first_name: "T" }, text } });
    async function tap(chatId: number, label: string) {
      const m = [...h.tg.to(chatId)].reverse().find((x) => (x.buttons ?? []).flat().some((b) => b.text === label))!;
      const b = m.buttons!.flat().find((x) => x.text === label) as { callback_data: string };
      await webhook({ update_id: updateId++, callback_query: { id: `cb${updateId}`, from: { id: chatId }, message: { message_id: m.messageId, chat: { id: chatId, type: "private" } }, data: b.callback_data } });
    }
    resetLinkTries();
    const t = await team();
    const chat = 991_001 + Math.floor(Math.random() * 1000);
    const code = TelegramLinkCodeSchema.parse((await t.as("owner").post("/v1/telegram/link-code")).json());
    await say(chat, `/start ${code.code}`);
    await generate(t.as("owner"), t.idea.id);
    const w = await get(t.as("owner"), t.idea.id);
    await t.as("owner").post(`/v1/posts/${t.idea.id}/submit`, { title: w.title, platforms: w.platforms, versions: w.versions, scheduledAt: w.scheduledAt });
    const preview = h.tg.to(chat).find((m) => /Quality \d+\/100/.test(m.text ?? ""));
    expect(preview).toBeDefined();
    await tap(chat, "✏️ Edit");
    await say(chat, "mention that it is breathable");
    const reply = h.tg.to(chat).at(-1)?.text ?? "";
    expect(reply).toMatch(/Quality \d+\/100|Needs a person/);
    const after = await get(t.as("owner"), t.idea.id);
    expect(after.review).toBeDefined();
  });
});
