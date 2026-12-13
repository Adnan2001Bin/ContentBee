import { expect, test } from "@playwright/test";
import { OWNER, logIn } from "./helpers";

/* B6 on the real API: Autopilot rules are saved (read back after a reload), the 7-day projection comes from real
   posts, and Reset puts the recommended rules back. */

test("Autopilot rules are saved and reset", async ({ page }) => {
  await logIn(page, OWNER);
  await page.goto("/app/automation");
  await expect(page.getByText(/Next 7 days with these rules: \d+ would post by themselves, [1-9]\d* come to you/)).toBeVisible();
  const out = page.locator("output[aria-label='Max posts a day']");
  const before = Number(await out.textContent());
  await page.getByRole("button", { name: "More posts a day" }).click();
  await page.getByRole("textbox", { name: "Add a topic" }).fill("Charity events");
  await page.getByRole("textbox", { name: "Add a topic" }).press("Enter");
  const slider = page.getByRole("slider", { name: "Minimum quality score" });
  const score = String(Number(await slider.inputValue()) - 1); // read, not assumed: a retry starts from what the last try saved
  await slider.focus();
  await slider.press("ArrowLeft");
  await expect(slider).toHaveValue(score);
  await expect(page.getByRole("button", { name: "Remove Charity events" })).toBeVisible();

  await expect(async () => {
    await page.reload();
    await expect(out).toHaveText(String(before + 1), { timeout: 2000 });
    await expect(page.getByRole("slider", { name: "Minimum quality score" })).toHaveValue(score, { timeout: 2000 });
  }).toPass({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Remove Charity events" })).toBeVisible();

  await page.getByRole("button", { name: "Reset to recommended" }).click();
  await expect(page.getByRole("button", { name: "Remove Charity events" })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("slider", { name: "Minimum quality score" })).toHaveValue("90");
  await expect(page.getByRole("button", { name: "Remove Charity events" })).toHaveCount(0);
});
