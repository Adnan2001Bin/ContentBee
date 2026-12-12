import { expect, test, type Page } from "@playwright/test";
import { OWNER, logIn } from "./helpers";

/* B4 on the real API: the business brain (profile autosave, brand kit, products with Undo). Every change is read back
   after a reload (it is in the database), and each test puts the demo back the way it found it. */

const tab = (page: Page, name: string) => page.getByRole("tab", { name: new RegExp(`^${name}`) });

test("profile and brand kit save as you type and survive a reload", async ({ page }) => {
  await logIn(page, OWNER);
  await page.goto("/app/brand");
  await expect(page.getByRole("heading", { level: 1, name: "Everything ContentBee knows about Fashion Store" })).toBeVisible();
  const city = page.getByLabel("City");
  const before = await city.inputValue();
  await city.fill("Round Rock");
  await expect(page.getByText("Saved just now")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("City")).toHaveValue("Round Rock");

  await tab(page, "Brand kit").click();
  const hashtags = page.getByRole("textbox", { name: "Your hashtags" });
  await hashtags.fill("RealApiTag");
  await hashtags.press("Enter");
  await expect(page.getByRole("list", { name: "Your hashtags" }).getByText("#RealApiTag")).toBeVisible();
  await expect(page.getByText("Saved just now")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("list", { name: "Your hashtags" }).getByText("#RealApiTag")).toBeVisible();

  // put it back
  await page.getByRole("button", { name: "Remove #RealApiTag" }).click();
  await expect(page.getByRole("list", { name: "Your hashtags" }).getByText("#RealApiTag")).toHaveCount(0);
  await tab(page, "Profile").click();
  await page.getByLabel("City").fill(before);
  await expect(page.getByText("Saved just now")).toBeVisible();
});

test("products: add (the price is typed, never guessed), edit, delete and undo", async ({ page }) => {
  await logIn(page, OWNER);
  await page.goto("/app/brand?tab=products");
  const products = page.getByRole("list", { name: "Products" });
  await expect(products.getByRole("listitem").first()).toBeVisible();
  const count = await products.getByRole("listitem").count();

  await page.getByRole("button", { name: "Add product" }).first().click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText("The AI filled this in from your photo.")).toBeVisible();
  const name = `E2E Linen ${Date.now().toString(36)}`;
  await sheet.getByLabel("Name", { exact: true }).fill(name);
  await sheet.getByRole("button", { name: "Add product" }).click();
  await expect(sheet.getByText("Please type the price. We never guess it.")).toBeVisible();
  await sheet.getByLabel(/^Price/).fill("39");
  await sheet.getByLabel("In stock").fill("6");
  await sheet.getByRole("button", { name: "Add product" }).click();
  await expect(sheet).toBeHidden();
  await expect(products.getByRole("listitem")).toHaveCount(count + 1);
  await page.reload();
  const card = page.getByRole("list", { name: "Products" }).getByRole("button", { name: `Edit ${name}` });
  await expect(card).toContainText("Only 6 left");

  await card.click();
  await page.getByRole("dialog").getByLabel(/^Price/).fill("59");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(card).toContainText("$59");

  await card.click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(card).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(card).toBeVisible();
  await page.reload();
  await expect(page.getByRole("list", { name: "Products" }).getByRole("button", { name: `Edit ${name}` })).toBeVisible();

  // leave the catalogue as it was
  await page.getByRole("list", { name: "Products" }).getByRole("button", { name: `Edit ${name}` }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await page.reload();
  await expect(page.getByRole("list", { name: "Products" }).getByRole("listitem")).toHaveCount(count);
});
