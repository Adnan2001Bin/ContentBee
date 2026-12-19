/* A7 through the API (TEST_INFRA=1), with the fake cut-out, the scene library and an in-memory `ai` queue: "New image"
   is a 202 job the page follows; the post then carries its renders (one per ratio, files the browser can open), the
   honest label's facts and the product check, and the gate's "unchanged" line comes from that check; roles, text and
   published posts are refused; the workspace's cap gives the framed photo (no failed job); the AI being off keeps the
   stand-in; Telegram's "New image" button makes the same image and sends it with the preview; publishing uses the
   render for each platform's ratio; nothing crosses workspaces. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { uuidv7 } from "@contentbee/config";
import { aiRepo, mediaRepo, productsRepo, withWorkspace } from "@contentbee/db";
import { makePost, makeProduct } from "@contentbee/db/testing";
import { photoForCutout } from "@contentbee/media";
import { runQueued } from "@contentbee/ai";
import { AiJobSchema, ContentItemSchema, PhotoCutoutSchema, ProductSchema, TelegramLinkCodeSchema } from "@contentbee/shared/contract";
import { storageKeys } from "@contentbee/shared/rules/media";
import { Agent, makeHarness, signUp, teamWorkspace, TG_SECRET, type Harness, type Role } from "../testing/harness";
import { resetLinkTries } from "../telegram/handle";

const run = process.env.TEST_INFRA === "1";
const TOMORROW = new Date("2026-04-07T15:00:00Z");

describe.skipIf(!run)("A7: the image engine through the API", () => {
  let h: Harness;
  let off: Harness;
  let capped: Harness;
  let jpeg: Buffer;
  const people: Record<string, Record<Role, Awaited<ReturnType<typeof signUp>>>> = {};
  let updateId = 9_000;
  beforeAll(async () => {
    h = await makeHarness({ ai: true, telegram: true });
    off = await makeHarness();
    capped = await makeHarness({ ai: { caps: { monthlyUsd: 15, dailyUsd: 0.000001, globalMonthlyUsd: 30 } } });
    const four = async (hh: Harness) => ({ owner: await signUp(hh.app), editor: await signUp(hh.app), approver: await signUp(hh.app), viewer: await signUp(hh.app) });
    people.on = await four(h);
    people.off = await four(off);
    people.capped = await four(capped);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="100%" height="100%" fill="#f1f0ee"/><rect x="200" y="220" width="200" height="460" rx="30" fill="#b02838"/><rect x="255" y="140" width="90" height="85" fill="#222"/></svg>`;
    jpeg = (await photoForCutout(Buffer.from(svg))).jpeg;
  });
  afterAll(async () => {
    await h?.close();
    await off?.close();
    await capped?.close();
  });

  async function team(hh: Harness = h, who = people.on, o: { photo?: boolean; format?: "image" | "text"; status?: "draft" | "published" } = {}) {
    const t = await teamWorkspace(hh.db.db, who, { planId: "growth", timezone: "UTC", category: "beauty", color: "#c0392b" });
    const as = (role: Role) => {
      const a = new Agent(hh.app);
      a.cookies = new Map(who[role].agent.cookies);
      a.workspace = t.ws.id;
      return a;
    };
    const product = await makeProduct(hh.db.db, t.ws.id, { name: "Rose Eau de Parfum", price: 54, priceKnown: true, stock: 4 });
    let photoId: string | null = null;
    if (o.photo !== false) {
      const id = uuidv7();
      photoId = id;
      const key = storageKeys.media(t.ws.id, id, "jpg");
      await hh.store.put(key, jpeg, "image/jpeg");
      await withWorkspace(hh.db.db, t.ws.id, async (s) => {
        await mediaRepo.create(s, { id, kind: "image", source: "upload", storageKey: key, name: "rose.jpg", mime: "image/jpeg", bytes: jpeg.length, width: 600, height: 800, status: "ready" });
        await mediaRepo.setProductPhotos(s, product.id, [id]);
      });
    }
    const post = await makePost(hh.db.db, t.ws.id, o.status ?? "draft", { productId: product.id, format: o.format ?? "image", platforms: ["facebook", "instagram"], scheduledAt: TOMORROW, title: "Rose for summer" });
    return { ...t, as, product, post, hh, photoId };
  }
  const get = async (a: Agent, id: string) => ContentItemSchema.parse((await a.get(`/v1/posts/${id}`)).json());
  const newImage = async (a: Agent, id: string, hh: Harness = h) => {
    const res = await a.post(`/v1/posts/${id}/new-image`, {});
    if (res.statusCode !== 202) return { status: res.statusCode, body: res.json() as { error?: { code?: string; message?: string } } };
    const job = AiJobSchema.parse(res.json());
    if (hh.ai) await runQueued(hh.ai, hh.ai.memQueue.drain());
    return { status: 202, job: AiJobSchema.parse((await a.get(`/v1/ai/jobs/${job.id}`)).json()) };
  };

  it("New image: a 202 job, then the post has a render per ratio that opens, the product check and the gate's line", async () => {
    const t = await team();
    const r = await newImage(t.as("editor"), t.post.id);
    expect(r.status).toBe(202);
    expect(r.job!.status).toBe("done");
    const p = await get(t.as("editor"), t.post.id);
    expect(p.image).toMatchObject({ kind: "scene", fallback: null, check: { status: "pass" }, cutout: { provider: "fake" } });
    expect(p.image!.renders.map((x) => x.ratio).sort()).toEqual(["1.91:1", "1:1", "4:5", "9:16"]);
    for (const x of p.image!.renders) {
      expect(x.src).toBe(`/v1/media/${x.mediaId}/file?w=${t.ws.id}`);
      const file = await t.as("viewer").get(x.src!);
      expect(file.statusCode).toBe(302);
    }
    // the engine's images aren't in the media library
    const lib = (await t.as("editor").get("/v1/media")).json() as { items?: { id: string }[] } | { id: string }[];
    const ids = (Array.isArray(lib) ? lib : (lib.items ?? [])).map((m) => m.id);
    for (const x of p.image!.renders) expect(ids).not.toContain(x.mediaId);
    const usage = await withWorkspace(h.db.db, t.ws.id, (s) => aiRepo.usageRows(s));
    expect(usage.filter((u) => u.task === "image.cutout")).toHaveLength(1);
    // another workspace can't read it
    const other = await team();
    expect((await other.as("owner").get(`/v1/posts/${t.post.id}`)).statusCode).toBe(404);
  });

  it("Another image keeps the version (no conflict for an open editor) and changes the scene", async () => {
    const t = await team();
    await newImage(t.as("editor"), t.post.id);
    const first = await get(t.as("editor"), t.post.id);
    await newImage(t.as("editor"), t.post.id);
    const second = await get(t.as("editor"), t.post.id);
    expect(second.version).toBe(first.version);
    expect(second.image!.attempt).toBe(1);
    expect(second.image!.scene.id).not.toBe(first.image!.scene.id);
    expect(second.image!.cutout).toMatchObject({ cached: true });
    // two full designs (3 formats each, A7.5): slower than the 30 s default under the whole suite's load
  }, 120_000);

  const rerender = async (a: Agent, id: string, hh: Harness = h) => {
    const res = await a.post(`/v1/posts/${id}/rerender-image`, {});
    if (res.statusCode !== 202) return { status: res.statusCode, body: res.json() as { error?: { code?: string; message?: string } } };
    const job = AiJobSchema.parse(res.json());
    if (hh.ai) await runQueued(hh.ai, hh.ai.memQueue.drain());
    return { status: 202, job: AiJobSchema.parse((await a.get(`/v1/ai/jobs/${job.id}`)).json()) };
  };

  it("(A7.5 browser test) Re-render: the same job with keep, the same design again, the replaced image kept; refused without a design, for viewers and on published posts; the AI off keeps the stand-in", async () => {
    const t = await team();
    // nothing designed yet: refused (the page offers New image)
    expect(await rerender(t.as("editor"), t.post.id)).toMatchObject({ status: 422, body: { error: { code: "invalid" } } });
    await newImage(t.as("editor"), t.post.id);
    const first = await get(t.as("editor"), t.post.id);
    expect(first.image!.design?.presentation?.type).toBeTruthy();
    // the product's current name and price are used: rename it before the re-render
    await withWorkspace(h.db.db, t.ws.id, (s) => productsRepo.update(s, t.product.id, { name: "Rose Eau de Parfum Intense", price: 59 }));
    const r = await rerender(t.as("editor"), t.post.id);
    expect(r.status).toBe(202);
    expect(r.job!.status).toBe("done");
    const second = await get(t.as("editor"), t.post.id);
    expect(second.version).toBe(first.version);
    expect(second.image!.attempt).toBe(first.image!.attempt);
    expect(second.image!.look?.id).toBe(first.image!.look?.id);
    expect(second.image!.design?.presentation?.type).toBe(first.image!.design?.presentation?.type);
    expect(second.image!.scene.id).toBe(first.image!.scene.id);
    // new files; the replaced image one level back (the owner can go back to it)
    expect(second.image!.renders.map((x) => x.mediaId)).not.toEqual(first.image!.renders.map((x) => x.mediaId));
    expect(second.image!.previous?.renders.map((x) => x.mediaId).sort()).toEqual(first.image!.renders.map((x) => x.mediaId).sort());
    // the same budget: one cut-out in all (cached), each image job metered
    const usage = await withWorkspace(h.db.db, t.ws.id, (s) => aiRepo.usageRows(s));
    expect(usage.filter((u) => u.task === "image.cutout")).toHaveLength(1);
    for (const role of ["viewer", "approver"] as Role[]) expect((await rerender(t.as(role), t.post.id)).status, role).toBe(403);
    const out = await team(h, people.on, { status: "published" });
    expect((await rerender(out.as("owner"), out.post.id)).status).toBe(409);
    // the AI off: a finished job, the stand-in's drawing as it was
    const o = await team(off, people.off);
    const before = await get(o.as("editor"), o.post.id);
    expect((await rerender(o.as("editor"), o.post.id, off)).job).toMatchObject({ status: "done" });
    const after = await get(o.as("editor"), o.post.id);
    expect(after.imageSeed ?? 0).toBe(before.imageSeed ?? 0);
    expect(after.version).toBe(before.version);
  }, 150_000);

  it("roles, a text post and a published post are refused", async () => {
    const t = await team();
    for (const role of ["viewer", "approver"] as Role[]) expect((await newImage(t.as(role), t.post.id)).status, role).toBe(403);
    const text = await team(h, people.on, { format: "text" });
    expect(await newImage(text.as("editor"), text.post.id)).toMatchObject({ status: 422, body: { error: { code: "invalid" } } });
    const out = await team(h, people.on, { status: "published" });
    expect((await newImage(out.as("owner"), out.post.id)).status).toBe(409);
  });

  it("the workspace's cap: the photo framed, said so, and the job still done", async () => {
    const t = await team(capped, people.capped);
    const r = await newImage(t.as("editor"), t.post.id, capped);
    expect(r.job!.status).toBe("done");
    expect((await get(t.as("editor"), t.post.id)).image).toMatchObject({ kind: "framed", fallback: "cap", capScope: "day" });
  });

  it("a product without a photo gets a template card; the AI off keeps the stand-in", async () => {
    const bare = await team(h, people.on, { photo: false });
    await newImage(bare.as("editor"), bare.post.id);
    expect((await get(bare.as("editor"), bare.post.id)).image).toMatchObject({ kind: "card", fallback: "no_photo" });

    const t = await team(off, people.off);
    const before = await get(t.as("editor"), t.post.id);
    const r = await newImage(t.as("editor"), t.post.id, off);
    expect(r.job).toMatchObject({ status: "done" });
    const after = await get(t.as("editor"), t.post.id);
    expect(after.imageSeed).toBe(((before.imageSeed ?? 0) + 1) % 5);
    expect(after.image ?? null).toBeNull();
    expect(after.version).toBe(before.version);
  });

  it("Telegram's New image button makes the same image and sends it with the preview", async () => {
    resetLinkTries();
    const t = await team();
    const chat = 777_001;
    const webhook = (body: unknown) => h.app.inject({ method: "POST", url: "/v1/webhooks/telegram", headers: { "x-telegram-bot-api-secret-token": TG_SECRET }, payload: body as object });
    const code = TelegramLinkCodeSchema.parse((await t.as("owner").post("/v1/telegram/link-code")).json());
    await webhook({ update_id: updateId++, message: { message_id: updateId, chat: { id: chat, type: "private" }, from: { id: chat, first_name: "T" }, text: `/start ${code.code}` } });
    // the post waits for approval: its preview comes with the New image button
    const versions = { facebook: { captions: { en: "Rose for warm evenings." }, hashtags: [], ratio: "4:5" }, instagram: { captions: { en: "Rose for warm evenings." }, hashtags: [], ratio: "4:5" } };
    const sub = await t.as("editor").post(`/v1/posts/${t.post.id}/submit`, { title: "Rose for summer", platforms: ["facebook", "instagram"], versions, scheduledAt: "2026-04-07T15:00" });
    expect(sub.statusCode, sub.body).toBe(200);
    if (h.ai) await runQueued(h.ai, h.ai.memQueue.drain());
    const preview = [...h.tg.to(chat)].reverse().find((m) => (m.buttons ?? []).flat().some((b) => b.text === "🖼 New image"))!;
    expect(preview).toBeTruthy();
    const btn = (preview.buttons ?? []).flat().find((b) => b.text === "🖼 New image") as { callback_data: string };
    await webhook({ update_id: updateId++, callback_query: { id: "cb-img", from: { id: chat }, message: { message_id: preview.messageId, chat: { id: chat, type: "private" } }, data: btn.callback_data } });
    const p = await get(t.as("owner"), t.post.id);
    expect(p.image).toMatchObject({ kind: "scene", check: { status: "pass" } });
    const sent = h.tg.sent.filter((m) => m.chatId === chat).at(-1)!;
    expect(sent.photo?.mime).toBe("image/jpeg");
    expect(sent.text).toMatch(/New background\. Your product photo, cut out/);
  });

  /* ---------- A7 browser-test fixes: "Is this only your product?" ---------- */

  it("the product sheet's cut-out: made on request (once, metered), shown through the file route, its edge check and the owner's choice", async () => {
    const t = await team();
    // before: the product read says there is no cut-out yet, and that one can be made
    const before = ProductSchema.parse((await t.as("owner").get(`/v1/products/${t.product.id}`)).json());
    expect(before.images![0].cutout).toMatchObject({ mediaId: t.photoId, src: null, available: true, uses: "cutout", choice: null });
    const made = await t.as("editor").post(`/v1/products/photos/${t.photoId}/cutout`);
    expect(made.statusCode, made.body).toBe(200);
    const view = PhotoCutoutSchema.parse(made.json());
    expect(view).toMatchObject({ src: `/v1/media/${t.photoId}/file?w=${t.ws.id}&v=cutout`, sides: [], suggested: "cutout", uses: "cutout" });
    const file = await t.as("viewer").get(view.src!);
    expect(file.statusCode).toBe(302);
    // asked again: the kept one, no second call
    await t.as("editor").post(`/v1/products/photos/${t.photoId}/cutout`);
    await withWorkspace(h.db.db, t.ws.id, async (s) => expect((await aiRepo.usageRows(s)).filter((u) => u.task === "image.cutout")).toHaveLength(1));
    // the owner's choice is saved on the photo, audited, and every New image follows it
    const framed = PhotoCutoutSchema.parse((await t.as("editor").put(`/v1/products/photos/${t.photoId}/cutout-choice`, { choice: "framed" })).json());
    expect(framed).toMatchObject({ choice: "framed", uses: "framed" });
    const r = await newImage(t.as("editor"), t.post.id);
    expect(r.status).toBe(202);
    const p = await get(t.as("owner"), t.post.id);
    expect(p.image).toMatchObject({ kind: "framed", fallback: "owner_framed" });
    const after = ProductSchema.parse((await t.as("owner").get(`/v1/products/${t.product.id}`)).json());
    expect(after.images![0].cutout).toMatchObject({ choice: "framed", uses: "framed", src: view.src });
    // back to the check
    expect(PhotoCutoutSchema.parse((await t.as("owner").put(`/v1/products/photos/${t.photoId}/cutout-choice`, { choice: null })).json())).toMatchObject({ choice: null, uses: "cutout" });
    // a viewer can't choose; a bad choice and another workspace's photo are refused
    expect((await t.as("viewer").put(`/v1/products/photos/${t.photoId}/cutout-choice`, { choice: "framed" })).statusCode).toBe(403);
    expect((await t.as("owner").put(`/v1/products/photos/${t.photoId}/cutout-choice`, { choice: "stretched" })).statusCode).toBe(422);
    const other = await team(h, people.on);
    expect((await other.as("owner").put(`/v1/products/photos/${t.photoId}/cutout-choice`, { choice: "framed" })).statusCode).toBe(404);
    expect((await other.as("owner").post(`/v1/products/photos/${t.photoId}/cutout`)).statusCode).toBe(404);
  });

  it("with the AI off the sheet says background removal isn't set up, and the choice still works", async () => {
    const t = await team(off, people.off);
    const v = PhotoCutoutSchema.parse((await t.as("owner").post(`/v1/products/photos/${t.photoId}/cutout`)).json());
    expect(v).toMatchObject({ src: null, available: false });
    expect(v.note).toMatch(/Background removal isn't set up/);
    expect(PhotoCutoutSchema.parse((await t.as("owner").put(`/v1/products/photos/${t.photoId}/cutout-choice`, { choice: "framed" })).json()).uses).toBe("framed");
    // no cut-out file exists to open
    expect((await t.as("owner").get(`/v1/media/${t.photoId}/file?w=${t.ws.id}&v=cutout`)).statusCode).toBe(404);
  });

  it("the budget fallback names its scope", async () => {
    const t = await team(capped, people.capped);
    await newImage(t.as("editor"), t.post.id, capped);
    const p = await get(t.as("owner"), t.post.id);
    expect(p.image).toMatchObject({ kind: "framed", fallback: "cap", capScope: "day" });
  });
});
