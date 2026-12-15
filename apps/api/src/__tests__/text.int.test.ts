/* A2 through the API (specs/ai/testing.md §4, TEST_INFRA=1), with FakeLlm and an in-memory `ai` queue: "Write it"
   (posts.generate) is a 202 job that turns an idea post into a draft with captions in two caption languages (one
   non-Latin), three options each and prices only from the product; an out-of-stock product is refused; a reached cap
   leaves the simple version and tells the owner; AI off writes the simple version at once; useOption swaps a caption;
   the rewrite chips and Translate go to the text engine with the rule-based stand-ins as fallback; Telegram typed
   changes go to the text engine with parseInstruction as fallback; nothing crosses workspaces. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { aiRepo, notificationsRepo, schema, withSystem, withWorkspace } from "@contentbee/db";
import { makePost, makeProduct } from "@contentbee/db/testing";
import { CAPTION_PROMPT_VERSION, runQueued } from "@contentbee/ai";
import { AiJobSchema, ContentItemSchema, TelegramLinkCodeSchema } from "@contentbee/shared/contract";
import { Agent, makeHarness, signUp, teamWorkspace, TG_SECRET, type Harness, type Role } from "../testing/harness";
import { resetLinkTries } from "../telegram/handle";
import { rewrite } from "@contentbee/shared/rules/studio";

const run = process.env.TEST_INFRA === "1";
const TOMORROW = new Date("2026-04-07T15:00:00Z");
const prices = (t: string) => [...t.matchAll(/\$\s?(\d+)/g)].map((m) => Number(m[1]));

describe.skipIf(!run)("A2: the text engine through the API", () => {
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
    const t = await teamWorkspace(hh.db.db, who, { planId: "growth", timezone: "UTC", captionLanguages: ["en", "bn"], defaultLanguage: "en" });
    await withSystem(hh.db.db, (s) => s.tx.insert(schema.brandKits).values({ workspaceId: t.ws.id, ctas: ["Shop now"], hashtags: ["#FashionStore"] }).onConflictDoUpdate({ target: schema.brandKits.workspaceId, set: { ctas: ["Shop now"], hashtags: ["#FashionStore"] } }));
    const as = (role: Role) => {
      const a = new Agent(hh.app);
      a.cookies = new Map(who[role].agent.cookies);
      a.workspace = t.ws.id;
      return a;
    };
    const product = await makeProduct(hh.db.db, t.ws.id, { name: "Breezy Cotton Tunic", price: 54, priceKnown: true, sizes: "S, M, L", stock: 5, names: { bn: "ব্রিজি কটন টিউনিক" } });
    const idea = await makePost(hh.db.db, t.ws.id, "idea", { productId: product.id, platforms: ["facebook", "instagram"], scheduledAt: TOMORROW, title: "Breezy Cotton Tunic" });
    return { ...t, as, product, idea };
  }
  const get = async (a: Agent, id: string) => ContentItemSchema.parse((await a.get(`/v1/posts/${id}`)).json());
  const usage = (hh: Harness, ws: string) => withWorkspace(hh.db.db, ws, (s) => aiRepo.usageRows(s));
  const generate = async (a: Agent, id: string, hh: Harness = h) => {
    const res = await a.post(`/v1/posts/${id}/generate`, {});
    expect(res.statusCode, res.body).toBe(202);
    const job = AiJobSchema.parse(res.json());
    if (hh.ai) await runQueued(hh.ai, hh.ai.memQueue.drain());
    return AiJobSchema.parse((await a.get(`/v1/ai/jobs/${job.id}`)).json());
  };

  it("Write it: an idea post becomes a draft with captions in English and Bangla, three options each, prices only from the product", async () => {
    const t = await team();
    const job = await generate(t.as("editor"), t.idea.id);
    expect(job.status).toBe("done");
    const p = await get(t.as("editor"), t.idea.id);
    expect(p.status).toBe("draft");
    expect(p.ai).toMatchObject({ promptVersion: CAPTION_PROMPT_VERSION, provider: "fake", fallback: null });
    for (const id of ["facebook", "instagram"] as const) {
      const v = p.versions![id]!;
      expect(v.captions.en).toContain("Breezy Cotton Tunic");
      expect(v.captions.bn).toMatch(/\p{Script=Bengali}/u);
      expect(v.hashtags[0]).toBe("#FashionStore");
      for (const lang of ["en", "bn"]) {
        const set = p.ai!.versions[id]!.captions[lang];
        expect(set.options.length).toBeGreaterThanOrEqual(2);
        expect(v.captions[lang]).toBe(set.options[set.best].text);
        for (const o of set.options) {
          expect(prices(o.text).every((x) => x === 54)).toBe(true);
          expect(o.text).not.toMatch(/%/);
        }
      }
    }
    const rows = await usage(h, t.ws.id);
    // A3: the writing call and the reviewer's call.
    expect(rows.map((r) => r.task).sort()).toEqual(["post.generate", "post.review"]);
    for (const r of rows) expect(r).toMatchObject({ memberId: t.members.editor, status: "recorded" });
  });

  it("useOption swaps one platform's caption for another option; a missing option is refused; a viewer can't", async () => {
    const t = await team();
    await generate(t.as("owner"), t.idea.id);
    const p = await get(t.as("owner"), t.idea.id);
    const set = p.ai!.versions.instagram!.captions.bn;
    const other = set.best === 0 ? 1 : 0;
    const res = await t.as("editor").post(`/v1/posts/${p.id}/use-option`, { platform: "instagram", lang: "bn", index: other });
    expect(res.statusCode, res.body).toBe(200);
    const after = ContentItemSchema.parse(res.json());
    expect(after.versions!.instagram!.captions.bn).toBe(set.options[other].text);
    expect(after.versions!.facebook!.captions.bn).toBe(p.versions!.facebook!.captions.bn);
    expect((await t.as("editor").post(`/v1/posts/${p.id}/use-option`, { platform: "instagram", lang: "bn", index: 7 })).statusCode).toBe(422);
    expect((await t.as("viewer").post(`/v1/posts/${p.id}/use-option`, { platform: "instagram", lang: "bn", index: 0 })).statusCode).toBe(403);
  });

  it("an out-of-stock product is refused (422), before any AI call", async () => {
    const t = await team();
    const sold = await makeProduct(h.db.db, t.ws.id, { name: "Sold Out Scarf", price: 20, stock: 0 });
    const p = await makePost(h.db.db, t.ws.id, "idea", { productId: sold.id, platforms: ["facebook"], scheduledAt: TOMORROW });
    const res = await t.as("owner").post(`/v1/posts/${p.id}/generate`, {});
    expect(res.statusCode).toBe(422);
    expect(res.json().error.message).toMatch(/out of stock/);
    expect(await usage(h, t.ws.id)).toHaveLength(0);
  });

  it("a product whose stock the owner never gave (null) is written like any other: unknown is not out of stock", async () => {
    const t = await team();
    const unknown = await makeProduct(h.db.db, t.ws.id, { name: "Linen Shirt", price: 45, priceKnown: true, stock: null });
    const p = await makePost(h.db.db, t.ws.id, "idea", { productId: unknown.id, platforms: ["facebook"], scheduledAt: TOMORROW });
    const job = await generate(t.as("owner"), p.id);
    expect(job.status).toBe("done");
    const got = await get(t.as("owner"), p.id);
    expect(got.ai!.fallback).toBeNull();
    expect(got.captions.en).toContain("Linen Shirt");
  });

  it("another workspace's post can't be written or changed", async () => {
    const a = await team();
    const b = await team();
    expect((await b.as("owner").post(`/v1/posts/${a.idea.id}/generate`, {})).statusCode).toBe(404);
    expect((await b.as("owner").post(`/v1/posts/${a.idea.id}/use-option`, { platform: "facebook", lang: "en", index: 0 })).statusCode).toBe(404);
    expect(await usage(h, b.ws.id)).toHaveLength(0);
  });

  it("a reached cap: the job ends with the simple version, the reason is saved, the owner is told once", async () => {
    const capped = await makeHarness({ ai: { caps: { monthlyUsd: 0.000001, dailyUsd: 3, globalMonthlyUsd: 30 } } });
    try {
      const who = { owner: await signUp(capped.app), editor: await signUp(capped.app), approver: await signUp(capped.app), viewer: await signUp(capped.app) };
      const t = await team(capped, who);
      const job = await generate(t.as("owner"), t.idea.id, capped);
      expect(job.status).toBe("done");
      const p = await get(t.as("owner"), t.idea.id);
      expect(p.ai!.fallback).toBe("cap");
      expect(p.captions.en).toMatch(/^Breezy Cotton Tunic/);
      expect(p.status).toBe("draft");
      expect(capped.ai!.fake.calls).toHaveLength(0);
      const notes = await withWorkspace(capped.db.db, t.ws.id, (s) => notificationsRepo.list(s, 50, t.members.owner));
      expect(notes.filter((n) => n.kind === "ai_budget")).toHaveLength(1);
      // The chips still work: the rule-based stand-in answers.
      const r = await t.as("owner").post("/v1/posts/rewrite", { text: "Breezy Cotton Tunic. Light and soft. Shop now!", kind: "shorter", productId: null });
      expect(r.statusCode).toBe(200);
      expect(r.headers["content-type"]).toMatch(/^application\/json/);
      // …and the answer says it is the simple version because this month's budget is used up (not an AI rewrite).
      expect(r.json()).toEqual({ text: rewrite("Breezy Cotton Tunic. Light and soft. Shop now!", "shorter", { price: null, region: { currency: "USD", locale: "en-US" } }), fallback: "cap", capScope: "month" });
      // The post's saved reason names the month's budget too.
      expect(p.ai!.capScope).toBe("month");
    } finally {
      await capped.close();
    }
  });

  it("with AI off: Write it is a finished job with the simple version from the product", async () => {
    const t = await team(off, people.off!);
    const job = await generate(t.as("owner"), t.idea.id, off);
    expect(job.status).toBe("done");
    const p = await get(t.as("owner"), t.idea.id);
    expect(p.ai!.fallback).toBe("off");
    expect(p.captions.en).toContain("Breezy Cotton Tunic");
    expect(prices(p.captions.en)).toEqual([54]);
    expect(p.status).toBe("draft");
  });

  it("rewrite chips and Translate use the text engine; prices stay the product's; a failed call falls back to the rules", async () => {
    const t = await team();
    const a = t.as("editor");
    const r1 = await a.post("/v1/posts/rewrite", { text: "Breezy Cotton Tunic ✨ Light. Shop now!", kind: "pro", productId: t.product.id, lang: "en", platform: "instagram" });
    expect(r1.statusCode, r1.body).toBe(200);
    expect(r1.json()).toMatchObject({ fallback: null, capScope: null });
    expect(r1.json().text).not.toMatch(/✨|!/);
    const r2 = await a.post("/v1/posts/rewrite", { text: "", kind: "translate", productId: t.product.id, source: "Breezy Cotton Tunic. Only $54. Shop now.", lang: "bn" });
    expect(r2.json().text).toMatch(/^বাংলা: /);
    expect(prices(r2.json().text)).toEqual([54]);
    expect((await usage(h, t.ws.id)).map((u) => u.task)).toEqual(["post.rewrite", "post.rewrite"]);
    // The same request again comes from the cache (no new call).
    await a.post("/v1/posts/rewrite", { text: "Breezy Cotton Tunic ✨ Light. Shop now!", kind: "pro", productId: t.product.id, lang: "en", platform: "instagram" });
    expect(await usage(h, t.ws.id)).toHaveLength(2);
    // The model refuses: the stand-in answers.
    h.ai!.fake.failNext("refused");
    const r3 = await a.post("/v1/posts/rewrite", { text: "Breezy Cotton Tunic. Light and soft. Shop now!", kind: "shorter", productId: null, lang: "en" });
    expect(r3.json()).toEqual({ text: rewrite("Breezy Cotton Tunic. Light and soft. Shop now!", "shorter", { price: null, region: { currency: "USD", locale: "en-US" } }), fallback: "refused", capScope: null });
  });

  describe("Telegram typed changes", () => {
    let updateId = 50_000;
    const webhook = (body: unknown) => h.app.inject({ method: "POST", url: "/v1/webhooks/telegram", headers: { "x-telegram-bot-api-secret-token": TG_SECRET }, payload: body as object });
    const say = (chatId: number, text: string) => webhook({ update_id: updateId++, message: { message_id: updateId, chat: { id: chatId, type: "private" }, from: { id: chatId, first_name: "T" }, text } });
    const lastText = (chatId: number) => h.tg.to(chatId).at(-1)?.text ?? "";
    async function tap(chatId: number, label: string) {
      const m = [...h.tg.to(chatId)].reverse().find((x) => (x.buttons ?? []).flat().some((b) => b.text === label))!;
      const b = m.buttons!.flat().find((x) => x.text === label) as { callback_data: string };
      await webhook({ update_id: updateId++, callback_query: { id: `cb${updateId}`, from: { id: chatId }, message: { message_id: m.messageId, chat: { id: chatId, type: "private" } }, data: b.callback_data } });
    }

    it("go to the text engine as typed; when it fails, parseInstruction's rules answer", async () => {
      resetLinkTries();
      const t = await team();
      const chat = 990_001 + Math.floor(Math.random() * 1000);
      const code = TelegramLinkCodeSchema.parse((await t.as("owner").post("/v1/telegram/link-code")).json());
      await say(chat, `/start ${code.code}`);
      await generate(t.as("owner"), t.idea.id);
      const w = await get(t.as("owner"), t.idea.id);
      const sent = await t.as("owner").post(`/v1/posts/${t.idea.id}/submit`, { title: w.title, platforms: w.platforms, versions: w.versions, scheduledAt: w.scheduledAt });
      expect(sent.statusCode, sent.body).toBe(200);
      const before = (await get(t.as("owner"), t.idea.id)).captions.en;
      await tap(chat, "✏️ Edit");
      await say(chat, "mention that it is breathable");
      const after = (await get(t.as("owner"), t.idea.id)).captions.en;
      expect(after).toContain("(mention that it is breathable)");
      expect(lastText(chat)).toContain("(mention that it is breathable)");
      expect((await usage(h, t.ws.id)).some((u) => u.task === "post.rewrite")).toBe(true);
      // The model is down: the rules take the same kind of request.
      h.ai!.fake.failNext("unavailable", "unavailable", "unavailable");
      await tap(chat, "✏️ Edit again");
      await say(chat, "make it shorter");
      const ruled = (await get(t.as("owner"), t.idea.id)).captions.en;
      expect(ruled).not.toBe(after);
      expect(ruled).not.toContain("(make it shorter)");
      expect(before).not.toBe(after);
    });
  });
});
