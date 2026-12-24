import { expect, test, type Page } from "@playwright/test";

/* F13 (testing.md): the full journey — sign up → (B11a) plan + test card → onboarding → plan → edit → approve (app and Telegram simulator)
   → publish (success, and failure + retry) → analytics. Demo data is kept between page loads (scenario panel). */

const main = (page: Page) => page.getByRole("main");
const next = (page: Page) => main(page).getByRole("button", { name: /^(Continue|Make my first plan)/ });
async function panel(page: Page, run: () => Promise<void>) {
  await page.getByRole("button", { name: "Open the scenario panel" }).click();
  await run();
  await page.keyboard.press("Escape");
}

test("the full journey from sign-up to results", async ({ page, isMobile }) => {
  test.setTimeout(240_000);

  // Sign up (keep the demo data across page loads for the rest of the journey)
  await page.goto("/signup");
  await expect(page.getByRole("heading", { level: 1, name: "Create your account" })).toBeVisible();
  await panel(page, () => page.getByRole("switch", { name: "Keep changes after reload" }).click());
  await page.getByLabel("Your name").fill("Nadia Ross");
  await page.getByLabel("Email").fill("owner@beeboutique.example");
  await page.getByLabel("Password", { exact: true }).fill("a-long-demo-passphrase");
  await page.getByRole("checkbox", { name: /I agree to the Terms/ }).check();
  await page.getByRole("button", { name: "Create account" }).click();
  // (B11a) pick a plan and add a test card: the 14-day free trial starts, then onboarding
  await expect(page).toHaveURL(/\/start/);
  await page.getByRole("button", { name: "Start 14-day free trial on Growth" }).click();
  await page.getByLabel("Card number").fill("4242 4242 4242 4242");
  await page.getByRole("button", { name: /Start free trial/ }).click();
  await expect(page).toHaveURL(/\/onboarding/);

  // Onboarding: business, voice, products, official login, Telegram, mode, first plan
  await expect(page.getByRole("heading", { level: 1, name: "Tell us about your business" })).toBeVisible();
  await page.getByLabel("Business name").fill("Bee Boutique");
  await next(page).click();
  await expect(page.getByRole("heading", { level: 1, name: "How your posts should sound" })).toBeVisible();
  await page.getByRole("radio", { name: /Playful/ }).click();
  await next(page).click();
  await expect(page.getByRole("heading", { level: 1, name: "Let's get to know your products" })).toBeVisible();
  await main(page).getByRole("button", { name: "Use example photos" }).click();
  await expect(main(page).getByText("AI is identifying the product…")).toHaveCount(0, { timeout: 10_000 });
  await next(page).click();
  await expect(page.getByRole("heading", { level: 1, name: "Connect where you post" })).toBeVisible();
  await main(page).getByRole("button", { name: /^Connect / }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Allow" }).click();
  await dialog.getByRole("button", { name: "Connect this one" }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
  await next(page).click();
  await expect(page.getByRole("heading", { level: 1, name: "Approve posts from your phone" })).toBeVisible();
  await page.getByRole("button", { name: "I've sent the code" }).click();
  await next(page).click();
  await expect(page.getByRole("heading", { level: 1, name: "How much should ContentBee do alone?" })).toBeVisible();
  await next(page).click();
  await expect(page.getByRole("heading", { level: 1, name: "Your first week is ready" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("link", { name: "Go to my dashboard" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening), Nadia$/ })).toBeVisible();

  // Plan: the week in the calendar
  await page.goto("/app/calendar");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(main(page).getByText("New cotton tunic just landed").first()).toBeVisible();

  // Edit: an AI rewrite in the post editor, then save
  await page.goto("/app/studio/c08");
  const cap = page.getByRole("textbox", { name: "Caption" });
  const before = await cap.inputValue();
  await page.getByRole("group", { name: "Rewrite with AI" }).getByRole("button", { name: "Shorter" }).click();
  await expect(cap).not.toHaveValue(before);
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();

  // Approve on Telegram (simulator) …
  await page.goto("/app/telegram");
  const chat = page.getByRole("log", { name: "Chat" });
  await chat.getByRole("button", { name: "✅ Approve" }).first().click();
  await expect(chat.getByText("👍 Done. “New cotton tunic just landed” will publish")).toBeVisible();
  // … and in the app
  await page.goto("/app/approvals");
  await expect(page.getByText(/^1 post is waiting/)).toBeVisible();
  await page.getByRole("checkbox", { name: "Select all" }).check();
  await page.getByRole("button", { name: "Approve selected" }).click();
  await expect(page.getByText("Nothing is waiting.")).toBeVisible();

  // Publish now: the six steps, then live
  await page.goto("/app/queue");
  const row = page.getByRole("tabpanel").getByRole("listitem").filter({ hasText: "New cotton tunic just landed" }).first();
  await row.getByRole("button", { name: /Publish now/ }).first().click();
  await expect(page.getByText("“New cotton tunic just landed” is live on")).toBeVisible({ timeout: 20_000 });

  // A publish that fails, then a retry that works
  await panel(page, () => page.getByRole("button", { name: "Fail the next publish" }).click());
  await page.getByRole("tab", { name: /Upcoming/ }).click();
  await page.getByRole("tabpanel").getByRole("button", { name: /Publish now/ }).first().click();
  await expect(page.getByText(/didn.t publish. See Failed./)).toBeVisible({ timeout: 20_000 });
  await page.getByRole("tab", { name: /Failed/ }).click();
  const failed = page.getByRole("tabpanel").getByRole("article").filter({ has: page.getByRole("button", { name: "Retry now" }) }).first();
  await expect(failed).toBeVisible({ timeout: 20_000 });
  const title = (await failed.getAttribute("aria-label"))!;
  await failed.getByRole("button", { name: "Retry now" }).click();
  await expect(page.getByText(`“${title}” is live on`)).toBeVisible({ timeout: 20_000 });

  // Results
  if (isMobile) {
    await page.getByRole("button", { name: "More" }).click();
    await page.getByRole("dialog").getByRole("link", { name: "Analytics" }).click();
  } else {
    await page.getByRole("link", { name: "Analytics" }).first().click();
  }
  await expect(page.getByRole("heading", { level: 1, name: "Analytics & learning" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Key numbers" })).toContainText("Reach");
  await expect(page.getByRole("img", { name: /Reach per week/ })).toBeVisible();
});
