import { expect, test, type Page } from "@playwright/test";
import { EDITOR, logIn, resetTestKnobs, solidPng, uniqueEmail } from "./helpers";

test.afterEach(async ({ request }) => resetTestKnobs(request));

/* A1 on the real API with the e2e server's FakeLlm (never a paid model): a product photo is read by the AI, a reached
   AI budget answers in plain words and the rest keeps working, and onboarding reads the business's own website as a
   job whose suggestions the owner confirms. */

const setCaps = async (page: Page, caps: Record<string, number>) => {
  const res = await page.request.post("/v1/test/ai/caps", { data: caps, headers: { "x-cb-csrf": "1", origin: new URL(page.url()).origin } });
  expect(res.ok()).toBe(true);
};

test("product sheet: the AI reads the owner's photo; at the budget cap it says so in plain words", async ({ page }) => {
  test.setTimeout(120_000);
  await logIn(page, EDITOR);
  await page.goto("/app/brand?tab=products");
  await page.getByRole("button", { name: "Add product" }).first().click();
  const sheet = page.getByRole("dialog");
  await sheet.locator('input[aria-label="Product photo files"]').setInputFiles({ name: "mug.png", mimeType: "image/png", buffer: solidPng(40, 40, [47, 111, 208]) });
  await expect(sheet.getByText(/^The AI filled in the .* from your photo\.$/)).toBeVisible({ timeout: 20_000 });
  await expect(sheet.getByLabel("Name", { exact: true })).not.toHaveValue("");
  // never a price: the owner types it
  await expect(sheet.getByLabel(/^Price/)).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();

  await setCaps(page, { monthlyUsd: 0.000001 });
  try {
    await page.getByRole("button", { name: "Add product" }).first().click();
    await page.getByRole("dialog").locator('input[aria-label="Product photo files"]').setInputFiles({ name: "other.png", mimeType: "image/png", buffer: solidPng(40, 40, [10, 200, 30]) });
    await expect(page.getByText(/This month's AI budget for this workspace is used up/)).toBeVisible({ timeout: 20_000 });
    // the photo itself is still added, and the product can be filled in by hand
    await expect(page.getByRole("dialog").getByRole("button", { name: /^Main photo/ })).toBeVisible();
  } finally {
    await setCaps(page, {});
  }
});

test("onboarding: the AI reads the business's website and the owner confirms the suggestions", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/signup");
  await page.getByLabel("Your name").fill("Ines Duarte");
  await page.getByLabel("Email").fill(uniqueEmail("ai"));
  await page.getByLabel("Password", { exact: true }).fill("a long enough passphrase");
  await page.getByRole("checkbox", { name: /I agree to the Terms/ }).check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/onboarding/, { timeout: 30_000 });
  const main = page.getByRole("main");
  await main.getByLabel("Your website (optional)").fill("willow.example");
  await main.getByRole("button", { name: "Read it" }).click();
  const found = main.getByRole("status").filter({ hasText: "From your website" });
  await expect(found).toBeVisible({ timeout: 20_000 });
  await expect(found).toContainText("Our shop");
  await found.getByRole("button", { name: "Use these" }).click();
  await expect(main.getByRole("group", { name: "What makes your shop special" }).getByText("Free delivery in town")).toBeVisible();
});

test("onboarding: the tone sample is a fixed example without a made-up product; the AI badge only on fields the AI filled", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/signup");
  await page.getByLabel("Your name").fill("Tove Lind");
  await page.getByLabel("Email").fill(uniqueEmail("badge"));
  await page.getByLabel("Password", { exact: true }).fill("a long enough passphrase");
  await page.getByRole("checkbox", { name: /I agree to the Terms/ }).check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/onboarding/, { timeout: 30_000 });
  const main = page.getByRole("main");
  await page.getByLabel("Business name").fill("Lind Ceramics");
  await main.getByRole("button", { name: /^Continue/ }).click();

  // Brand step: no products yet, so the sample names none and shows no price; it isn't labelled as written by the AI.
  await expect(page.getByRole("heading", { level: 1, name: "Your look and your voice" })).toBeVisible();
  await expect(main.getByText("Example of the tone")).toBeVisible();
  await expect(main.getByText("Written by AI")).toHaveCount(0);
  await expect(main.getByText(/our newest product/i).first()).toBeVisible();
  await main.getByRole("button", { name: /^Continue/ }).click();

  // Products step: the photo reading leaves the category empty, so only the filled fields get the AI badge.
  await expect(page.getByRole("heading", { level: 1, name: "Let's get to know your products" })).toBeVisible();
  const set = await page.request.post("/v1/test/ai/photo-category", { data: { category: "" }, headers: { "x-cb-csrf": "1", origin: new URL(page.url()).origin } });
  expect(set.ok()).toBe(true);
  try {
    await page.locator('input[aria-label="Product photos"]').setInputFiles([
      { name: "bowl-front.png", mimeType: "image/png", buffer: solidPng(40, 60, [200, 120, 60]) },
      { name: "bowl-side.png", mimeType: "image/png", buffer: solidPng(40, 60, [201, 121, 61]) },
    ]);
    await expect(main.getByText("2 of 2 photos ready")).toBeVisible({ timeout: 20_000 });
    await main.getByRole("radio", { name: /One product/ }).click();
    await main.getByRole("button", { name: "Add 1 product" }).click();
    const card = main.getByRole("article");
    await expect(card.getByText("AI is identifying the product…")).toHaveCount(0, { timeout: 15_000 });
    await expect(card.getByLabel("Product name")).not.toHaveValue("");
    await expect(card.getByText("Product name", { exact: true }).first().locator("..")).toContainText("AI");
    await expect(card.getByText("Category", { exact: true }).first().locator("..")).not.toContainText("AI");
  } finally {
    await page.request.post("/v1/test/ai/photo-category", { data: { category: null }, headers: { "x-cb-csrf": "1", origin: new URL(page.url()).origin } });
  }
});
