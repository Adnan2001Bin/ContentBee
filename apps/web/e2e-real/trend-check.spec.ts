import { expect, test } from "@playwright/test";
import { OWNER, apiCall, logIn } from "./helpers";

/* (R3) The trend check on the real API with the e2e server's FakeLlm (never a paid model, never a platform page): with
   fresh signals where Reels lead on two Instagram pages, "Check now" on the Research page runs the check job; its ONE
   extra post is written and waits in Approvals, marked as the trend check's (where it was seen, that the approver
   decides, no promise of reach); a second check in the same window makes none; with only a mixed page, none at all. */
const knob = (page: import("@playwright/test").Page, strong: boolean, clear = false) => page.request.post("/v1/test/trends/signals", { data: { strong, clear }, headers: { "x-cb-csrf": "1", origin: "http://localhost:3200" } });

// the demo workspace as it was: no signals, no checks, no extra posts (the specs after this one see the seed)
test.afterAll(async ({ request }) => {
  await request.post("http://localhost:3200/v1/test/trends/signals", { data: { clear: true }, headers: { "x-cb-csrf": "1", origin: "http://localhost:3200" } });
});

test("trend check: Check now → one extra post waiting in Approvals; a repeat makes none", async ({ page }) => {
  test.setTimeout(120_000);
  await logIn(page, OWNER);
  expect((await knob(page, true)).ok()).toBe(true);
  await page.goto("/app/research");
  const card = page.getByTestId("trend-check");
  await expect(card).toBeVisible();
  await expect(card.getByTestId("trend-check-last")).toContainText("No check yet.");
  await card.getByRole("button", { name: "Check now" }).click();
  await expect(card.getByTestId("trend-check-last")).toContainText("Suggested an extra post for your approval", { timeout: 60_000 });
  const open = card.getByRole("link", { name: "Open in Approvals" });
  await expect(open).toBeVisible();
  // the same window again: the window's check, never a second post
  await card.getByRole("button", { name: "Check now" }).click();
  await expect(card.getByTestId("trend-check-last")).toContainText("Suggested an extra post for your approval");

  await open.click();
  await expect(page).toHaveURL(/\/app\/approvals\?post=/);
  const trend = page.getByTestId("trend-post");
  // the text job writes the post a moment after the check
  await expect(trend).toBeVisible({ timeout: 60_000 });
  await expect(trend).toContainText("Extra post from the trend check");
  await expect(trend).toContainText("You approve it first");
  await expect(trend).toContainText("From your browser");
  await expect(trend).toContainText("reach isn't promised");
  const posts = (await apiCall(page, "GET", "/v1/posts")).body as { plan?: { trend?: unknown } | null; status: string }[];
  const extra = posts.filter((p) => p.plan?.trend);
  expect(extra).toHaveLength(1);
  expect(extra[0].status).toBe("review");
});

test("trend check: a weak trend (one mixed page) makes no extra post and says why", async ({ page }) => {
  test.setTimeout(60_000);
  await logIn(page, OWNER);
  expect((await knob(page, false)).ok()).toBe(true);
  await page.goto("/app/research");
  const card = page.getByTestId("trend-check");
  await card.getByRole("button", { name: "Check now" }).click();
  await expect(card.getByTestId("trend-check-last")).toContainText(/not strong enough|No trend/i, { timeout: 30_000 });
  await expect(card.getByRole("link", { name: "Open in Approvals" })).toHaveCount(0);
});
