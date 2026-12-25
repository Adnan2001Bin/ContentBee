import { expect, test, type Page } from "@playwright/test";
import { go, grant, headers, logInForm, setUpTwoStep, signUp, withReason } from "./admin-helpers";
import { logIn, OWNER, resetTestKnobs, startTrial, uniqueEmail } from "./helpers";

/* (AD2) What staff do on the admin's business pages reaches the customer, on the real API with the fake payment
   provider: a longer free trial, a new plan price on the public pricing page (a running trial keeps its own), an
   announcement for one workspace, and a failed background job that runs again. Every change is in the audit log with
   its reason. One staff member and one customer, each in a browser of their own, through all four tests. */

test.describe.configure({ mode: "serial" });

let staff: Page;
let customer: Page;
const customerEmail = uniqueEmail("shop");

/** What staff changed for everyone (settings, announcements, plan edits) goes back, so no other spec sees it. */
const resetAdmin = async (page: Page) => {
  const res = await page.request.post("/v1/test/admin/reset", { headers });
  expect(res.ok(), `admin reset: ${res.status()}`).toBe(true);
};
const newestAuditRow = async () => {
  await go(staff, "Audit log");
  return staff.getByRole("region", { name: "Admin audit log" }).getByRole("row").nth(1);
};
/** A fact on the customer's Billing page. */
const fact = (page: Page, name: string) => page.locator("dt", { hasText: name }).locator("xpath=following-sibling::dd");

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  staff = await (await browser.newContext()).newPage();
  await resetTestKnobs(staff.request);
  await resetAdmin(staff);
  const email = uniqueEmail("staff");
  await signUp(staff, "Avery Admin", email);
  await grant(staff, email, "super_admin");
  await logInForm(staff, email);
  await setUpTwoStep(staff);

  customer = await (await browser.newContext()).newPage();
  await customer.goto("/signup");
  await customer.getByLabel("Your name").fill("Casey Shop");
  await customer.getByLabel("Email").fill(customerEmail);
  await customer.getByLabel("Password", { exact: true }).fill("a long enough passphrase");
  await customer.getByRole("checkbox", { name: /I agree to the Terms/ }).check();
  await customer.getByRole("button", { name: "Create account" }).click();
  await startTrial(customer);
});

test.afterAll(async () => {
  await resetAdmin(staff);
  await staff.context().close();
  await customer.context().close();
});

test("billing: staff make a free trial longer through the payment provider; the customer sees it", async () => {
  await customer.goto("/app/billing");
  await expect(customer.getByText("14 days left", { exact: true })).toBeVisible({ timeout: 30_000 });

  await go(staff, "Billing");
  const search = staff.getByRole("searchbox", { name: "Search subscriptions" });
  await search.fill(customerEmail);
  await search.press("Enter");
  const table = staff.getByRole("region", { name: "Subscriptions" });
  await expect(table.getByRole("row")).toHaveCount(2);
  await expect(table).toContainText("Free trial");
  await table.getByRole("link").first().click();
  // the card: brand and last four digits only
  await expect(staff.getByRole("region", { name: "Plan" })).toContainText(/ending \d{4}/, { timeout: 15_000 });
  await staff.getByRole("button", { name: "Extend trial" }).click();
  await staff.getByRole("dialog").getByLabel("Days to add").fill("10");
  await withReason(staff, "E2E: ten more days to look around", "Extend trial");

  await customer.reload();
  await expect(customer.getByText("24 days left", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(await newestAuditRow()).toContainText("E2E: ten more days to look around");
});

test("plans: a new price is on the pricing page; a running trial keeps the price it signed up with", async ({ page }) => {
  await go(staff, "Plans and pricing");
  await staff.getByLabel(/^Price a month/).fill("55");
  await expect(staff.getByTestId("plan-preview").getByTestId("plan-growth")).toContainText("$55");
  await staff.getByRole("button", { name: "Save Growth" }).click();
  await withReason(staff, "E2E: new price list", "Save Growth");
  await expect(staff.getByText("Edited", { exact: true })).toBeVisible();

  // a visitor, signed out
  await page.goto("/pricing");
  await expect(page.getByTestId("plan-growth")).toContainText("$55", { timeout: 30_000 });
  await expect(page.getByTestId("plan-starter")).toContainText("$19");
  // the customer's own first charge didn't move
  await customer.reload();
  await expect(fact(customer, "Next charge")).toHaveText(/^\$49 on /, { timeout: 30_000 });
  await expect(await newestAuditRow()).toContainText("E2E: new price list");

  // back to the plan as the code has it
  await go(staff, "Plans and pricing");
  await staff.getByRole("button", { name: "Back to standard" }).first().click();
  await withReason(staff, "E2E: the old list again", "Back to standard");
  await page.reload();
  await expect(page.getByTestId("plan-growth")).toContainText("$49", { timeout: 30_000 });
});

test("announcements: one workspace gets a banner, can close it for good, and nobody else sees it", async ({ page }) => {
  const text = "Your import is done. Have a look at your products.";
  await go(staff, "Settings");
  await staff.getByRole("button", { name: "New announcement" }).click();
  const dialog = staff.getByRole("dialog");
  await dialog.getByLabel("Message").fill(text);
  await dialog.getByLabel("Who sees it").selectOption({ label: "One workspace" });
  await dialog.getByLabel("Workspace", { exact: true }).fill(customerEmail);
  await dialog.getByRole("button", { name: "Find" }).click();
  await dialog.getByRole("list", { name: "Workspaces found" }).getByRole("button").first().click();
  await withReason(staff, "E2E: tell the shop", "Add announcement");
  await expect(staff.getByText("Showing now")).toBeVisible();

  await customer.reload();
  const banner = customer.getByTestId("announcement");
  await expect(banner).toContainText(text, { timeout: 30_000 });
  await logIn(page, OWNER);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const other = await page.evaluate(async () => {
    const h = { "x-cb-csrf": "1" };
    const s = await (await fetch("/v1/session", { headers: h })).json();
    return (await fetch("/v1/announcements", { headers: { ...h, "x-workspace": s.workspace.id } })).json();
  });
  expect(other).toEqual([]);
  await expect(page.getByTestId("announcement")).toHaveCount(0);

  await banner.getByRole("button", { name: "Close this message" }).click();
  await expect(banner).toHaveCount(0);
  await customer.reload();
  await expect(customer.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 30_000 });
  await customer.waitForLoadState("networkidle");
  await expect(banner).toHaveCount(0);
  await expect(await newestAuditRow()).toContainText("E2E: tell the shop");
});

test("system health: a failed background job shows why it failed and runs again", async () => {
  const made = await staff.request.post("/v1/test/admin/failed-job", { headers });
  const job = (await made.json()) as { id: string; state: string };
  expect(job.state).toBe("failed");

  await go(staff, "System health");
  const queues = staff.getByRole("region", { name: "Background work" });
  await queues.getByRole("button", { name: /^Show 1 failed in Hourly work/ }).click();
  const row = staff.getByTestId(`job-${job.id}`);
  await expect(row).toContainText("connect ECONNREFUSED");
  await row.getByRole("button", { name: "Run again" }).click();
  await withReason(staff, "E2E: the database is back", "Run again");
  await expect(row).toHaveCount(0, { timeout: 15_000 });
  // it worked this time: nothing failed is left in that queue
  await staff.getByRole("button", { name: "Refresh" }).click();
  await expect(queues.getByRole("button", { name: /failed in Hourly work/ })).toHaveCount(0, { timeout: 15_000 });
  const audit = await newestAuditRow();
  await expect(audit).toContainText("E2E: the database is back");
  await expect(audit).toContainText("Hourly work");
});
