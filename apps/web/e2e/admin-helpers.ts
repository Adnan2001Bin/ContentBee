/* Shared by the admin specs on the mock API (AD1 admin.spec.ts, AD2 admin-business.spec.ts). The mock keeps its state
   while you move around inside the app (links), so each test navigates with the admin nav after the first page load. */
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/** Opens the admin area and sets up two-step login (the demo's Super admin, Avery Quinn). */
export async function setUpTwoStep(page: Page) {
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "Set up two-step login" })).toBeVisible();
  await page.getByLabel("Your password").fill("my own password");
  await page.getByRole("button", { name: "Start setup" }).click();
  await expect(page.getByRole("img", { name: "QR code for your authenticator app" })).toBeVisible();
  await expect(page.getByTestId("backup-codes").getByRole("listitem")).toHaveCount(10);
  await page.getByLabel(/Code from the app/).fill("123456");
  await page.getByLabel("I saved my backup codes").check();
  await page.getByRole("button", { name: "Turn on two-step login" }).click();
  await expect(page.getByTestId("admin-shell")).toBeVisible();
}

export const go = (page: Page, name: string) => page.getByRole("navigation", { name: "Admin pages" }).getByRole("link", { name, exact: true }).click();

/** Types a reason into the open reason dialog and presses its button. */
export async function withReason(page: Page, reason: string, action: string) {
  const dialog = page.getByRole("dialog");
  const button = dialog.getByRole("button", { name: action, exact: true });
  await expect(button).toBeDisabled();
  await dialog.getByLabel(/^Reason/).fill(reason);
  await button.click();
  await expect(dialog).toBeHidden();
}

export async function seriousAxe(page: Page) {
  await page.waitForTimeout(400);
  // the page itself: a toast still fading out (the confirmation of a change) isn't part of it
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).exclude("[data-sonner-toaster]").analyze();
  return results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

/** The page never scrolls sideways (wide tables scroll inside their own box). */
export const sideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
