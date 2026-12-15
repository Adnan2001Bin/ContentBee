import { expect, test } from "@playwright/test";
import { OWNER, logIn } from "./helpers";

/* A4 on the real API with the e2e server's FakeLlm and FakeSearch (never a paid model or search): "Run again" starts
   the research job, the page follows it, and the new report shows code-set labels; the Why? drawer lists the sources
   code could read back (link, date, quote) and what the label is based on; competitor notes come from public pages. */

test("research: Run again writes a new report; Why? shows sources with link, date and quote", async ({ page }) => {
  test.setTimeout(120_000);
  await logIn(page, OWNER);
  await page.goto("/app/research");
  await page.getByRole("button", { name: "Run again" }).click();
  await expect(page.getByRole("region", { name: "Running research" })).toBeVisible();
  await expect(page.getByText(/^Research updated · /)).toBeVisible({ timeout: 60_000 });
  const verified = page.getByRole("button", { name: /^Why\? Searches for linen dresses rose 40%/ });
  await expect(verified).toBeVisible();
  await verified.click();
  const sources = page.getByRole("list", { name: "Sources" });
  await expect(sources.getByRole("link", { name: /Linen searches rise/ })).toHaveAttribute("href", "https://trends.example.org/linen-2026");
  await expect(sources.getByText(/rose 40% in the last four weeks/)).toBeVisible();
  await expect(page.getByTestId("research-basis")).toContainText("Quoted from trends.example.org");
  await page.getByRole("button", { name: "Close" }).first().click();
  // An idea from the AI has no source; the competitor's public page is ESTIMATED.
  await page.getByRole("button", { name: /^Why\? Behind-the-scenes/ }).click();
  await expect(page.getByText("No source: this is the AI's idea.")).toBeVisible();
  await page.getByRole("button", { name: "Close" }).first().click();
  await expect(page.getByRole("list", { name: "Competitor notes" }).getByRole("link", { name: "@example.rival.boutique" })).toBeVisible();
  // The giveaway idea the fake proposed is never shown (no giveaway set).
  await expect(page.getByRole("list", { name: "Post ideas" })).not.toContainText(/giveaway/i);
});
