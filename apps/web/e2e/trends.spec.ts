import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/* (R1) Settings → Trend reading on the mock: picks (hashtags as chips, competitors per platform), save, turn on; the
   demo browser reads a page → the Research page shows platform signals "From your browser"; a checkpoint stops that
   platform with a red notice until Resume. */
async function scenario(page: Page, button: string) {
  await page.getByRole("button", { name: "Open the scenario panel" }).click();
  await page.getByRole("dialog").getByRole("button", { name: button }).click();
  await page.keyboard.press("Escape");
}

test("trend reading: picks → on → a read shows on Research → checkpoint stop → Resume", async ({ page }) => {
  await page.goto("/app/settings?tab=trends");
  // keep the demo data across the page loads below
  await page.getByRole("button", { name: "Open the scenario panel" }).click();
  await page.getByRole("switch", { name: "Keep changes after reload" }).click();
  await page.keyboard.press("Escape");
  const main = page.getByRole("region", { name: "Trend reading" });
  await expect(main).toBeVisible();
  const on = main.getByRole("switch", { name: "Read trends in my browser" });
  await expect(on).not.toBeChecked();

  const tag = page.getByRole("textbox", { name: "Add a hashtag" });
  for (const h of ["bread", "#Sourdough", "bakery", "pastry", "croissant"]) {
    await tag.fill(h);
    await tag.press("Enter");
  }
  const tags = page.getByRole("list", { name: "Niche hashtags" });
  await expect(tags.getByRole("listitem")).toHaveCount(5);
  await expect(tags).toContainText("#sourdough");
  const handle = page.getByRole("textbox", { name: "Handle or page name" });
  for (const h of ["@rival_bakery", "corner.cafe"]) {
    await handle.fill(h);
    await handle.press("Enter");
  }
  await expect(page.getByRole("list", { name: "Competitors" }).getByRole("listitem")).toHaveCount(2);
  await page.getByRole("button", { name: "Save picks" }).click();
  await expect(page.getByText("Picks saved")).toBeVisible();

  await on.click();
  await expect(on).toBeChecked();

  await scenario(page, "Read a trend page now");
  await expect(page.getByRole("region", { name: "Recent reads" }).getByText("done").first()).toBeVisible();
  await expect(main.getByText("Not yet")).toBeHidden();

  await page.goto("/app/research");
  const signals = page.getByRole("list", { name: "Platform signals" });
  await expect(signals.getByText("From your browser").first()).toBeVisible();
  await expect(signals).toContainText(/top posts/);

  await page.goto("/app/settings?tab=trends");
  await scenario(page, "Trend reading hits a checkpoint");
  // the alert title (the badge and a toast may say the same)
  const stop = page.getByText(/^Trend reading stopped on /).first();
  await expect(stop).toBeVisible();
  await page.getByRole("region", { name: "Trend reading" }).getByRole("button", { name: "Resume" }).click();
  await expect(page.getByText(/^Trend reading resumed on /)).toBeVisible();
  await expect(stop).toBeHidden();
});

test("the Trend reading tab has no serious accessibility problems", async ({ page }) => {
  await page.goto("/app/settings?tab=trends");
  await expect(page.getByRole("region", { name: "Trend reading" })).toBeVisible();
  await page.waitForTimeout(500);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
});
