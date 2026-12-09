import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/* F5 (testing.md): the full onboarding flow to the home page; home widgets show mock data. Plus axe on both pages. */

async function seriousAxe(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  return results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

const main = (page: Page) => page.getByRole("main");
const next = (page: Page) => main(page).getByRole("button", { name: /^(Continue|Make my first plan)/ });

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

    // 2 · Brand
    await expect(page.getByRole("heading", { level: 1, name: "Your look and your voice" })).toBeVisible();
    await page.getByRole("radio", { name: /Playful/ }).click();
    await expect(page.getByRole("radio", { name: /Playful/ })).toHaveAttribute("aria-checked", "true");
    await next(page).click();

    // 3 · Products: the AI reads the photos; the demo catalogue keeps its prices
    await expect(page.getByRole("heading", { level: 1, name: "Add a few products to start" })).toBeVisible();
    await expect(main(page).getByText("Looking at the photo…")).toHaveCount(0, { timeout: 10_000 });
    await expect(main(page).getByRole("button", { name: /^Remove / })).toHaveCount(3);
    await main(page).getByRole("button", { name: /^Remove / }).first().click();
    await expect(main(page).getByRole("button", { name: /^Remove / })).toHaveCount(2);
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(main(page).getByRole("button", { name: /^Remove / })).toHaveCount(3);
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
    await expect(page.getByRole("heading", { level: 1, name: "How much should ContentBee do alone?" })).toBeVisible();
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
    await expect(page.getByRole("heading", { level: 1, name: "Your look and your voice" })).toBeVisible();
    await page.getByRole("button", { name: "Save and finish later" }).click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByText("You stopped at step 2 of 7.")).toBeVisible();
    await page.getByRole("link", { name: "Continue setup" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Your look and your voice" })).toBeVisible();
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
    await page.goto("/onboarding?step=3");
    await expect(page.getByRole("heading", { level: 1, name: "Add a few products to start" })).toBeVisible();
    await expect(main(page).getByText("Looking at the photo…")).toHaveCount(0, { timeout: 10_000 });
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

  test("home passes axe", async ({ page }) => {
    await page.goto("/app");
    await expect(page.getByText("Summer Collection is live")).toBeVisible();
    expect(await seriousAxe(page)).toEqual([]);
  });
});
