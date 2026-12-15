import { expect, test, type Page } from "@playwright/test";
import { EDITOR, logIn, solidPng, uniqueEmail } from "./helpers";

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
  await expect(sheet.getByText("The AI filled this in from your photo.")).toBeVisible({ timeout: 20_000 });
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
