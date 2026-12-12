import { expect, type Page } from "@playwright/test";

/* Seeded demo people (packages/db/src/seed/demo.ts): they sign in with the seed password. */
export const SEED_PASSWORD = "fashion-store-demo";
export const OWNER = { email: "nadia@fashionstore.example", name: "Nadia Ross" };
export const EDITOR = { email: "ryan@fashionstore.example", name: "Ryan Adams" };

export const uniqueEmail = (tag: string) => `${tag}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}@e2e.example`;

export async function logIn(page: Page, who: { email: string }, password = SEED_PASSWORD) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(who.email);
  await page.getByRole("textbox", { name: "Password" }).fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await expect(page).toHaveURL(/\/app$/, { timeout: 30_000 });
}

/** The last email of a kind to someone, from the e2e API's memory (apps/api/src/testing/e2e-server.ts). */
export async function lastEmail(page: Page, to: string, kind: "invite" | "reset-password" | "verify-email") {
  const res = await page.request.get(`/v1/test/emails?to=${encodeURIComponent(to)}&kind=${kind}`);
  expect(res.ok()).toBe(true);
  return (await res.json()) as { link: string; subject: string };
}
