import { expect, test } from "@playwright/test";
import { OWNER, logIn } from "./helpers";

/* B6 on the real API: a campaign planned by the rule-based planner is created with one idea post per slot, and a
   draft's empty slots are filled; both are read back after a reload. Research "Use in plan" is saved too. */

test("creating a campaign makes its posts", async ({ page }) => {
  await logIn(page, OWNER);
  await page.goto("/app/campaigns");
  await page.getByRole("button", { name: "New campaign" }).first().click();
  const d = page.getByRole("dialog");
  await d.getByRole("radio", { name: "New arrivals" }).click();
  await d.getByLabel("Name").fill("Linen week");
  await d.getByRole("button", { name: "Continue" }).click();
  await d.getByRole("list", { name: "Products" }).getByRole("button").first().click();
  await d.getByRole("list", { name: "Products" }).getByRole("button").nth(1).click();
  await d.getByRole("button", { name: "Plan it with AI" }).click();
  const plan = d.getByRole("list", { name: "Proposed posts" });
  await expect(plan).toBeVisible({ timeout: 10_000 });
  const n = await plan.getByRole("listitem").count();
  // (A5) Each proposed post says why it's there.
  await expect(plan.getByText(/^Why: /).first()).toBeVisible();
  await expect(plan).not.toContainText("Free gift");
  await plan.getByRole("button", { name: /^Remove/ }).last().click();
  await d.getByRole("button", { name: `Create ${n - 1} posts` }).click();

  await expect(page).toHaveURL(/\/app\/campaigns\/[0-9a-f-]{36}$/);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Linen week" })).toBeVisible();
  await expect(page.getByText(new RegExp(`^${n - 1} posts in \\d stages`))).toBeVisible();
});

test("a draft's empty slots are filled and stay filled", async ({ page }) => {
  await logIn(page, OWNER);
  await page.goto("/app/campaigns");
  await page.getByRole("link", { name: "Finish draft" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Mother’s Day Gift Edit" })).toBeVisible();
  await page.getByRole("button", { name: /Fill 4 empty slots with AI/ }).click();
  await expect(page.getByText(/The AI drafted 4 posts/)).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Mother’s Day Gift Edit" })).toBeVisible();
  await expect(page.getByText("Not written yet")).toHaveCount(0);
});

test("research: Use in plan is saved; the holiday links to its campaign", async ({ page }) => {
  await logIn(page, OWNER);
  await page.goto("/app/research");
  await expect(page.getByRole("link", { name: /Open the Mother’s Day Gift Edit campaign/ })).toBeVisible();
  await page.getByRole("button", { name: "Use in plan: Linen and cotton are the fabrics people ask about" }).click();
  await expect(page.getByRole("button", { name: "In plan: Linen and cotton are the fabrics people ask about" })).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(page.getByRole("button", { name: "In plan: Linen and cotton are the fabrics people ask about" })).toHaveAttribute("aria-pressed", "true");
});
