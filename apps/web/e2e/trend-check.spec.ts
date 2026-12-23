import { expect, test, type Page } from "@playwright/test";

/* (R3) The trend check on the mock: with two fresh trend pages read, "Check now" on the Research page makes ONE extra
   post that waits in Approvals marked "Trend check" (where it was seen, that the approver decides, no promise of
   reach); a second check in the same window makes none; findings say where they came from; the switch in Settings
   turns the check off. */
async function scenario(page: Page, button: string) {
  await page.getByRole("button", { name: "Open the scenario panel" }).click();
  await page.getByRole("dialog").getByRole("button", { name: button }).click();
  await page.keyboard.press("Escape");
}

async function readTwoPages(page: Page) {
  await page.goto("/app/settings?tab=trends");
  await page.getByRole("button", { name: "Open the scenario panel" }).click();
  await page.getByRole("switch", { name: "Keep changes after reload" }).click();
  await page.keyboard.press("Escape");
  const tag = page.getByRole("textbox", { name: "Add a hashtag" });
  for (const h of ["linen", "summerdress", "slowfashion", "boutique", "ootd"]) {
    await tag.fill(h);
    await tag.press("Enter");
  }
  const handle = page.getByRole("textbox", { name: "Handle or page name" });
  for (const h of ["rival_shop", "other.shop"]) {
    await handle.fill(h);
    await handle.press("Enter");
  }
  await page.getByRole("button", { name: "Save picks" }).click();
  await expect(page.getByText("Picks saved")).toBeVisible();
  await page.getByRole("region", { name: "Trend reading" }).getByRole("switch", { name: "Read trends in my browser" }).click();
  await scenario(page, "Read a trend page now");
  await scenario(page, "Read a trend page now");
}

test("trend check: Check now → one extra post in Approvals (marked, for approval) → a repeat makes none", async ({ page }) => {
  await readTwoPages(page);
  await page.goto("/app/research");
  // each finding says where it came from
  await expect(page.getByTestId("finding-origin").filter({ hasText: /From the web|Your results|Holiday calendar|From your browser/ }).first()).toBeVisible();
  const card = page.getByTestId("trend-check");
  await expect(card).toBeVisible();
  await expect(card.getByRole("heading", { name: "Trend check" })).toBeVisible();
  await expect(card.getByTestId("trend-check-last")).toContainText("No check yet.");
  await card.getByRole("button", { name: "Check now" }).click();
  await expect(card.getByTestId("trend-check-last")).toContainText("Suggested an extra post for your approval");
  // a second check in the same window: no second post
  await card.getByRole("button", { name: "Check now" }).click();
  await expect(page.getByText(/^Suggested an extra post/).first()).toBeVisible();

  await card.getByRole("link", { name: "Open in Approvals" }).click();
  await expect(page).toHaveURL(/\/app\/approvals\?post=/);
  const trend = page.getByTestId("trend-post");
  await expect(trend).toBeVisible();
  await expect(trend).toContainText("Extra post from the trend check");
  await expect(trend).toContainText("You approve it first");
  await expect(trend).toContainText("From your browser");
  await expect(trend).toContainText("reach isn't promised");
  // only one extra post exists
  await expect(page.getByTestId("trend-post")).toHaveCount(1);
});

test("Settings: the trend check switch turns it off (the Research card says so, no Check now)", async ({ page }) => {
  await page.goto("/app/settings?tab=trends");
  await page.getByRole("button", { name: "Open the scenario panel" }).click();
  await page.getByRole("switch", { name: "Keep changes after reload" }).click();
  await page.keyboard.press("Escape");
  const sw = page.getByRole("switch", { name: "Check for strong trends twice a week" });
  await expect(sw).toBeChecked();
  await sw.click();
  await expect(sw).not.toBeChecked();
  await page.goto("/app/research");
  const card = page.getByTestId("trend-check");
  await expect(card).toContainText("The trend check is off.");
  await expect(card.getByRole("button", { name: "Check now" })).toHaveCount(0);
});

test("the scenario panel runs the check; with nothing read it says why and makes no post", async ({ page }) => {
  await page.goto("/app/research");
  await scenario(page, "Run the trend check now");
  await expect(page.getByTestId("trend-check").getByTestId("trend-check-last")).toContainText("No platform signals were read this week");
});
