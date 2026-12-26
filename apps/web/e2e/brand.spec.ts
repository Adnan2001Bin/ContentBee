import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/* F6 (testing.md): product CRUD; brand kit validation. Plus autosave, filters, the summary card and axe. */

async function seriousAxe(page: Page) {
  // fade-in animations lower contrast while they run; check once every animation has finished
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"), null, { timeout: 5000 }).catch(() => {});
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  return results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

const tab = (page: Page, name: string) => page.getByRole("tab", { name: new RegExp(`^${name}`) });

test.describe("business brain", () => {
  test("the profile saves as you type", async ({ page }) => {
    await page.goto("/app/brand");
    await expect(page.getByRole("heading", { level: 1, name: "Everything TrendBerry knows about Fashion Store" })).toBeVisible();
    await page.getByLabel("City").fill("Round Rock");
    await expect(page.getByText("Saved just now")).toBeVisible();
    await page.getByLabel("Business name").fill("");
    await expect(page.getByText("Your business needs a name.")).toBeVisible();
    await page.getByLabel("Business name").fill("Fashion Store Austin");
    await expect(page.getByRole("heading", { level: 1, name: /Fashion Store Austin$/ })).toBeVisible();
    // the change is in the workspace: other tabs and pages see it
    await tab(page, "Brand kit").click();
    await tab(page, "Profile").click();
    await expect(page.getByLabel("City")).toHaveValue("Round Rock");
  });

  test("what the AI knows about you: every part, with a link to change it", async ({ page, isMobile }) => {
    await page.goto("/app/brand");
    const card = page.getByRole("region", { name: "What the AI knows about you" });
    await expect(card.getByText("Brain 100% ready").filter({ visible: true })).toHaveCount(1);
    if (isMobile) {
      // one line above the tabs until it is opened
      await expect(card.getByText("Friendly")).toBeHidden();
      await card.getByRole("button", { name: "Show" }).click();
    }
    await expect(card.getByText("Friendly")).toBeVisible();
    await expect(card.getByText("Telegram linked · Nadia and 1 more")).toBeVisible();
    await expect(card.getByText(/Waiting for step|Not added yet/)).toHaveCount(0);
    await expect(card.getByRole("link", { name: "Edit accounts" })).toHaveAttribute("href", "/app/accounts");

    // the page's own tabs open in place, in sight
    await card.getByRole("link", { name: "Edit products" }).click();
    await expect(tab(page, "Products")).toHaveAttribute("aria-selected", "true");
    await expect(tab(page, "Products")).toBeInViewport();
    await expect(page).toHaveURL(/\?tab=products$/);
    await card.getByRole("link", { name: "Edit tone and voice" }).click();
    await expect(page.getByRole("radiogroup", { name: "Tone of voice" })).toBeVisible();

    // the card follows what is saved
    await page.getByRole("radio", { name: /Playful/ }).click();
    await expect(card.getByText("Playful")).toBeVisible();

    await card.getByRole("link", { name: "Edit approvals" }).click();
    await expect(page).toHaveURL(/\/app\/settings\?tab=telegram$/);

    // nobody linked: back on the page (no reload), the row offers to add it
    const unlink = page.getByRole("button", { name: "Unlink", exact: true });
    await expect(unlink).toHaveCount(2);
    await unlink.first().click();
    await expect(unlink).toHaveCount(1);
    await unlink.first().click();
    await expect(unlink).toHaveCount(0);
    await page.goBack();
    await expect(card.getByText("Brain 80% ready").filter({ visible: true })).toHaveCount(1);
    if (isMobile) await card.getByRole("button", { name: "Show" }).click();
    await expect(card.getByText("Not added yet")).toBeVisible();
    await expect(card.getByRole("link", { name: "Add Telegram" })).toHaveAttribute("href", "/app/settings?tab=telegram");
  });

  test("brand kit: no logo or colours while the image engine is off", async ({ page }) => {
    await page.goto("/app/brand?tab=kit");
    await expect(page.getByRole("radiogroup", { name: "Tone of voice" })).toBeVisible();
    await expect(page.getByRole("group", { name: "Caption languages" })).toBeVisible();
    const panel = page.getByRole("tabpanel");
    await expect(panel.locator('input[type="file"], input[type="color"]')).toHaveCount(0);
    await expect(panel.getByText(/logo|colou?r/i)).toHaveCount(0);
  });

  test("brand kit: tone sample, words and hashtags are checked", async ({ page }) => {
    await page.goto("/app/brand?tab=kit");
    await expect(tab(page, "Brand kit")).toHaveAttribute("aria-selected", "true");
    await page.getByRole("radio", { name: /Playful/ }).click();
    await expect(page.getByRole("radio", { name: /Playful/ })).toHaveAttribute("aria-checked", "true");

    const hashtags = page.getByRole("textbox", { name: "Your hashtags" });
    await hashtags.fill("Summer Sale");
    await hashtags.press("Enter");
    await expect(page.getByText("Hashtags are one word: letters, numbers and _ only.")).toBeVisible();
    await hashtags.fill("BeachDay");
    await hashtags.press("Enter");
    await expect(page.getByRole("list", { name: "Your hashtags" }).getByText("#BeachDay")).toBeVisible();

    const banned = page.getByRole("textbox", { name: "Banned words" });
    await banned.fill("CHEAPEST");
    await banned.press("Enter");
    await expect(page.getByText("That's already in the list.")).toBeVisible();
    await page.getByRole("button", { name: "Remove cheapest" }).click();
    await expect(page.getByRole("list", { name: "Banned words" }).getByText("cheapest")).toHaveCount(0);
    await expect(page.getByText("Saved just now")).toBeVisible();
  });

  test("brand kit: add and remove a caption language", async ({ page }) => {
    await page.goto("/app/brand?tab=kit");
    await page.getByRole("button", { name: "Add language" }).click();
    await page.getByRole("button", { name: /Français/ }).click();
    const group = page.getByRole("group", { name: "Caption languages" });
    await expect(group.getByText("Français")).toBeVisible();
    await group.getByRole("button", { name: "Remove French" }).click();
    await expect(group.getByText("Français")).toHaveCount(0);
  });

  test("products: add (price required), edit, delete and undo", async ({ page }) => {
    await page.goto("/app/brand?tab=products");
    const products = page.getByRole("list", { name: "Products" });
    await expect(products.getByRole("listitem")).toHaveCount(12);

    // add: the AI reads the photo, the owner types the price
    await page.getByRole("button", { name: "Add product" }).first().click();
    const sheet = page.getByRole("dialog");
    // (A7 browser test) the note claims only what the AI filled in
    await expect(sheet.getByText(/^The AI filled in the name, .* from your photo\.$/)).toBeVisible();
    await expect(sheet.getByLabel("Name", { exact: true })).not.toHaveValue("");
    const name = await sheet.getByLabel("Name", { exact: true }).inputValue();
    // A3 fix: the colour the AI read is shown in words (never a tag such as the material).
    await expect(sheet.getByText(/^(Soft peach|Mid blue|Mustard yellow)$/)).toBeVisible();
    await sheet.getByRole("button", { name: "Add product" }).click();
    await expect(sheet.getByText("Please type the price. We never guess it.")).toBeVisible();
    await sheet.getByLabel(/^Price/).fill("39");
    await sheet.getByLabel("In stock").fill("6");
    await sheet.getByRole("button", { name: "Add product" }).click();
    await expect(sheet).toBeHidden();
    await expect(products.getByRole("listitem")).toHaveCount(13);
    await expect(products.getByRole("button", { name: `Edit ${name}` })).toContainText("Only 6 left");

    // stock is three-state: an empty field is "not counted" (still promoted), never a made-up number
    await products.getByRole("button", { name: `Edit ${name}` }).click();
    await page.getByRole("dialog").getByLabel("In stock").fill("");
    await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(products.getByRole("button", { name: `Edit ${name}` })).toContainText("Stock not set");
    await expect(products.getByRole("button", { name: `Edit ${name}` })).not.toContainText(/out of stock/i);

    // edit the price
    await products.getByRole("button", { name: "Edit Breezy Cotton Tunic" }).click();
    await page.getByRole("dialog").getByLabel(/^Price/).fill("59");
    await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
    await expect(products.getByRole("button", { name: "Edit Breezy Cotton Tunic" })).toContainText("$59");

    // delete, then undo
    await products.getByRole("button", { name: "Edit Breezy Cotton Tunic" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await expect(products.getByRole("button", { name: "Edit Breezy Cotton Tunic" })).toHaveCount(0);
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(products.getByRole("button", { name: "Edit Breezy Cotton Tunic" })).toBeVisible();
  });

  test("(I1) products: a photo is added as it is; no cut-out check while the image engine is off", async ({ page }) => {
    await page.goto("/app/brand?tab=products");
    await page.getByRole("button", { name: "Edit Breezy Cotton Tunic" }).click();
    const sheet = page.getByRole("dialog");
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAACgAAAAyCAIAAACh0Q7HAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAUklEQVRYhe3YwQkAMAhD0Y6aUTJaRusYPfSBd0HUT/5Z86SOxjXqWa44p3og8zIDEoXFwGJhcbAYWCwsDhalxQjmpSJGvoRuKsE2SjEk6j7B4gUig7K11lmYggAAAABJRU5ErkJggg==", "base64");
    await sheet.locator('input[aria-label="Product photo files"]').setInputFiles({ name: "tunic.png", mimeType: "image/png", buffer: png });
    await expect(sheet.getByAltText(/Photo of Breezy Cotton Tunic/).first()).toBeVisible();
    await expect(sheet.getByTestId("cutout-check")).toHaveCount(0);
    // (I1 fix round 1) the engine's promise ("AI images keep your product…") only while the engine is on
    await expect(sheet.getByTestId("photo-promise")).toHaveText("Your photos are posted exactly as you upload them: never cropped, retouched or changed.");
    await expect(sheet.getByText(/AI images keep your product/)).toHaveCount(0);
  });

  test("products: filters, out-of-stock note and table view", async ({ page }) => {
    await page.goto("/app/brand?tab=products");
    await expect(page.getByText(/products are out of stock/)).toBeVisible();
    await page.getByRole("button", { name: "Show them" }).click();
    await expect(page.getByRole("list", { name: "Products" }).getByRole("listitem")).toHaveCount(2);
    await page.getByLabel("Search products").fill("zzz");
    await expect(page.getByText("No products match")).toBeVisible();
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(page.getByRole("list", { name: "Products" }).getByRole("listitem")).toHaveCount(12);
    await page.getByRole("radio", { name: /Table/ }).click();
    await expect(page.getByRole("table", { name: "Products" })).toBeVisible();
  });

  test("forced states: error and no products", async ({ page }) => {
    await page.goto("/app/brand?tab=products");
    await expect(page.getByRole("list", { name: "Products" })).toBeVisible();
    await page.getByRole("button", { name: "Open the scenario panel" }).click();
    await page.getByRole("radio", { name: "Empty" }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByText("Add your first products")).toBeVisible();
    await page.getByRole("button", { name: "Open the scenario panel" }).click();
    await page.getByRole("radio", { name: "Error" }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("alert").filter({ hasText: "We couldn't load your business brain" })).toBeVisible();
  });

  test("every tab passes axe", async ({ page }) => {
    await page.goto("/app/brand");
    await expect(page.getByLabel("City")).toBeVisible();
    await page.waitForTimeout(400); // let entry animations finish
    expect(await seriousAxe(page)).toEqual([]);
    await tab(page, "Brand kit").click();
    await expect(page.getByRole("radiogroup", { name: "Tone of voice" })).toBeVisible();
    await page.waitForTimeout(400); // let entry animations finish
    expect(await seriousAxe(page)).toEqual([]);
    await tab(page, "Products").click();
    await expect(page.getByRole("list", { name: "Products" })).toBeVisible();
    await page.waitForTimeout(400); // let entry animations finish
    expect(await seriousAxe(page)).toEqual([]);
    await page.getByRole("button", { name: "Edit Floral Maxi Dress" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.waitForTimeout(400); // let entry animations finish
    expect(await seriousAxe(page)).toEqual([]);
  });
});
