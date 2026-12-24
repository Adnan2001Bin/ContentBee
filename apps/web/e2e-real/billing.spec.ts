import { expect, test, type Page } from "@playwright/test";
import { OWNER, logIn, testCard, uniqueEmail } from "./helpers";

/* B11a on the real API with the fake payment provider: the plan page and test checkout (a declined card, then a test
   card), the trial on the Billing page, the post limit's three choices and a top-up, cancel → read-only (the dev
   fast-forward) → resubscribe without a second trial, and Starter's locked features. */

async function signUp(page: Page, name = "Billie Tester") {
  await page.goto("/signup");
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Email").fill(uniqueEmail("billing"));
  await page.getByLabel("Password", { exact: true }).fill("a long enough passphrase");
  await page.getByRole("checkbox", { name: /I agree to the Terms/ }).check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/start/, { timeout: 30_000 });
}

test("sign-up → plan page → test checkout (declined, then a test card) → trial; limits, top-up, cancel, read-only, resubscribe", async ({ page }) => {
  test.setTimeout(180_000);
  await signUp(page);
  await expect(page.getByRole("heading", { level: 1, name: "Start your 14-day free trial" })).toBeVisible();
  // (fix 1) the approved plan cards from the plan data
  await expect(page.getByText("Posted from your own browser").first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Comment replies you approve").first()).toBeVisible();
  await expect(page.getByText("Client approval links")).toHaveCount(0);
  // without a card the app sends the owner back to the plan page
  await page.goto("/onboarding");
  await expect(page).toHaveURL(/\/start/, { timeout: 15_000 });

  await page.getByRole("button", { name: "Start 14-day free trial on Growth" }).click();
  await expect(page).toHaveURL(/\/checkout\/fake\?session=/);
  await expect(page.getByText("Test checkout.")).toBeVisible();
  await page.getByLabel("Card number").fill("4000 0000 0000 0002");
  await page.getByRole("button", { name: /Start free trial/ }).click();
  await expect(page.getByRole("alert").filter({ hasText: /declined/i })).toBeVisible();
  const card = testCard();
  await page.getByLabel("Card number").fill(card);
  await page.getByRole("button", { name: /Start free trial/ }).click();
  await expect(page).toHaveURL(/\/onboarding/, { timeout: 30_000 });

  await page.goto("/app/billing");
  await expect(page.getByText("14 days left", { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/First charge:/)).toBeVisible();
  await expect(page.getByText("Test tools (development only)")).toBeVisible();

  // the post limit (the dev tool adds test posts): the three choices; a top-up pack adds posts
  await page.getByRole("button", { name: "Add 20 test posts" }).click();
  const limit = page.getByRole("alert").filter({ hasText: "posts are used" });
  await expect(limit).toBeVisible({ timeout: 15_000 });
  await expect(limit.getByRole("button", { name: "Start my plan now" })).toBeVisible();
  await page.getByRole("button", { name: /posts · / }).first().click();
  await expect(limit).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByRole("row", { name: /extra posts/ })).toBeVisible();

  // cancel the trial: it ends with nothing charged for the plan, then the workspace is read-only
  await page.getByRole("button", { name: "Cancel trial" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel trial" }).click();
  await expect(page.getByText(/^Ends /).first()).toBeVisible();
  await page.getByRole("button", { name: "+14 days" }).click();
  await expect(page.getByText(/Your plan has ended\. This workspace is read-only/)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/^Read-only\./)).toBeVisible();
  // (fix 4) read-only until = ended on + 30 days, also after another week passes
  const thirty = async () => {
    const ended = await page.locator("dt", { hasText: "Ended on" }).locator("xpath=following-sibling::dd").innerText();
    const until = /read-only until (.+?)\./.exec(await page.getByText(/Your plan has ended\. This workspace is read-only until/).innerText())![1];
    expect(Math.round((Date.parse(until) - Date.parse(ended)) / 864e5)).toBe(30);
  };
  await thirty();
  const endedOn = page.locator("dt", { hasText: "Ended on" }).locator("xpath=following-sibling::dd");
  const before = await endedOn.innerText();
  await page.getByRole("button", { name: "+7 days" }).click();
  await expect(endedOn).not.toHaveText(before, { timeout: 15_000 });
  await thirty();
  await expect(page.locator("dt", { hasText: "Next charge" }).locator("xpath=following-sibling::dd")).toHaveText("None");
  // (fix 5) the banner's Resubscribe opens the dialog, also here on Billing
  await page.getByRole("alert").filter({ hasText: /^Read-only\./ }).getByRole("link", { name: "Resubscribe" }).click();
  await expect(page.getByRole("dialog", { name: "Resubscribe" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // (fix 2) every create entry says it is read-only: New post (note + "Write it yourself"), Generate next week
  await page.goto("/app/studio/new");
  await expect(page.getByText(/This workspace is read-only/).first()).toBeVisible({ timeout: 15_000 });
  await page.getByRole("radio", { name: /Write it yourself/ }).click();
  // (fix round) the button is off (aria-disabled); a tap still shows why
  await page.getByRole("button", { name: /Start writing/ }).click({ force: true });
  await expect(page.getByRole("alert").filter({ hasText: /This workspace is read-only/, hasNotText: /^Read-only\./ })).toBeVisible();
  await expect(page).toHaveURL(/\/app\/studio\/new/);
  await page.goto("/app/calendar");
  await page.getByRole("button", { name: "Generate next week" }).click({ force: true });
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: /This workspace is read-only/ })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // (owner 2026-12-24) setup says it above the step and sends no draft: the refused autosave used to be an unhandled error
  const errors: string[] = [];
  const drafts: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => { if (r.url().endsWith("/v1/onboarding/draft")) drafts.push(r.method()); });
  await page.goto("/onboarding?step=2");
  await expect(page.getByRole("heading", { level: 1, name: "How your posts should sound" })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("#main").getByText(/This workspace is read-only/)).toBeVisible();
  await page.getByRole("radio", { name: /^Playful/ }).click();
  await page.waitForTimeout(1_500); // well past the autosave's delay
  expect({ errors, drafts }).toEqual({ errors: [], drafts: [] });
  await page.goto("/app/billing");
  await expect(page.getByText(/Your plan has ended\. This workspace is read-only/)).toBeVisible({ timeout: 15_000 });

  // resubscribe: no second trial, the saved test card pays today
  await page.getByRole("button", { name: "Resubscribe" }).first().click();
  await page.getByRole("dialog").getByRole("radio", { name: /Starter/ }).click();
  await page.getByRole("button", { name: "Continue to payment" }).click();
  await expect(page).toHaveURL(/\/checkout\/fake/);
  await expect(page.getByText(/Due today/)).toBeVisible();
  await page.getByRole("button", { name: /^Use / }).click();
  // this workspace never finished setup, so the provider sends the owner back to onboarding
  await expect(page).toHaveURL(/\/onboarding\?checkout=done/, { timeout: 30_000 });
  await page.goto("/app/billing");
  await expect(page.getByText("Active · paid")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Starter", { exact: true }).first()).toBeVisible();

  // Starter: Growth's features show locked with an upgrade link
  await page.goto("/app/campaigns");
  await expect(page.getByRole("note", { name: /Campaigns is locked on your plan/ })).toContainText("part of Growth");
  await expect(page.getByRole("button", { name: "New campaign" }).first()).toBeDisabled();
  await page.getByRole("note", { name: /locked on your plan/ }).getByRole("link", { name: "See plans" }).click();
  await expect(page.getByRole("dialog", { name: "Change plan" })).toBeVisible();
});

test("the demo workspace (paid): Billing shows the plan, invoices and the change plan dialog", async ({ page }) => {
  await logIn(page, OWNER);
  await page.goto("/app/billing");
  await expect(page.getByText("Active · paid")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("table", { name: "Invoices" })).toBeVisible();
  // (fix 3) a paid plan that renews shows its next charge (amount and date), on the renewal day
  const renews = await page.locator("dt", { hasText: "Renews on" }).locator("xpath=following-sibling::dd").innerText();
  await expect(page.locator("dt", { hasText: "Next charge" }).locator("xpath=following-sibling::dd")).toHaveText(new RegExp(`^\\$[\\d.,]+ on ${renews}$`));
  await page.getByRole("button", { name: "Change plan" }).click();
  await expect(page.getByRole("dialog", { name: "Change plan" })).toBeVisible();
  await page.keyboard.press("Escape");
  // never a real card field outside the provider's page
  await expect(page.getByLabel("Card number")).toHaveCount(0);
});
