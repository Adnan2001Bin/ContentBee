import { expect, test } from "@playwright/test";
import { go, grant, headers, logInForm, nextCode, setUpTwoStep, signUp, withReason } from "./admin-helpers";
import { resetTestKnobs, uniqueEmail } from "./helpers";

/* (AD1) The admin dashboard on the real API: a new account granted Super admin (the CLI's grant, through the e2e
   server's test route) logs in, is sent to set up two-step login (the key on the screen → a real TOTP code), logs out,
   logs in again through the code step, opens the overview and users, changes another staff member's role with a reason
   and finds that change in the admin audit log. Anyone who isn't staff gets 404 from /v1/admin. */

test("admin: grant → two-step setup → log in with the code → overview → users → a role change with a reason → the audit row", async ({ page }) => {
  test.setTimeout(180_000);
  await resetTestKnobs(page.request);
  const adminEmail = uniqueEmail("admin");
  const otherEmail = uniqueEmail("support");
  await signUp(page, "Avery Admin", adminEmail);
  await signUp(page, "Sam Support", otherEmail);

  // not staff (signed out here): the same 404 as an unknown endpoint
  const anon = await page.request.get("/v1/admin/me", { headers });
  expect(anon.status()).toBe(404);

  await grant(page, adminEmail, "super_admin");
  await grant(page, otherEmail, "support");

  // first login: the admin area sends staff to set up two-step login before anything else
  await logInForm(page, adminEmail);
  await expect(page.getByRole("heading", { name: "Set up two-step login" })).toBeVisible({ timeout: 30_000 });
  expect((await page.request.get("/v1/admin/overview", { headers })).status()).toBe(403);
  const first = await setUpTwoStep(page);

  // log out, log in again: the password, then the code step
  await page.getByRole("complementary", { name: "Admin" }).getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login/, { timeout: 30_000 });
  await logInForm(page, adminEmail);
  const step = page.getByTestId("two-step");
  await expect(step).toBeVisible({ timeout: 30_000 });
  const second = await nextCode(first.secret, first.window);
  await step.getByLabel("Code").fill(second.code);
  await step.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/admin$/, { timeout: 30_000 });
  await expect(page.getByTestId("tile-signups")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("img", { name: /New sign-ups per day/ })).toBeVisible();

  // users: search finds the new account
  await go(page, "Users");
  await page.getByRole("searchbox", { name: "Search users" }).fill(otherEmail);
  await page.getByRole("searchbox", { name: "Search users" }).press("Enter");
  const users = page.getByRole("region", { name: "Users" });
  await expect(users.getByRole("row")).toHaveCount(2);
  await expect(users).toContainText("Sam Support");
  await expect(users).toContainText("Support");

  // staff and roles: Sam moves from Support to Read-only, with a reason
  await go(page, "Staff and roles");
  await page.getByRole("button", { name: `Change ${otherEmail}'s role` }).click();
  await page.getByRole("dialog").getByLabel("New role").selectOption({ label: "Read-only" });
  await withReason(page, "E2E: moved to read-only", "Change role");
  await expect(page.getByRole("region", { name: "Staff" }).getByRole("row", { name: /Sam Support/ })).toContainText("Read-only");

  // the audit log: who, what and why
  await go(page, "Audit log");
  const row = page.getByRole("region", { name: "Admin audit log" }).getByRole("row").nth(1);
  await expect(row).toContainText("Changed a staff role");
  await expect(row).toContainText("E2E: moved to read-only");
  await expect(row).toContainText(adminEmail);
  await expect(row).toContainText(otherEmail);
});
