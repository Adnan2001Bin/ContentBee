import { expect, test } from "@playwright/test";
import { OWNER, logIn } from "./helpers";

/* B6 on the real API: moving a post is saved (not into the past), and "Generate next week" makes real idea posts. */

test("move a post with the form; it stays moved after a reload", async ({ page }) => {
  await logIn(page, OWNER);
  await page.goto("/app/calendar?date=2026-04-06");
  await page.getByRole("radio", { name: "List" }).click();
  await page.getByRole("button", { name: /^Friday style tips/ }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByLabel("Day").fill("2026-04-09");
  await sheet.getByLabel("Time").selectOption("20");
  await sheet.getByRole("button", { name: "Move", exact: true }).click();
  await expect(page.locator("#day-2026-04-09").getByRole("button", { name: /^Friday style tips/ })).toBeVisible();
  await page.reload();
  await page.getByRole("radio", { name: "List" }).click();
  await expect(page.locator("#day-2026-04-09").getByRole("button", { name: /^Friday style tips/ })).toBeVisible();
});

test("generate next week adds idea posts that are still there after a reload", async ({ page }) => {
  await logIn(page, OWNER);
  await page.goto("/app/calendar?date=2026-04-13");
  await page.getByRole("button", { name: "Generate next week" }).click();
  await expect(page.getByText(/The week is planned: \d+ post ideas/)).toBeVisible({ timeout: 10_000 });
  await page.reload();
  await page.getByRole("radio", { name: "List" }).click();
  await expect(page.getByText("Idea").first()).toBeVisible();
});
