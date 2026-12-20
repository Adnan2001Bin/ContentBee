import { expect, test } from "@playwright/test";
import { OWNER, logIn, resetTestKnobs } from "./helpers";

test.afterEach(async ({ request }) => resetTestKnobs(request));

/* B6 on the real API: moving a post is saved (not into the past), and "Generate next week" makes real idea posts.
   A5: the strategy agent (the e2e server's FakeLlm) plans them, each with a "why"; when the AI fails the simple plan
   stands in and the toast says so. */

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

test("(A5) the AI's week plan: each idea says why; a failing AI gives the simple plan and says so", async ({ page }) => {
  await logIn(page, OWNER);
  await page.goto("/app/calendar?date=2026-04-20");
  await page.getByRole("button", { name: "Generate next week" }).click();
  await expect(page.getByText(/The week is planned: \d+ post ideas for you to review\.$/)).toBeVisible({ timeout: 10_000 });
  await page.getByRole("radio", { name: "List" }).click();
  await page.getByRole("button", { name: /^Close-up of the fabric/ }).first().click();
  await expect(page.getByRole("dialog").getByText(/^Why this post:/)).toBeVisible();
  await page.keyboard.press("Escape");
  // No offer nobody set, nothing about another season.
  await expect(page.getByText(/30% off everything|Summer beach looks/)).toHaveCount(0);

  const fail = await page.request.post("/v1/test/ai/fail-next", { data: { failures: ["unavailable"] }, headers: { "x-cb-csrf": "1", origin: new URL(page.url()).origin } });
  expect(fail.ok()).toBe(true);
  await page.goto("/app/calendar?date=2026-04-27");
  await page.getByRole("button", { name: "Generate next week" }).click();
  await expect(page.getByText(/Simple plan: /)).toBeVisible({ timeout: 10_000 });
});
