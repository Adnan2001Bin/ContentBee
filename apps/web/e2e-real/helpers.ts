import { crc32, deflateSync } from "node:zlib";
import { expect, type Cookie, type Page } from "@playwright/test";

/* Seeded demo people (packages/db/src/seed/demo.ts): they sign in with the seed password. */
export const SEED_PASSWORD = "fashion-store-demo";
export const OWNER = { email: "nadia@fashionstore.example", name: "Nadia Ross" };
export const EDITOR = { email: "ryan@fashionstore.example", name: "Ryan Adams" };

export const uniqueEmail = (tag: string) => `${tag}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}@e2e.example`;

/** Session cookies by email: the suite signs the same people in many times, and sign-in is rate limited
 *  (10 per 10 minutes per address and IP). A saved session is reused while the server still accepts it. */
const sessions = new Map<string, Cookie[]>();

export async function logIn(page: Page, who: { email: string }, password = SEED_PASSWORD) {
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
  await expect(page).toHaveURL(/\/app$/, { timeout: 30_000 });
  if (password === SEED_PASSWORD) sessions.set(who.email, await page.context().cookies());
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
