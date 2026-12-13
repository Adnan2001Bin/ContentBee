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
