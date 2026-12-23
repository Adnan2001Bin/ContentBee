import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/* (R2) Settings → Trend reading → "Your page's insights" on the mock: its own switch (no picks needed), a row per own
   account; the demo browser reads the insights → Analytics shows "Your audience" from your browser (online hours,
   followers, top posts) and the insights list takes them; a checkpoint stops that platform with the red notice until
   Resume. */
async function scenario(page: Page, button: string) {
  await page.getByRole("button", { name: "Open the scenario panel" }).click();
  await page.getByRole("dialog").getByRole("button", { name: button }).click();
  await page.keyboard.press("Escape");
}

test("insights reading: on → a read shows on Analytics → checkpoint stop → Resume", async ({ page }) => {
  await page.goto("/app/settings?tab=trends");
  await page.getByRole("button", { name: "Open the scenario panel" }).click();
  await page.getByRole("switch", { name: "Keep changes after reload" }).click();
  await page.keyboard.press("Escape");
  const card = page.getByRole("region", { name: "Your page's insights" });
  await expect(card).toBeVisible();
  const on = card.getByRole("switch", { name: "Read my insights in my browser" });
  await expect(on).not.toBeChecked();
  await on.click();
  await expect(on).toBeChecked();
  const rows = card.getByRole("list", { name: "Your page's insights" }).getByRole("listitem");
  await expect(rows.first()).toContainText("Last read: Not yet");

  await scenario(page, "Read the page's insights now");
  await expect(rows.first()).not.toContainText("Not yet");
  await expect(rows.first()).toContainText("Next read:");

  await page.goto("/app/analytics");
  const audience = page.getByRole("region", { name: /^Your audience · / }).first();
  await expect(audience).toBeVisible();
  await expect(audience.getByText(/^Your audience is online most around /)).toBeVisible();
  await expect(audience).toContainText("From your browser");
  await expect(audience).toContainText("Followers");
  await expect(audience.getByRole("link").first()).toHaveAttribute("href", /^https:\/\/www\.(facebook|instagram)\.com\/p\/OWN1\/$/);
  // the insights list takes it (ESTIMATED, from your browser)
  await expect(page.getByRole("region", { name: "What the AI learned" }).getByText(/followers are online most around/).first()).toBeVisible();

  await page.goto("/app/settings?tab=trends");
  await scenario(page, "Insights reading hits a checkpoint");
  const stop = page.getByText(/^Trend reading stopped on /).first();
  await expect(stop).toBeVisible();
  await page.getByRole("region", { name: "Trend reading" }).getByRole("button", { name: "Resume" }).click();
  await expect(page.getByText(/^Trend reading resumed on /)).toBeVisible();
});

test("the Analytics audience card has no serious accessibility problems", async ({ page }) => {
  await page.goto("/app/settings?tab=trends");
  await page.getByRole("button", { name: "Open the scenario panel" }).click();
  await page.getByRole("switch", { name: "Keep changes after reload" }).click();
  await page.keyboard.press("Escape");
  const on = page.getByRole("region", { name: "Your page's insights" }).getByRole("switch", { name: "Read my insights in my browser" });
  await on.click();
  await expect(on).toBeChecked();
  await scenario(page, "Read the page's insights now");
  await page.goto("/app/analytics");
  await expect(page.getByRole("region", { name: /^Your audience · / }).first()).toBeVisible();
  await page.waitForTimeout(500);
  const results = await new AxeBuilder({ page }).include("#audience-h").include("section[aria-labelledby=audience-h]").withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
});
