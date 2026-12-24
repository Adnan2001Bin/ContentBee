import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/* (AD1) The admin area on the mock API, at desktop and phone widths: two-step setup (QR code, backup codes), the
   overview, users (search, open, suspend with a reason) and the audit row, a custom role and a staff member with it who
   sees only their pages, workspaces and view as customer (read-only, logged). The mock keeps its state while you move
   around inside the app (links), so each test navigates with the admin nav after the first page load. */

async function setUpTwoStep(page: Page) {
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

const go = (page: Page, name: string) => page.getByRole("navigation", { name: "Admin pages" }).getByRole("link", { name, exact: true }).click();

/** Types a reason into the open reason dialog and presses its button. */
async function withReason(page: Page, reason: string, action: string) {
  const dialog = page.getByRole("dialog");
  const button = dialog.getByRole("button", { name: action, exact: true });
  await expect(button).toBeDisabled();
  await dialog.getByLabel(/^Reason/).fill(reason);
  await button.click();
  await expect(dialog).toBeHidden();
}

async function seriousAxe(page: Page) {
  await page.waitForTimeout(400);
  // the page itself: a toast still fading out (the confirmation of a change) isn't part of it
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).exclude("[data-sonner-toaster]").analyze();
  return results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

test.describe("admin area (mock)", () => {
  test("two-step setup → overview → suspend a person with a reason → the audit log shows who, what and why", async ({ page }) => {
    await setUpTwoStep(page);
    await expect(page.getByRole("heading", { name: "Overview", level: 1 })).toBeVisible();
    await expect(page.getByTestId("tile-signups")).toContainText("Sign-ups, 7 days");
    await expect(page.getByRole("img", { name: /New sign-ups per day/ })).toBeVisible();
    expect(await seriousAxe(page)).toEqual([]);

    await go(page, "Users");
    await expect(page.getByRole("heading", { name: "Users", level: 1 })).toBeVisible();
    await page.getByRole("searchbox", { name: "Search users" }).fill("bloom");
    await page.getByRole("searchbox", { name: "Search users" }).press("Enter");
    const table = page.getByRole("region", { name: "Users" });
    await expect(table.getByRole("row")).toHaveCount(2); // the header and one person
    await table.getByRole("link").first().click();
    await expect(page.getByRole("region", { name: "Account" })).toBeVisible();
    expect(await seriousAxe(page)).toEqual([]);
    await page.getByRole("button", { name: "Suspend", exact: true }).click();
    await withReason(page, "Spam reports from the platform", "Suspend");
    await expect(page.getByText("Suspended. Their sessions ended; they can't log in.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Restore", exact: true })).toBeVisible();

    await go(page, "Audit log");
    const log = page.getByRole("region", { name: "Admin audit log" });
    const first = log.getByRole("row").nth(1);
    await expect(first).toContainText("Suspended a person");
    await expect(first).toContainText("Spam reports from the platform");
    await expect(first).toContainText("Avery Quinn");
    expect(await seriousAxe(page)).toEqual([]);
  });

  test("a custom role with two permissions; a staff member with it sees only those pages", async ({ page }) => {
    await setUpTwoStep(page);
    await go(page, "Staff and roles");
    await page.getByRole("radio", { name: "Roles" }).click();
    await page.getByRole("button", { name: "New role" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("checkbox", { name: /See billing/ })).toBeDisabled(); // comes with AD2
    await dialog.getByLabel("Name", { exact: true }).fill("Night shift");
    await dialog.getByRole("checkbox", { name: /See the overview/ }).check();
    await dialog.getByRole("checkbox", { name: /See workspaces/ }).check();
    await withReason(page, "Weekend cover", "Create role");
    await expect(page.getByTestId("role-Night shift")).toContainText("See the overview · See workspaces");
    expect(await seriousAxe(page)).toEqual([]);

    await page.getByRole("radio", { name: "Staff" }).click();
    await page.getByRole("button", { name: "Change jordan@contentbee.example's role" }).click();
    await page.getByRole("dialog").getByLabel("New role").selectOption({ label: "Night shift" });
    await withReason(page, "Covers weekends now", "Change role");
    await expect(page.getByRole("region", { name: "Staff" }).getByRole("row", { name: /Jordan Lee/ })).toContainText("Night shift");

    // the demo signs in as Jordan (scenario panel): only Overview and Workspaces
    await page.getByRole("button", { name: "Open the scenario panel" }).click();
    await page.getByRole("dialog").getByRole("combobox", { name: "Staff member" }).selectOption({ label: "Jordan Lee · Night shift" });
    await expect(page.getByText("Signed in as Jordan Lee (Night shift).")).toBeVisible();
    await page.keyboard.press("Escape");
    const nav = page.getByRole("navigation", { name: "Admin pages" });
    await expect(nav.getByRole("link")).toHaveText(["Overview", "Workspaces"]);
    await go(page, "Workspaces");
    await expect(page.getByRole("heading", { name: "Workspaces", level: 1 })).toBeVisible();
  });

  test("a workspace's details, then view as customer: read-only screens with a banner, logged with the reason", async ({ page }) => {
    await setUpTwoStep(page);
    await go(page, "Workspaces");
    await page.getByRole("searchbox", { name: "Search workspaces" }).fill("Fashion");
    await page.getByRole("searchbox", { name: "Search workspaces" }).press("Enter");
    await page.getByRole("region", { name: "Workspaces" }).getByRole("link").first().click();
    await expect(page.getByRole("region", { name: "Connected accounts" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Browser extension" })).toContainText(/Online|Offline/);
    await expect(page.getByRole("region", { name: /^Members/ })).toBeVisible();
    expect(await seriousAxe(page)).toEqual([]);

    await page.getByRole("button", { name: "View as customer" }).click();
    await withReason(page, "Ticket 77: the calendar looks empty", "View as customer");
    await expect(page).toHaveURL(/\/admin\/workspaces\/[^/]+\/view$/);
    await expect(page.getByText(/^Viewing .+ as the customer\./)).toBeVisible();
    await expect(page.getByText(/Read-only: nothing can be changed/)).toBeVisible();
    await expect(page.getByTestId("view-as-screen")).toBeVisible();
    // the customer's own buttons are off here, with the reason
    const pause = page.getByTestId("view-as-screen").getByRole("button", { name: "Pause", exact: true });
    await expect(pause).toHaveAttribute("aria-disabled", "true");
    await pause.click({ force: true }); // a real click: Playwright waits for an `aria-disabled` button otherwise
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: "You're viewing as the customer: nothing can be changed here." })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("radio", { name: "Approvals" }).click();
    await expect(page.getByTestId("view-as-screen").getByRole("list", { name: "Posts" })).toBeVisible();
    await page.getByRole("radio", { name: "Calendar" }).click();
    await expect(page.getByTestId("view-as-screen")).toBeVisible();
    await page.getByRole("button", { name: "End view" }).click();
    await expect(page.getByRole("region", { name: "Connected accounts" })).toBeVisible();

    await go(page, "Audit log");
    const first = page.getByRole("region", { name: "Admin audit log" }).getByRole("row").nth(1);
    await expect(first).toContainText("Viewed as the customer");
    await expect(first).toContainText("Ticket 77: the calendar looks empty");
  });
});
