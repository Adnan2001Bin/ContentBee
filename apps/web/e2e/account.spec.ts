import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/* F12 (testing.md): roles restrict actions; the workspace switch changes data. */

async function panel(page: Page) {
  await page.getByRole("button", { name: "Open the scenario panel" }).click();
  return page.getByRole("dialog");
}
async function force(page: Page, state: "Empty" | "Error") {
  await (await panel(page)).getByRole("radio", { name: state }).click();
  await page.keyboard.press("Escape");
}
async function seriousAxe(page: Page) {
  await page.waitForTimeout(500);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  return results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}
const section = (page: Page, name: string) => page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name });

test.describe("roles", () => {
  test("an editor can't approve, and settings are read-only for them", async ({ page, isMobile }) => {
    await page.goto("/app/approvals");
    await expect(page.getByRole("list", { name: "Posts" })).toBeVisible();
    const p = await panel(page);
    await p.getByRole("combobox", { name: "Signed in as" }).selectOption({ label: "Ryan Adams · Editor" });
    await expect(page.getByText("Signed in as Ryan Adams (Editor).")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("status").filter({ hasText: "You're signed in as Editor." })).toBeVisible();

    await page.getByRole("checkbox", { name: "Select all" }).check();
    await page.getByRole("button", { name: "Approve selected" }).click();
    await expect(page.getByText("As an Editor you can't approve or reject posts. Ask the owner.")).toBeVisible();

    if (isMobile) {
      await page.getByRole("button", { name: "More" }).click();
      await page.getByRole("dialog").getByRole("link", { name: "Settings" }).click();
    } else await page.getByRole("link", { name: "Settings" }).first().click();
    await expect(page.getByText("Only the owner can change settings. You can look around.")).toBeVisible();
    await expect(page.getByLabel("Workspace name")).toBeDisabled();
  });
});

test.describe("workspaces", () => {
  test("switching to a client changes the data, and switching back restores it", async ({ page }) => {
    await page.goto("/app/clients");
    await expect(page.getByText("You're working in")).toContainText("Fashion Store");
    await page.getByRole("radio", { name: /Needs attention/ }).click();
    await expect(page.getByRole("button", { name: "Open Glow Salon" })).toHaveCount(0);
    await page.getByRole("radio", { name: /^All/ }).click();

    await page.getByRole("button", { name: "Open Spice Route Restaurant" }).first().click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByText("Now working in Spice Route Restaurant")).toBeVisible();
    await expect(page.getByText("5 posts need you")).toBeVisible();
    await expect(page.getByText("Summer Collection is live")).toHaveCount(0);

    await page.getByRole("link", { name: "Approvals" }).first().click();
    await expect(page.getByText("5 posts are waiting.")).toBeVisible();

    await page.goto("/app/clients");
    await expect(page.getByText("You're working in")).toContainText("Fashion Store");
  });

  test("a new client workspace is created and opened for setup", async ({ page }) => {
    await page.goto("/app/clients");
    await page.getByRole("button", { name: "New workspace" }).click();
    const d = page.getByRole("dialog");
    await d.getByLabel("Client business name").fill("Harbour Bakery");
    await d.getByLabel("Country and currency").selectOption("Australia");
    await expect(d.getByText("Sets currency (AUD)")).toBeVisible();
    await d.getByRole("button", { name: "Create and set up" }).click();
    await expect(page).toHaveURL(/\/onboarding/);
    await expect(page.getByText("Harbour Bakery is ready")).toBeVisible();
  });
});

test.describe("settings", () => {
  test("rename the workspace, change a role with undo, invite a teammate", async ({ page, isMobile }) => {
    await page.goto("/app/settings");
    const name = page.getByLabel("Workspace name");
    await name.fill("Fashion House");
    await name.press("Enter");
    await expect(page.getByText("Workspace name saved")).toBeVisible();
    if (!isMobile) await expect(page.getByRole("button", { name: /Workspace: Fashion House/ })).toBeVisible();

    await section(page, "Team & roles").click();
    await page.getByRole("combobox", { name: "Role for Ryan Adams" }).selectOption("viewer");
    await expect(page.getByText("Ryan Adams is now Viewer")).toBeVisible();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByText("Ryan Adams is Editor again")).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Role for Ryan Adams" })).toHaveValue("editor");

    await page.getByRole("button", { name: "Invite" }).click();
    const d = page.getByRole("dialog");
    await d.getByLabel("Email").fill("lee@fashionstore.example");
    await d.getByRole("radio", { name: /Viewer/ }).click();
    await d.getByRole("button", { name: "Send invite" }).click();
    await expect(page.getByText("Invite sent to lee@fashionstore.example")).toBeVisible();
    await expect(page.getByRole("row", { name: /lee@fashionstore.example/ })).toContainText("Invited");
  });

  test("region follows the country; notifications and audit log", async ({ page }) => {
    await page.goto("/app/settings?tab=region");
    await page.getByLabel("Country").selectOption("Germany");
    await expect(page.getByText("Region set to Germany · EUR")).toBeVisible();
    await expect(page.getByRole("group", { name: "Preview" })).toContainText("€");
    await page.getByRole("button", { name: "Add language" }).click();
    await page.getByRole("button", { name: /Deutsch/ }).click();
    await expect(page.getByText("German added to caption languages")).toBeVisible();

    await section(page, "Notifications").click();
    const sw = page.getByRole("switch", { name: "A post failed: Email" });
    await expect(sw).toBeChecked();
    await sw.click();
    await expect(sw).not.toBeChecked();

    await section(page, "Audit log").click();
    await expect(page.getByRole("table", { name: "Audit log" })).toContainText("Set the region to Germany · EUR");
    await page.getByLabel("Search actions").fill("zzz no match");
    await expect(page.getByText("No matching actions")).toBeVisible();
  });

  test("danger zone asks for the exact name before deleting", async ({ page }) => {
    await page.goto("/app/settings?tab=danger");
    await page.getByRole("button", { name: "Delete workspace" }).click();
    const d = page.getByRole("dialog");
    const go = d.getByRole("button", { name: "Delete forever" });
    await expect(go).toBeDisabled();
    await d.getByLabel("Type Fashion Store to confirm").fill("Fashion Store");
    await go.click();
    await expect(page).toHaveURL(/\/app\/clients/);
    await expect(page.getByText("Fashion Store was deleted")).toBeVisible();
    await expect(page.getByText("You're working in")).toContainText("Spice Route Restaurant");
  });
});

test.describe("billing", () => {
  test("change plan, cancel and keep; no video credits (V1: plans have no video quota)", async ({ page }) => {
    await page.goto("/app/billing");
    // (B11a) the demo account has client workspaces, so it is billed as Agency
    await expect(page.getByRole("region", { name: "Current plan" })).toContainText("Agency");
    await expect(page.getByText(/video credits/i)).toHaveCount(0);
    await page.getByRole("button", { name: "Change plan" }).click();
    const d = page.getByRole("dialog");
    await d.getByRole("radio", { name: /Yearly/ }).click();
    await d.getByRole("radio", { name: /^Agency/ }).click();
    await expect(d.getByRole("status")).toContainText("Agency, paid yearly");
    await d.getByRole("button", { name: "Confirm change" }).click();
    await expect(page.getByText("You're on Agency")).toBeVisible();
    await expect(page.getByRole("region", { name: "Current plan" })).toContainText("/ year");

    await page.getByRole("button", { name: "Cancel plan" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Cancel plan" }).click();
    await expect(page.getByRole("region", { name: "Current plan" })).toContainText("Ends");
    await page.getByRole("button", { name: "Keep Agency" }).click();
    await expect(page.getByText("Your plan stays active")).toBeVisible();

    const dl = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download all" }).click();
    expect((await dl).suggestedFilename()).toBe("contentbee-invoices.csv");
  });

  test("(B11a) sign-up → plan page → test checkout → trial → Billing shows days left; cancel the trial", async ({ page }) => {
    await page.goto("/signup");
    // the test checkout is its own page load: keep the demo's changes across loads
    await (await panel(page)).getByRole("switch", { name: "Keep changes after reload" }).click();
    await page.keyboard.press("Escape");
    await page.getByLabel("Your name").fill("Trial Owner");
    await page.getByLabel("Email").fill("trial@newshop.example");
    await page.getByLabel("Password", { exact: true }).fill("a-long-demo-passphrase");
    await page.getByRole("checkbox", { name: /I agree to the Terms/ }).check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL(/\/start/);
    await expect(page.getByRole("heading", { level: 1, name: "Start your 14-day free trial" })).toBeVisible();
    await page.getByRole("button", { name: "Start 14-day free trial on Growth" }).click();
    await expect(page).toHaveURL(/\/checkout\/fake\?session=/);
    await page.getByLabel("Card number").fill("4000 0000 0000 0002");
    await page.getByRole("button", { name: /Start free trial/ }).click();
    await expect(page.getByRole("alert").filter({ hasText: "declined" })).toBeVisible();
    await page.getByLabel("Card number").fill("4242 4242 4242 4242");
    await page.getByRole("button", { name: /Start free trial/ }).click();
    await expect(page).toHaveURL(/\/onboarding/);
    await page.goto("/app/billing");
    await expect(page.getByText("14 days left", { exact: true })).toBeVisible();
    await expect(page.getByText(/^Free trial: 14 days left\./)).toBeVisible();
    await page.getByRole("button", { name: "Cancel trial" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Cancel trial" }).click();
    await expect(page.getByRole("region", { name: "Current plan" })).toContainText("Ends");
    await expect(page.getByRole("button", { name: "Keep Growth" })).toBeVisible();
  });

  test("(B11a fix round 1) a paid plan shows its next charge; ?upgrade=1 opens Change plan", async ({ page }) => {
    await page.goto("/app/billing?upgrade=1");
    await expect(page.getByRole("dialog", { name: "Change plan" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/app\/billing$/);
    const renews = await page.locator("dt", { hasText: "Renews on" }).locator("xpath=following-sibling::dd").innerText();
    await expect(page.locator("dt", { hasText: "Next charge" }).locator("xpath=following-sibling::dd")).toHaveText(new RegExp(`^\\$[\\d.,]+ on ${renews}$`));
  });

  test("empty and error states for billing, clients and settings", async ({ page }) => {
    await page.goto("/app/billing");
    await expect(page.getByRole("region", { name: "Current plan" })).toBeVisible();
    await force(page, "Empty");
    await expect(page.getByText("9 days left")).toBeVisible();
    await force(page, "Error");
    await expect(page.getByText("We couldn't load billing")).toBeVisible();

    await page.goto("/app/clients");
    await expect(page.getByText("You're working in")).toBeVisible();
    await force(page, "Empty");
    await expect(page.getByRole("heading", { name: "Add your first client" })).toBeVisible();

    await page.goto("/app/settings?tab=team");
    await expect(page.getByRole("combobox", { name: "Role for Ryan Adams" })).toBeVisible();
    await force(page, "Error");
    await expect(page.getByText("We couldn't load your settings")).toBeVisible();
  });
});

test("settings, billing and clients have no serious accessibility problems", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [url, ready] of [["/app/settings?tab=team", "Role for Ryan Adams"], ["/app/settings?tab=notifications", "A post failed: Email"], ["/app/settings?tab=region", "Country"], ["/app/billing", "Change billing email"], ["/app/clients", "Open Glow Salon"]] as const) {
    await page.goto(url);
    await expect(page.getByLabel(ready).first()).toBeVisible();
    expect(await seriousAxe(page), url).toEqual([]);
  }
});
