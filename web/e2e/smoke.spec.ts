import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.describe("smoke", () => {
  test("the app loads with its shell and demo data", async ({ page, isMobile }) => {
    await page.goto("/app");
    await expect(page).toHaveTitle(/Home · ContentBee/);
    await expect(page.getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening)/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Mode:/ })).toBeVisible();
    if (isMobile) {
      await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /Approvals/ })).toBeVisible();
    } else {
      await expect(page.getByRole("complementary", { name: "Main" })).toBeVisible();
      await expect(page.getByRole("button", { name: /Workspace: Fashion Store/ })).toBeVisible();
    }
    // Mock data arrives through the API (after the fake delay).
    await expect(page.getByText("Summer Collection is live")).toBeVisible();
  });

  test("navigation moves between pages", async ({ page, isMobile }) => {
    await page.goto("/app");
    if (isMobile) {
      await page.getByRole("button", { name: "More" }).click();
      await page.getByRole("dialog").getByRole("link", { name: "Accounts" }).click();
    } else {
      await page.getByRole("link", { name: "Accounts" }).click();
    }
    await expect(page).toHaveURL(/\/app\/accounts$/);
    await expect(page.getByRole("heading", { level: 1, name: "Accounts" })).toBeVisible();
    await expect(page.getByText("Needs reconnect").or(page.getByText("Expiring soon")).first()).toBeVisible();
  });

  test("the scenario panel can force an error state", async ({ page }) => {
    await page.goto("/app/campaigns");
    await expect(page.getByText("Summer Collection", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Open the scenario panel" }).click();
    await page.getByRole("radio", { name: "Error" }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("alert").filter({ hasText: "couldn't load" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  test("the home page has no serious accessibility problems", async ({ page }) => {
    await page.goto("/app");
    await expect(page.getByText("Summer Collection is live")).toBeVisible();
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  });
});
