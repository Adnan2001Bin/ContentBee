import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/* F4: landing, pricing, log in / sign up (testing.md: landing renders all sections; nav and CTA lead to signup; mobile layout; axe passes). */

async function seriousAxe(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  return results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

test.describe("marketing site", () => {
  test("the landing page renders every section", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle("ContentBee · Your AI marketing team");
    await expect(page.getByRole("heading", { level: 1, name: /Your AI marketing team/ })).toBeVisible();
    for (const name of [
      "Posts through the official APIs of",
      /One loop, every week/,
      /Everything a small shop needs/,
      /Approve between customers/,
      /Simple monthly prices/,
      "Questions owners ask us",
      /Your next week of posts/,
    ]) {
      await expect(page.getByRole("heading", { level: 2, name })).toBeAttached();
    }
    // Data-driven parts arrive through the mock API.
    await expect(page.getByTestId("hero-stage").getByText(/^Quality \d+\/100$/)).toBeVisible();
    await expect(page.getByTestId("plan-growth")).toBeAttached();
    await expect(page.getByRole("button", { name: "Do you need my social media passwords?" })).toBeAttached();
    await expect(page.getByRole("contentinfo")).toBeAttached();
  });

  test("the nav and the main CTA lead to sign-up", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("banner").getByRole("link", { name: "Start free trial" }).click();
    await expect(page).toHaveURL(/\/signup$/);
    await expect(page.getByRole("heading", { level: 1, name: "Create your account" })).toBeVisible();

    await page.goto("/");
    await page.locator("#top").getByRole("link", { name: "Start free trial" }).click();
    await expect(page).toHaveURL(/\/signup$/);
  });

  test("the pricing teaser switches to yearly and a plan starts sign-up with that plan", async ({ page }) => {
    await page.goto("/");
    const pricing = page.locator("#pricing");
    await pricing.scrollIntoViewIfNeeded();
    await expect(pricing.getByTestId("plan-growth")).toContainText("/ month");
    await pricing.getByRole("radio", { name: "Yearly" }).click();
    await expect(pricing.getByTestId("plan-growth")).toContainText("/ year");
    await pricing.getByRole("link", { name: "Start 14-day free trial on Growth" }).click();
    await expect(page).toHaveURL(/\/signup\?plan=growth$/);
    await expect(page.getByText("Start your 14-day free trial on Growth.")).toBeVisible();
  });

  test("the mode switch and the Telegram demo respond", async ({ page }) => {
    await page.goto("/#approve");
    const section = page.locator("#approve");
    await section.getByRole("radiogroup", { name: "Posting mode", exact: true }).getByRole("radio", { name: "Autopilot" }).click();
    await expect(section.getByTestId("mode-pane")).toContainText("It goes out by itself");
    // The chat plays once it is on screen (content loading above can push it away after the hash jump).
    const chat = section.getByTestId("chat-demo");
    await chat.scrollIntoViewIfNeeded();
    await expect(chat.getByText(/Published on/)).toBeVisible({ timeout: 8000 });
    await section.getByRole("button", { name: "Replay" }).click();
    await expect(chat.getByRole("button", { name: "✅ Approve" })).toBeVisible();
    await expect(chat.getByText(/Published on/)).toBeHidden();
    await expect(chat.getByText(/Approved\. It goes out/)).toBeVisible({ timeout: 5000 });
  });

  test("the mobile layout uses the menu and stacks the hero", async ({ page, isMobile }) => {
    test.skip(!isMobile, "phone layout only");
    await page.goto("/");
    await expect(page.getByRole("navigation", { name: "Site" })).toBeHidden();
    await page.getByRole("button", { name: "Menu" }).click();
    const menu = page.getByRole("dialog");
    await expect(menu.getByRole("link", { name: "Pricing" })).toBeVisible();
    await menu.getByRole("link", { name: "Pricing" }).click();
    await expect(page).toHaveURL(/\/pricing$/);
    await page.goto("/");
    // No sideways scrolling on a phone.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    // The hero shows the phone, not the calendar window.
    await expect(page.getByTestId("hero-stage").getByText(/^Quality \d+\/100$/)).toBeVisible();
    await expect(page.getByTestId("hero-stage").getByText("This week")).toBeHidden();
  });

  test("pricing compares plans", async ({ page }) => {
    await page.goto("/pricing");
    await expect(page.getByRole("heading", { level: 1, name: /Simple monthly prices/ })).toBeVisible();
    const table = page.getByTestId("compare-table");
    await expect(table.getByRole("rowheader", { name: "Autopilot with rules" })).toBeVisible();
    await page.getByRole("radio", { name: "Yearly" }).click();
    await expect(table.getByText("Prices per year", { exact: true })).toBeVisible();
  });

  test("log in shows the error for a wrong password, then lands in the app", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByLabel("Email")).not.toHaveValue("");
    await page.getByRole("textbox", { name: "Password" }).fill("wrong");
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await expect(page.getByTestId("auth-error")).toContainText("don't match");
    await page.getByRole("textbox", { name: "Password" }).fill("any-password");
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await expect(page).toHaveURL(/\/app$/);
  });

  test("(G1) Continue with Google: the demo logs in, shows it under Settings → Your login, and a failed Google sign-in reads plainly", async ({ page, isMobile }) => {
    await page.goto("/login?error=access_denied");
    await expect(page.getByTestId("google-error")).toHaveText("Google sign-in was cancelled. Nothing was changed.");
    await page.getByRole("button", { name: "Continue with Google" }).click();
    await expect(page).toHaveURL(/\/app$/);
    // the demo keeps this in memory: move inside the app without a reload
    if (isMobile) {
      await page.getByRole("button", { name: "More" }).click();
      await page.getByRole("dialog").getByRole("link", { name: "Settings" }).click();
    } else await page.getByRole("link", { name: "Settings" }).first().click();
    await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Your login" }).click();
    await expect(page.getByRole("heading", { name: "Your login" })).toBeVisible();
    await expect(page.getByTestId("login-google")).toContainText("Signed in with Google");
    await page.getByRole("button", { name: "Remove Google" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove Google" }).click();
    await expect(page.getByTestId("login-google")).toContainText("Not linked");
  });

  for (const path of ["/", "/pricing", "/login", "/signup"]) {
    test(`${path} has no serious accessibility problems`, async ({ page }) => {
      // the landing loops animate forever; measure contrast on still frames
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.waitForLoadState("networkidle");
      // Let entrance animations finish so contrast is measured on the final colours.
      await page.waitForTimeout(1200);
      expect(await seriousAxe(page)).toEqual([]);
    });
  }
});
