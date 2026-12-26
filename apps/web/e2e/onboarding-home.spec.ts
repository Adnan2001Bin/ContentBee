import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { crc32, deflateSync } from "node:zlib";

/** A solid-colour PNG (a stand-in product photo). */
function png(w: number, h: number, [r, g, b]: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w * 3 }, (_, i) => [r, g, b][i % 3]))]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/* F5 (testing.md): the full onboarding flow to the home page; home widgets show mock data. Plus axe on both pages. */

async function seriousAxe(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  return results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

const main = (page: Page) => page.getByRole("main");
const next = (page: Page) => main(page).getByRole("button", { name: /^(Continue|Make my first plan)/ });

/** Makes something missing: nobody's Telegram is linked any more, and page loads keep it (scenario panel). */
async function unlinkTelegram(page: Page) {
  await page.goto("/app/settings?tab=telegram");
  const unlink = page.getByRole("button", { name: "Unlink", exact: true });
  await expect(unlink).toHaveCount(2);
  await page.getByRole("button", { name: "Open the scenario panel" }).click();
  await page.getByRole("switch", { name: "Keep changes after reload" }).click();
  await page.keyboard.press("Escape");
  await unlink.first().click();
  await expect(unlink).toHaveCount(1);
  await unlink.first().click();
  await expect(unlink).toHaveCount(0);
}

test.describe("onboarding", () => {
  test("the whole setup leads to a ready workspace and the home page", async ({ page, isMobile }) => {
    test.setTimeout(60_000);
    await page.goto("/onboarding");

    // 1 · Business
    await expect(page.getByRole("heading", { level: 1, name: "Tell us about your business" })).toBeVisible();
    await expect(page).toHaveURL(/step=1/);
    const name = page.getByLabel("Business name");
    await name.fill("");
    await next(page).click();
    await expect(page.getByText("Add your business name to continue").first()).toBeVisible();
    await name.fill("Bee Boutique");
    await page.getByRole("button", { name: "Easy returns" }).click();
    await next(page).click();

    // 2 · Voice
    await expect(page.getByRole("heading", { level: 1, name: "How your posts should sound" })).toBeVisible();
    await page.getByRole("radio", { name: /Playful/ }).click();
    await expect(page.getByRole("radio", { name: /Playful/ })).toHaveAttribute("aria-checked", "true");
    await next(page).click();

    // 3 · Products: example photos; the AI suggests details but never prices
    await expect(page.getByRole("heading", { level: 1, name: "Let's get to know your products" })).toBeVisible();
    await main(page).getByRole("button", { name: "Use example photos" }).click();
    await expect(main(page).getByText("AI is identifying the product…")).toHaveCount(0, { timeout: 10_000 });
    await expect(main(page).getByRole("button", { name: /^Delete / })).toHaveCount(3);
    await expect(main(page).getByText("Type the price. TrendBerry never guesses prices.")).toHaveCount(3);
    await main(page).getByRole("button", { name: /^Delete / }).first().click();
    await expect(main(page).getByRole("button", { name: /^Delete / })).toHaveCount(2);
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(main(page).getByRole("button", { name: /^Delete / })).toHaveCount(3);
    await next(page).click();

    // 4 · Accounts: the official login (mock), allow, pick the Page
    await expect(page.getByRole("heading", { level: 1, name: "Connect where you post" })).toBeVisible();
    await main(page).getByRole("button", { name: /^Connect / }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Allow" }).click();
    await expect(dialog.getByRole("radio").first()).toBeVisible();
    await dialog.getByRole("button", { name: "Connect this one" }).click();
    await expect(dialog.getByText(/is connected$/)).toBeVisible();
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(main(page).getByText("Connected").first()).toBeVisible();
    await next(page).click();

    // 5 · Telegram
    await expect(page.getByRole("heading", { level: 1, name: "Approve posts from your phone" })).toBeVisible();
    await page.getByRole("button", { name: "I've sent the code" }).click();
    await expect(page.getByText("Telegram linked ✓")).toBeVisible();
    await next(page).click();

    // 6 · Mode
    await expect(page.getByRole("heading", { level: 1, name: "How much should TrendBerry do alone?" })).toBeVisible();
    await expect(page.getByRole("radio", { name: /Approval/ }).first()).toHaveAttribute("aria-checked", "true");

    // The live preview follows the answers (a sheet on small screens)
    if (isMobile) await page.getByRole("button", { name: /Business brain preview/ }).click();
    const brain = page.getByRole("region", { name: /Your business brain/ });
    await expect(brain.getByText("Bee Boutique")).toBeVisible();
    await expect(brain.getByText("Playful")).toBeVisible();
    if (isMobile) await page.keyboard.press("Escape");

    await next(page).click();

    // 7 · First plan
    await expect(page.getByRole("heading", { level: 1, name: "Your first plan is being made" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Your first week is ready" })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("first-week")).toContainText(/\d{1,2}:\d{2}/);
    await expect(page.getByText("Your workspace is ready")).toBeVisible();
    await page.getByRole("link", { name: "Go to my dashboard" }).click();

    // Home with the new workspace
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening), Nadia$/ })).toBeVisible();
    if (!isMobile) await expect(page.getByRole("button", { name: /Workspace: Bee Boutique/ })).toBeVisible();
  });

  test("save and finish later keeps the answers and home offers to continue", async ({ page }) => {
    await page.goto("/onboarding?step=2");
    await expect(page.getByRole("heading", { level: 1, name: "How your posts should sound" })).toBeVisible();
    await page.getByRole("button", { name: "Save and finish later" }).click();
    await expect(page).toHaveURL(/\/app$/, { timeout: 15_000 }); // the mock save waits up to 1.2 s, then /app may compile
    await expect(page.getByText("You stopped at step 2 of 7.")).toBeVisible();
    await page.getByRole("link", { name: "Continue setup" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "How your posts should sound" })).toBeVisible();
  });

  test("Bangla captions, product tags and a new category", async ({ page }) => {
    await page.goto("/onboarding");
    const langs = page.getByRole("group", { name: "Languages for your captions" });
    // English only by default; no "coming soon" languages listed
    await expect(langs.getByRole("button", { pressed: true })).toHaveCount(1);
    await expect(langs.getByRole("button", { name: /English/ })).toHaveAttribute("aria-pressed", "true");
    await expect(langs.getByText(/soon/)).toHaveCount(0);
    await langs.getByRole("button", { name: /বাংলা/ }).click();
    await expect(langs.getByRole("button", { name: /বাংলা/ })).toHaveAttribute("aria-pressed", "true");
    await next(page).click();

    await expect(page.getByRole("heading", { level: 1, name: "How your posts should sound" })).toBeVisible();
    // no products yet: the Bangla tone example names no product of the example business, only a neutral one
    await expect(main(page).locator('[lang="bn"]').first()).toContainText("আমাদের নতুন পণ্য");
    await expect(main(page).locator('[lang="bn"]').first()).not.toContainText("টিউনিক");
    await next(page).click();

    await main(page).getByRole("button", { name: "Use example photos" }).click();
    await expect(main(page).getByText("AI is identifying the product…")).toHaveCount(0, { timeout: 10_000 });
    await main(page).getByRole("button", { name: "Add a tag to Breezy Cotton Tunic" }).click();
    await main(page).getByRole("textbox", { name: "Add a tag to Breezy Cotton Tunic" }).fill("summer");
    await page.keyboard.press("Enter");
    await expect(main(page).getByRole("button", { name: "summer: confirmed" })).toBeVisible();
    await main(page).getByRole("button", { name: "Remove tag summer from Breezy Cotton Tunic" }).click();
    await expect(main(page).getByRole("button", { name: "summer: confirmed" })).toHaveCount(0);

    // searchable categories; a new one is offered to every product
    await main(page).getByRole("button", { name: /^Category of Cotton Printed Scarf/ }).click();
    await page.getByRole("textbox", { name: "Search or add a category" }).fill("accessories");
    await page.getByRole("button", { name: /Add new category/ }).click();
    await expect(main(page).getByRole("button", { name: /^Category of Cotton Printed Scarf/ })).toHaveAccessibleName("Category of Cotton Printed Scarf: Accessories");
    // the first picker has finished closing (its exit animation keeps it in the page for a moment on slow machines)
    await expect(page.getByRole("textbox", { name: "Search or add a category" })).toHaveCount(0);
    await main(page).getByRole("button", { name: /^Category of Floral Maxi Dress/ }).click();
    await page.getByRole("textbox", { name: "Search or add a category" }).fill("acc");
    await expect(page.getByRole("option", { name: "Accessories" })).toBeVisible();
  });

  test("step 2 asks for the tone of voice only, and keeps it after a refresh", async ({ page, isMobile }) => {
    await page.goto("/onboarding?step=2");
    await expect(page.getByRole("heading", { level: 1, name: "How your posts should sound" })).toBeVisible();
    await expect(main(page).getByText("TrendBerry writes every caption in this voice. You can change it later in Business brain.")).toBeVisible();
    if (!isMobile) await expect(page.getByRole("button", { name: "Step 2: Voice" })).toHaveAttribute("aria-current", "step");
    // no logo and no brand colours (owner 2026-12-24)
    await expect(main(page).locator('input[type="file"], input[type="color"]')).toHaveCount(0);
    await expect(main(page).getByRole("switch")).toHaveCount(0);
    await expect(main(page).getByText(/logo|colou?r/i)).toHaveCount(0);

    // the sample caption follows the tone
    const sample = main(page).locator("[aria-live] [lang]").first();
    const friendly = await sample.textContent();
    await page.getByRole("radio", { name: /Playful/ }).click();
    await expect(sample).not.toHaveText(friendly!);
    const playful = await sample.textContent();
    await page.waitForTimeout(600); // autosave
    await page.reload();
    await expect(page.getByRole("radio", { name: /Playful/ })).toHaveAttribute("aria-checked", "true");
    await expect(sample).toHaveText(playful!);

    // so does the live preview (a sheet on small screens)
    if (isMobile) await page.getByRole("button", { name: /Business brain preview/ }).click();
    const brain = page.getByRole("region", { name: /Your business brain/ });
    await expect(brain.getByText("Tone and voice")).toBeVisible();
    await expect(brain.getByText("Playful")).toBeVisible();
    await expect(brain.getByText(/logo|colou?r/i)).toHaveCount(0);
  });

  test("products: upload, one product from several photos, region currency, duplicate, delete, refresh", async ({ page }) => {
    await page.goto("/onboarding");
    // another region changes the currency used for prices
    const country = page.getByLabel("Where do you sell?");
    const options = await country.locator("option").count();
    await country.selectOption({ index: options > 1 ? 1 : 0 });
    const currency = (await main(page).getByText(/^Prices in [A-Z]{3}/).textContent())!.slice(10, 13);
    await next(page).click();
    await next(page).click();
    await expect(page.getByRole("heading", { level: 1, name: "Let's get to know your products" })).toBeVisible();
    await expect(main(page).getByText("No products yet")).toBeVisible();
    await expect(main(page).getByRole("button", { name: "Skip for now" })).toBeVisible();

    // two photos of one product, plus a file that isn't a photo
    await page.locator('input[aria-label="Product photos"]').setInputFiles([
      { name: "tunic-front.png", mimeType: "image/png", buffer: png(40, 60, [233, 139, 176]) },
      { name: "tunic-back.png", mimeType: "image/png", buffer: png(40, 60, [233, 139, 176]) },
      { name: "notes.gif", mimeType: "image/gif", buffer: Buffer.from("GIF89a") },
    ]);
    await expect(main(page).getByText("Use a JPG, PNG or WebP photo.")).toBeVisible();
    await expect(main(page).getByText("2 of 3 photos ready")).toBeVisible();
    // the owner says whether the photos show one product or several
    await expect(main(page).getByRole("button", { name: "Add 2 products" })).toBeDisabled();
    await main(page).getByRole("radio", { name: /One product/ }).click();
    await main(page).getByRole("button", { name: "Add 1 product" }).click();

    const card = main(page).getByRole("article");
    await expect(card).toHaveCount(1);
    await expect(card.getByText("AI is identifying the product…")).toHaveCount(0, { timeout: 10_000 });
    await expect(card.getByRole("list", { name: /^Photos of / }).getByRole("listitem")).toHaveCount(3); // 2 photos + add
    await expect(card.getByText("Needs attention")).toBeVisible();
    await expect(card.getByLabel(`Price (${currency})`)).toHaveValue("");
    await expect(card.getByText("AI detected")).toBeVisible();
    await card.getByLabel(`Price (${currency})`).fill("54");
    await expect(card.getByText("Ready for review")).toBeVisible();

    // more details are optional and never filled by the AI
    await card.getByRole("button", { name: "More product details" }).click();
    await expect(card.getByLabel("Available sizes")).toHaveValue("");
    await expect(card.getByLabel("SKU / product code")).toHaveValue("");
    await card.getByLabel("Available sizes").fill("S, M, L");

    // duplicate, then delete the copy
    await card.getByRole("button", { name: /^Duplicate / }).click();
    await expect(main(page).getByRole("article")).toHaveCount(2);
    await main(page).getByRole("button", { name: /^Delete .*\(copy\)$/ }).click();
    await expect(main(page).getByRole("article")).toHaveCount(1);

    // everything survives a refresh
    await page.waitForTimeout(600);
    await page.reload();
    const again = main(page).getByRole("article");
    await expect(again.getByLabel(`Price (${currency})`)).toHaveValue("54");
    await expect(again.getByLabel("Available sizes")).toHaveValue("S, M, L");
    await expect(again.getByRole("list", { name: /^Photos of / }).getByRole("listitem")).toHaveCount(3);
  });

  test("a refused permission connects nothing and can be tried again", async ({ page }) => {
    await page.goto("/onboarding?step=4");
    await main(page).getByRole("button", { name: /^Connect / }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "Allow" })).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog.getByText("Nothing was connected")).toBeVisible();
    await dialog.getByRole("button", { name: "Try again" }).click();
    await expect(dialog.getByRole("button", { name: "Allow" })).toBeVisible();
  });

  test("onboarding passes axe", async ({ page }) => {
    await page.goto("/onboarding");
    await expect(page.getByRole("heading", { level: 1, name: "Tell us about your business" })).toBeVisible();
    expect(await seriousAxe(page)).toEqual([]);
    await page.goto("/onboarding?step=2");
    await expect(main(page).locator("[aria-live] [lang]").first()).toBeVisible();
    await page.waitForTimeout(400); // the sample caption fades in
    expect(await seriousAxe(page)).toEqual([]);
    await page.goto("/onboarding?step=3");
    await expect(page.getByRole("heading", { level: 1, name: "Let's get to know your products" })).toBeVisible();
    expect(await seriousAxe(page)).toEqual([]);
    await main(page).getByRole("button", { name: "Use example photos" }).click();
    await expect(main(page).getByText("AI is identifying the product…")).toHaveCount(0, { timeout: 10_000 });
    expect(await seriousAxe(page)).toEqual([]);
  });
});

test.describe("home", () => {
  test("the widgets show mock data and approving updates the count", async ({ page }) => {
    await page.goto("/app");
    for (const name of ["Needs you", "Publishing now", "This week", "Last 30 days"]) {
      await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
    }
    await expect(page.getByText("Summer Collection is live")).toBeVisible();
    await expect(page.getByText("Reach", { exact: true })).toBeVisible();
    const list = page.getByRole("list", { name: "Posts waiting for you" });
    const before = await list.getByRole("button", { name: /^Approve / }).count();
    expect(before).toBeGreaterThan(0);
    await list.getByRole("button", { name: /^Approve / }).first().click();
    await expect(page.getByText(/^Approved\. It will publish/)).toBeVisible();
    await expect(list.getByRole("button", { name: /^Approve / })).toHaveCount(before - 1);
  });

  test("the insight opens its Why? panel", async ({ page }) => {
    await page.goto("/app");
    await page.getByRole("button", { name: /Why\?/ }).click();
    await expect(page.getByRole("dialog").getByText(/Verified/)).toBeVisible();
  });

  test("pause and resume posting", async ({ page }) => {
    await page.goto("/app");
    await page.getByRole("main").getByRole("button", { name: "Pause", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Pause all posting?" });
    await dialog.getByRole("radio", { name: "For 1 hour" }).click();
    await dialog.getByRole("button", { name: "Pause posting" }).click();
    await expect(page.getByRole("button", { name: "Resume posting" })).toBeVisible();
    await page.getByRole("button", { name: "Resume posting" }).click();
    await expect(page.getByRole("main").getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  });

  test("forced states: error and a new (empty) workspace", async ({ page }) => {
    await page.goto("/app");
    await expect(page.getByText("Summer Collection is live")).toBeVisible();
    await page.getByRole("button", { name: "Open the scenario panel" }).click();
    await page.getByRole("radio", { name: "Error" }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("alert").filter({ hasText: "We couldn't load your dashboard" })).toBeVisible();
    await page.getByRole("button", { name: "Open the scenario panel" }).click();
    await page.getByRole("radio", { name: "Empty" }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByText("No posts yet")).toBeVisible();
    await expect(page.getByText(/of 7 done/)).toBeVisible();
  });

  test("the business brain card shows only while something is missing", async ({ page }) => {
    const card = page.getByRole("region", { name: /^Your business brain is/ });
    await page.goto("/app");
    await expect(page.getByText("Summer Collection is live")).toBeVisible();
    await expect(card).toHaveCount(0); // the demo workspace has everything

    await unlinkTelegram(page);
    await page.goto("/app");
    await expect(card.getByRole("heading", { level: 2, name: "Your business brain is 80% ready" })).toBeVisible();
    await expect(card.getByRole("link")).toHaveCount(1);
    await page.waitForTimeout(400); // let entry animations finish
    expect(await seriousAxe(page)).toEqual([]);

    // the link leads to where it is added; once it is, the card is gone
    await card.getByRole("link", { name: "Add Telegram" }).click();
    await expect(page).toHaveURL(/\/app\/settings\?tab=telegram$/);
    await page.getByRole("button", { name: "Simulate linking" }).first().click();
    await expect(page.getByRole("button", { name: "Unlink", exact: true })).toHaveCount(1);
    await page.goto("/app");
    await expect(page.getByText("Summer Collection is live")).toBeVisible();
    await expect(card).toHaveCount(0);
  });

  test("the business brain card can be hidden for a week", async ({ page }) => {
    const card = page.getByRole("region", { name: /^Your business brain is/ });
    await unlinkTelegram(page);
    await page.goto("/app");
    await card.getByRole("button", { name: "Hide for 7 days" }).click();
    await expect(card).toHaveCount(0);
    await page.reload();
    await expect(page.getByText("Summer Collection is live")).toBeVisible();
    await expect(card).toHaveCount(0);
    // eight days later it asks again
    await page.evaluate((week) => {
      for (const k of Object.keys(localStorage)) if (k.startsWith("cb:brain-hidden:")) localStorage.setItem(k, String(Number(localStorage.getItem(k)) - week));
    }, 8 * 86_400_000);
    await page.reload();
    await expect(card).toBeVisible();
  });

  test("home passes axe", async ({ page }) => {
    await page.goto("/app");
    await expect(page.getByText("Summer Collection is live")).toBeVisible();
    expect(await seriousAxe(page)).toEqual([]);
  });
});
