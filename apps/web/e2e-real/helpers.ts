import { readFileSync } from "node:fs";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { expect, type APIRequestContext, type Cookie, type Page } from "@playwright/test";

/* Seeded demo people (packages/db/src/seed/demo.ts): they sign in with the seed password. */
export const SEED_PASSWORD = "fashion-store-demo";
export const OWNER = { email: "nadia@fashionstore.example", name: "Nadia Ross" };
export const EDITOR = { email: "ryan@fashionstore.example", name: "Ryan Adams" };

export const uniqueEmail = (tag: string) => `${tag}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}@e2e.example`;

/** Session cookies by email: the suite signs the same people in many times, and sign-in is rate limited
 *  (10 per 10 minutes per address and IP). A saved session is reused while the server still accepts it. */
const sessions = new Map<string, Cookie[]>();

/** (CI e2e) The e2e API's test settings back to their defaults (AI caps, delay, queued AI or platform failures, the
 *  photo reading, Telegram chat limits): a test that timed out before its own `finally` leaks nothing. Called by
 *  logIn and after each test of the specs that change them. */
export async function resetTestKnobs(request: APIRequestContext, baseURL = "http://localhost:3200") {
  const res = await request.post(`${baseURL}/v1/test/reset`, { headers: { "x-cb-csrf": "1", origin: baseURL }, timeout: 15_000 });
  expect(res.ok(), `test reset: ${res.status()}`).toBe(true);
}

export async function logIn(page: Page, who: { email: string }, password = SEED_PASSWORD) {
  await resetTestKnobs(page.request);
  const saved = sessions.get(who.email);
  if (saved && password === SEED_PASSWORD) {
    await page.context().addCookies(saved);
    if ((await page.request.get("/v1/session")).ok()) {
      await page.goto("/app");
      await expect(page).toHaveURL(/\/app$/, { timeout: 30_000 });
      return;
    }
    sessions.delete(who.email);
    await page.context().clearCookies();
  }
  await page.goto("/login");
  await page.getByLabel("Email").fill(who.email);
  await page.getByRole("textbox", { name: "Password" }).fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  // (B11a) a new owner who hasn't added a card yet lands on the plan page
  await expect(page).toHaveURL(/\/(app|start)$/, { timeout: 30_000 });
  if (password === SEED_PASSWORD) sessions.set(who.email, await page.context().cookies());
}

/** (B11a) A Luhn-valid test card no other test used (one free trial per card): the fake provider accepts it. */
export function testCard(): string {
  const body = `42${String(Date.now()).slice(-8)}${String(Math.floor(Math.random() * 1e5)).padStart(5, "0")}`;
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    let d = Number(body[body.length - 1 - i]);
    if (i % 2 === 0) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return `${body}${(10 - (sum % 10)) % 10}`;
}

/** (B11a) After sign-up: the plan page → the fake provider's test checkout → onboarding, with the 14-day trial. */
export async function startTrial(page: Page, plan = "Growth", card = testCard()) {
  await expect(page).toHaveURL(/\/start/, { timeout: 30_000 });
  await page.getByRole("button", { name: `Start 14-day free trial on ${plan}` }).click();
  await expect(page).toHaveURL(/\/checkout\/fake\?session=/, { timeout: 30_000 });
  await page.getByLabel("Card number").fill(card);
  await page.getByRole("button", { name: /Start free trial/ }).click();
  await expect(page).toHaveURL(/\/onboarding/, { timeout: 30_000 });
}

/** The last email of a kind to someone, from the e2e API's memory (apps/api/src/testing/e2e-server.ts). */
export async function lastEmail(page: Page, to: string, kind: "invite" | "reset-password" | "verify-email") {
  const res = await page.request.get(`/v1/test/emails?to=${encodeURIComponent(to)}&kind=${kind}`);
  expect(res.ok()).toBe(true);
  return (await res.json()) as { link: string; subject: string };
}

/** The demo's post ids by title (real ids are UUIDs), read through the signed-in page. */
export async function postIds(page: Page): Promise<Record<string, string>> {
  return page.evaluate(async () => {
    const s = await (await fetch("/v1/session", { headers: { "x-cb-csrf": "1" } })).json();
    const posts: { id: string; title: string }[] = await (await fetch("/v1/posts", { headers: { "x-cb-csrf": "1", "x-workspace": s.workspace.id } })).json();
    return Object.fromEntries(posts.map((p) => [p.title, p.id]));
  });
}

/** A solid-colour PNG (photos for upload tests; the e2e server's AI is FakeLlm). */
export function solidPng(w: number, h: number, rgb: [number, number, number]): Buffer {
  return pixelPng(w, h, () => rgb);
}

/** (A7) A studio-style product photo: a coloured block (the product) on a light background. */
export function productPng(w = 300, h = 400, color: [number, number, number] = [176, 40, 56]): Buffer {
  return pixelPng(w, h, (x, y) => (x > w * 0.3 && x < w * 0.7 && y > h * 0.2 && y < h * 0.85 ? color : [241, 240, 238]));
}

function pixelPng(w: number, h: number, at: (x: number, y: number) => [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const raw = Buffer.concat(Array.from({ length: h }, (_, y) => Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w * 3 }, (_, i) => at(Math.floor(i / 3), y)[i % 3]))])));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** (A8 re-test 2) A call to the real API from the page (its session and workspace). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each test reads the fields it needs
export async function apiCall(page: Page, method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  return page.evaluate(
    async ([method, path, body]) => {
      const s = await (await fetch("/v1/session", { headers: { "x-cb-csrf": "1" } })).json();
      const h: Record<string, string> = { "x-cb-csrf": "1", "x-workspace": s.workspace.id, ...(body !== undefined ? { "content-type": "application/json" } : {}) };
      const r = await fetch(path as string, { method: method as string, headers: h, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
      return { status: r.status, body: await r.json().catch(() => null) };
    },
    [method, path, body] as const,
  );
}

/** (A7.5 fix 1) After the AI writes a post's captions it queues the post's first image (a few seconds of rendering on
 *  this server). Saving the image re-runs the quality gate, so a test that then saves, reloads or reads the review must
 *  wait for it: until the post has its image (or can't get one: a text post, or the owner's own photos). */
export async function firstImageSettled(page: Page, postId: string, timeout = 90_000): Promise<void> {
  const start = Date.now();
  for (;;) {
    const r = await apiCall(page, "GET", `/v1/posts/${postId}`);
    const p = r.body as { format?: string; image?: unknown; media?: unknown[] } | null;
    if (r.status === 200 && p && (p.image || p.format === "text" || (p.media?.length ?? 0) > 0)) return;
    if (Date.now() - start > timeout) throw new Error(`The post's first image wasn't ready after ${timeout} ms (status ${r.status}).`);
    await page.waitForTimeout(500);
  }
}

/** (V1) The tiny committed test video (2.6 KB, 4 s, 108×192 H.264; made with FFmpeg). */
export const OWN_VIDEO = path.join(__dirname, "..", "e2e", "fixtures", "own-video.mp4");

/** (V1) Uploads the owner's own video the way the browser does (start, PUT to storage, complete). Returns the media. */
export async function uploadOwnVideo(page: Page): Promise<{ id: string; seconds: number; codec: string; width: number; height: number }> {
  const bytes = [...readFileSync(OWN_VIDEO)];
  const r = await page.evaluate(async (bytes) => {
    const s = await (await fetch("/v1/session", { headers: { "x-cb-csrf": "1" } })).json();
    const h = { "x-cb-csrf": "1", "x-workspace": s.workspace.id, "content-type": "application/json" };
    const body = new Uint8Array(bytes);
    const started = await (await fetch("/v1/media/uploads", { method: "POST", headers: h, body: JSON.stringify({ kind: "video", name: "own-video.mp4", mime: "video/mp4", bytes: body.length }) })).json();
    const put = await fetch(started.upload.url, { method: "PUT", headers: { ...started.upload.headers, "content-type": "video/mp4" }, body });
    if (!put.ok) return { status: put.status, body: null };
    const done = await fetch(`/v1/media/${started.media.id}/complete`, { method: "POST", headers: h, body: "{}" });
    return { status: done.status, body: await done.json() };
  }, bytes);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body;
}

/** (V1) A Reel waiting for approval with the owner's own video on it (ContentBee doesn't make videos). Returns the
 *  post and its video. */
export async function reelInReview(page: Page, title: string): Promise<{ id: string; mediaId: string }> {
  const made = (await apiCall(page, "POST", "/v1/posts", { start: "blank" })).body as { id: string; scheduledAt: unknown };
  const ws = (await apiCall(page, "GET", "/v1/workspace")).body as { languages: { default: string } };
  const video = await uploadOwnVideo(page);
  const v = { captions: { [ws.languages.default]: "We packed every order by hand this week. Thank you for being here." }, hashtags: [], ratio: "9:16" };
  const draft = { title, platforms: ["facebook", "instagram"], versions: { facebook: v, instagram: v }, scheduledAt: made.scheduledAt, media: [video.id] };
  const saved = await apiCall(page, "PUT", `/v1/posts/${made.id}`, draft);
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  expect(saved.body.format).toBe("reel");
  const sub = await apiCall(page, "POST", `/v1/posts/${made.id}/submit`, draft);
  expect(sub.status, JSON.stringify(sub.body)).toBe(200);
  return { id: made.id, mediaId: video.id };
}
