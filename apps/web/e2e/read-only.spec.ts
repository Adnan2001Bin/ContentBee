import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";

/* A workspace whose plan has ended (fix round 2026-12-25), on the mock API at desktop and phone widths: Home says so with
   Resubscribe instead of "everything is on track", the main buttons for a change are off and say why (a tooltip, and a
   message on a click or tap), the Business brain can be read but not changed, and nothing in the demo changes. The same
   workspace without a name (setup never finished) is called "Your workspace". */

const READ_ONLY = /This workspace is read-only|plan (has )?ended/i;

/** The demo as it is after its plan ended, kept over page loads. */
async function endedPlan(page: Page, change: Record<string, unknown> = {}) {
  await page.goto("/app/billing");
  await page.getByRole("button", { name: "Open the scenario panel" }).click();
  await page.getByRole("dialog").getByRole("switch", { name: "Keep changes after reload" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("region", { name: "Current plan" })).toBeVisible();
  await page.evaluate((w) => {
    const db = JSON.parse(localStorage.getItem("cb:mock-db")!);
    db.sub = { state: "read_only", plan: null, trialEndsOn: null, trialUsed: true, topup: 0, pending: null, sessions: {} };
    Object.assign(db.workspace, w);
    localStorage.setItem("cb:mock-db", JSON.stringify(db));
  }, change);
}
const saved = (page: Page) => page.evaluate(() => {
  const db = JSON.parse(localStorage.getItem("cb:mock-db")!);
  return JSON.stringify([db.posts, db.products, db.campaigns, db.workspace]);
});
async function seriousAxe(page: Page) {
  await page.waitForTimeout(500);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).exclude("[data-sonner-toaster]").analyze();
  return results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}
const message = (page: Page) => page.locator("[data-sonner-toast]").filter({ hasText: READ_ONLY });
/** A real click on a button that is off: Playwright waits for `aria-disabled` to go away without `force`. */
const press = (b: Locator) => b.click({ force: true });

test("Home says the plan has ended, with Resubscribe; no post keeps its time; Approve is off and says why", async ({ page, isMobile }) => {
  await endedPlan(page);
  await page.goto("/app");
  const main = page.getByRole("main");
  await expect(main.getByText("Your plan has ended. Nothing is planned, written or published until you resubscribe.")).toBeVisible();
  await expect(main.getByText(/on track/)).toHaveCount(0);
  await expect(main.getByText("Planned, on hold")).toBeVisible();
  await expect(main.getByText("Nothing goes out until you resubscribe.").first()).toBeVisible();
  await expect(main.getByRole("button", { name: "Pause", exact: true })).toHaveCount(0);
  // in the banner of every page, and in Pause's place
  const fix = main.getByRole("link", { name: "Resubscribe" });
  await expect(fix).toHaveCount(2);
  for (const a of await fix.all()) await expect(a).toHaveAttribute("href", "/app/billing?resubscribe=1");
  expect(await seriousAxe(page)).toEqual([]);

  const before = await saved(page);
  const approve = main.getByRole("button", { name: /^Approve “/ }).first();
  await expect(approve).toHaveAttribute("aria-disabled", "true");
  if (!isMobile) {
    await approve.hover();
    await expect(page.getByRole("tooltip")).toContainText(READ_ONLY);
  }
  await press(approve);
  await expect(message(page)).toBeVisible();
  expect(await saved(page)).toBe(before);

  // Create: off, in the top bar or the phone's bar
  const create = page.getByRole("button", { name: "Create", exact: true }).filter({ visible: true });
  await expect(create).toHaveAttribute("aria-disabled", "true");
  await press(create);
  await expect(page).toHaveURL(/\/app$/);
  // the mode chip says it too, without a pause
  await page.getByRole("button", { name: /^Read-only: nothing goes out/ }).click();
  const menu = page.getByRole("dialog");
  await expect(menu.getByText(/Pause all posting|Resume posting/)).toHaveCount(0);
  await menu.getByRole("link", { name: "Resubscribe" }).click();
  await expect(page.getByRole("dialog", { name: "Resubscribe" })).toBeVisible();
});

test("calendar, campaigns, approvals and the editor: the buttons for a change are off", async ({ page }) => {
  await endedPlan(page);
  await page.goto("/app/calendar");
  const before = await saved(page);
  const generate = page.getByRole("button", { name: "Generate next week" });
  await expect(generate).toHaveAttribute("aria-disabled", "true");
  await press(generate);
  await expect(message(page)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.goto("/app/campaigns");
  await expect(page.getByRole("button", { name: /New campaign/ }).first()).toHaveAttribute("aria-disabled", "true");

  await page.goto("/app/approvals");
  const detail = page.getByRole("region", { name: "Post details" });
  if (!(await detail.isVisible())) await page.getByRole("list", { name: "Posts" }).getByRole("listitem").first().getByRole("button").first().click();
  for (const name of ["Approve", "Reject"]) await expect(detail.getByRole("button", { name, exact: true })).toHaveAttribute("aria-disabled", "true");

  await page.goto("/app/studio/c11");
  await expect(page.getByRole("textbox", { name: "Caption" }).first()).toBeVisible();
  for (const name of ["Save", "Send for approval"]) await expect(page.getByRole("button", { name, exact: true }).first()).toHaveAttribute("aria-disabled", "true");
  expect(await saved(page)).toBe(before);
});

test("the Business brain can be read, not changed; the links in it still work", async ({ page }) => {
  await endedPlan(page);
  await page.goto("/app/brand");
  await expect(page.getByLabel("Business name")).toBeDisabled();
  await expect(page.getByText("Changes are off")).toBeVisible();
  await expect(page.getByText("All changes saved")).toHaveCount(0);
  // a button in the fields looks off as well (the fieldset's styles)
  await page.getByRole("tab", { name: "Brand kit" }).click();
  const tone = page.getByRole("radiogroup", { name: "Tone of voice" }).getByRole("radio").first();
  await expect(tone).toBeDisabled();
  await expect(tone).toHaveCSS("opacity", "0.45");
  expect(await seriousAxe(page)).toEqual([]);

  await page.getByRole("tab", { name: /^Products/ }).click();
  await expect(page.getByRole("button", { name: "Add product" }).first()).toHaveAttribute("aria-disabled", "true");
  const before = await saved(page);
  await page.getByRole("list", { name: "Products" }).getByRole("button").first().click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("textbox", { name: "Name", exact: true })).toBeDisabled();
  await expect(sheet.getByRole("button", { name: "Save", exact: true })).toHaveAttribute("aria-disabled", "true");
  await press(sheet.getByRole("button", { name: "Save", exact: true }));
  await expect(message(page)).toBeVisible();
  await sheet.getByRole("button", { name: "Cancel" }).click();
  expect(await saved(page)).toBe(before);
});

test("a workspace that never finished setup is called \"Your workspace\" (letters YW), and its plan stands alone", async ({ page, isMobile }) => {
  await endedPlan(page, { name: "", initials: "", city: "" });
  await page.goto("/app");
  const chip = page.getByTitle("You are working in this workspace");
  await expect(chip).toContainText("YW");
  await expect(chip).toContainText("Your workspace");
  if (isMobile) return; // the switcher is in the sidebar
  const switcher = page.getByRole("button", { name: "Workspace: Your workspace. Switch workspace" });
  await expect(switcher).toContainText("Your workspace");
  await expect(switcher).not.toContainText("·");
  await switcher.click();
  await expect(page.getByRole("dialog").getByRole("button", { name: /^Your workspace/ })).toHaveAttribute("aria-current", "true");
});
