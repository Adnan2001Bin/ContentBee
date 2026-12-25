import { expect, test, type Page } from "@playwright/test";
import { go, seriousAxe, setUpTwoStep, sideScroll, withReason } from "./admin-helpers";

/* (AD2) The admin's business pages on the mock API, at desktop and phone widths: billing (a longer trial and a refund in
   part, with the audit rows), the plan editor with its live preview and the free trial, AI usage and cost over a range of
   days, system health with a failed job run again, and settings with an announcement up to the banner in the customer's
   app. Each page: no serious accessibility problem and no sideways scrolling. */

const heading = (page: Page, name: string) => expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
/** To another page inside the app, so the mock keeps what was changed (a phone's admin nav has no link to the app). */
const inApp = (page: Page, href: string) => page.evaluate((to) => (window as unknown as { next: { router: { push: (h: string) => void } } }).next.router.push(to), href);

test.describe("admin business pages (mock)", () => {
  test("billing: the free trials, a longer trial, a refund in part; both are in the audit log", async ({ page }) => {
    await setUpTwoStep(page);
    await go(page, "Billing");
    await heading(page, "Billing");
    const table = page.getByRole("region", { name: "Subscriptions" });
    await expect(table).toBeVisible();
    expect(await seriousAxe(page)).toEqual([]);
    expect(await sideScroll(page)).toBe(0);
    await page.getByRole("group", { name: "Show" }).getByRole("button", { name: /^Free trial/ }).click();
    await expect(table.getByRole("row")).toHaveCount(5); // the header and four
    await table.getByRole("link", { name: "Bloom Florist" }).click();
    await expect(page.getByRole("region", { name: "Help with billing" })).toBeVisible();
    expect(await seriousAxe(page)).toEqual([]);
    expect(await sideScroll(page)).toBe(0);

    await page.getByRole("button", { name: "Extend trial" }).click();
    await page.getByRole("dialog").getByLabel("Days to add").fill("10");
    await expect(page.getByRole("dialog").getByText(/^New end: /)).toBeVisible();
    expect(await seriousAxe(page)).toEqual([]);
    await withReason(page, "Ticket 12: slow start", "Extend trial");
    await expect(page.getByText("The free trial is longer now.")).toBeVisible();

    await page.getByRole("link", { name: "Billing", exact: true }).first().click();
    await heading(page, "Billing");
    await page.getByRole("searchbox", { name: "Search subscriptions" }).fill("velvet");
    await page.getByRole("searchbox", { name: "Search subscriptions" }).press("Enter");
    await table.getByRole("link", { name: "Velvet Nails" }).click();
    const invoices = page.getByRole("region", { name: "Invoices" });
    const pack = invoices.getByRole("row", { name: /30 extra posts/ });
    await pack.getByRole("button", { name: /^Refund / }).click();
    await page.getByRole("dialog").getByLabel("Amount (USD)").fill("5");
    await withReason(page, "Bought by mistake", "Refund $5");
    await expect(pack).toContainText("Partly refunded");
    await expect(pack).toContainText("$5");

    await go(page, "Audit log");
    const log = page.getByRole("region", { name: "Admin audit log" });
    await expect(log.getByRole("row").nth(1)).toContainText("Bought by mistake");
    await expect(log.getByRole("row").nth(1)).toContainText("Velvet Nails");
    await expect(log.getByRole("row").nth(2)).toContainText("Ticket 12: slow start");
  });

  test("plans and pricing: the preview follows what you type; saved with a reason it is on the pricing page, with the new trial", async ({ page }) => {
    await setUpTwoStep(page);
    await go(page, "Plans and pricing");
    await heading(page, "Plans and pricing");
    const card = page.getByTestId("plan-preview").getByTestId("plan-growth");
    await expect(card).toBeVisible();
    expect(await seriousAxe(page)).toEqual([]);
    expect(await sideScroll(page)).toBe(0);

    const month = page.getByLabel(/^Price a month/);
    await month.fill("1"); // less than the smaller plan
    await expect(month).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByRole("button", { name: "Save Growth" })).toBeDisabled();
    expect(await seriousAxe(page)).toEqual([]);
    await month.fill("55");
    await expect(card).toContainText("$55");
    await page.getByRole("button", { name: "Save Growth" }).click();
    await expect(page.getByRole("dialog").getByLabel("What changes")).toContainText("49 → 55");
    await withReason(page, "New price list", "Save Growth");
    await expect(page.getByText("Growth saved.")).toBeVisible();
    await expect(page.getByText("Edited", { exact: true })).toBeVisible();

    await page.getByLabel("Days", { exact: true }).fill("21");
    await page.getByRole("button", { name: "Save free trial" }).click();
    await withReason(page, "Spring offer", "Save free trial");
    await expect(page.getByTestId("plan-preview")).toContainText("Start 21-day free trial");

    await inApp(page, "/pricing");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("21 days free");
    await expect(page.getByTestId("plan-growth")).toContainText("$55");
    await expect(page.getByRole("link", { name: "Start 21-day free trial on Growth" })).toBeVisible();
  });

  test("AI usage and cost: today's warning, a week, days of your own, everything also as a table", async ({ page }) => {
    await setUpTwoStep(page);
    // the Overview says it too, with a link here
    await page.getByRole("link", { name: "AI usage and cost" }).last().click();
    await heading(page, "AI usage and cost");
    await expect(page.getByText(/AI cost is over the daily limit/)).toBeVisible();
    await expect(page.getByRole("img", { name: /AI cost per day/ })).toBeVisible();
    expect(await seriousAxe(page)).toEqual([]);
    expect(await sideScroll(page)).toBe(0);
    const total = page.getByTestId("ai-cost");
    const month = await total.textContent();
    await page.getByRole("button", { name: "Last 7 days" }).click();
    await expect(page.getByRole("button", { name: "Last 7 days" })).toHaveAttribute("aria-pressed", "true");
    await expect(total).not.toHaveText(month!);
    await page.getByLabel("From", { exact: true }).fill("2026-04-05");
    await page.getByLabel("To", { exact: true }).fill("2026-04-04");
    await expect(page.locator("#ai-range-error")).toBeVisible();
    await page.getByLabel("To", { exact: true }).fill("2026-04-05");
    await expect(page.locator("#ai-range-error")).toBeHidden();
    await page.getByText("Show as table").click();
    await expect(page.getByRole("table", { name: /AI cost per day/ }).getByRole("row")).toHaveCount(2); // the header and one day
    await expect(page.getByRole("region", { name: "Most expensive workspaces" })).toBeVisible();
  });

  test("system health: what failed and why; a failed job runs again with a reason", async ({ page }) => {
    await setUpTwoStep(page);
    await go(page, "System health");
    await heading(page, "System health");
    const queues = page.getByRole("region", { name: "Background work" });
    await expect(queues.getByRole("row")).toHaveCount(9);
    await expect(page.getByRole("table", { name: "Extension versions" })).toContainText("Too old");
    await queues.getByRole("button", { name: /^Show 2 failed/ }).click();
    const job = page.getByTestId("job-pub-3812");
    await expect(job).toContainText("Connection terminated due to connection timeout");
    expect(await seriousAxe(page)).toEqual([]);
    expect(await sideScroll(page)).toBe(0);
    await job.getByRole("button", { name: "Run again" }).click();
    await withReason(page, "The database is back", "Run again");
    await expect(page.getByText("It runs again now.")).toBeVisible();
    await expect(job).toBeHidden();
    await expect(queues.getByRole("button", { name: /^Show 1 failed in Publishing/ })).toBeVisible();
    await go(page, "Audit log");
    await expect(page.getByRole("region", { name: "Admin audit log" }).getByRole("row").nth(1)).toContainText("The database is back");
  });

  test("settings: a caption language off, an announcement written, seen and closed in the customer's app", async ({ page }) => {
    await setUpTwoStep(page);
    await go(page, "Settings");
    await heading(page, "Settings");
    const italian = page.getByRole("switch", { name: /^Italian/ });
    await expect(italian).toBeChecked();
    expect(await seriousAxe(page)).toEqual([]);
    expect(await sideScroll(page)).toBe(0);
    await italian.click();
    await withReason(page, "Weak captions for now", "Turn off");
    await expect(italian).not.toBeChecked();

    await page.getByRole("button", { name: "New announcement" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Message").fill("Maintenance tonight at 22:00 UTC. Posts planned in that hour go out right after it.");
    await dialog.getByLabel("How urgent").selectOption({ label: "Warning" });
    await expect(dialog.getByRole("group", { name: "What customers see" }).getByTestId("announcement")).toContainText("Maintenance tonight");
    expect(await seriousAxe(page)).toEqual([]);
    await withReason(page, "Planned work", "Add announcement");
    await expect(page.getByText("Showing now")).toBeVisible();

    await inApp(page, "/app");
    const banner = page.getByTestId("announcement");
    await expect(banner).toHaveText(/Maintenance tonight at 22:00 UTC/);
    expect(await seriousAxe(page)).toEqual([]);
    expect(await sideScroll(page)).toBe(0);
    await banner.getByRole("button", { name: "Close this message" }).click();
    await expect(banner).toHaveCount(0);
    await inApp(page, "/app/calendar");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(banner).toHaveCount(0);
  });
});
