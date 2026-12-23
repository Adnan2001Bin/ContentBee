import { expect, test, type Page } from "@playwright/test";
import { EDITOR, OWNER, lastEmail, logIn, uniqueEmail } from "./helpers";

/* B3 on the real API: settings and the team (owner), the editor's limits, switching workspaces. */

const section = (page: Page, name: string) => page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name });

test("owner: change a role with undo, invite a teammate who joins from the link", async ({ page, browser }) => {
  await logIn(page, OWNER);
  await page.goto("/app/settings");
  await section(page, "Team & roles").click();
  await page.getByRole("combobox", { name: `Role for ${EDITOR.name}` }).selectOption("viewer");
  await expect(page.getByText(`${EDITOR.name} is now Viewer`)).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText(`${EDITOR.name} is Editor again`)).toBeVisible();
  await page.reload();
  await expect(page.getByRole("combobox", { name: `Role for ${EDITOR.name}` })).toHaveValue("editor");

  const email = uniqueEmail("teammate");
  await page.getByRole("button", { name: "Invite" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Email").fill(email);
  await d.getByRole("radio", { name: /Viewer/ }).click();
  await d.getByRole("button", { name: "Send invite" }).click();
  await expect(page.getByText(`Invite sent to ${email}`)).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(email) })).toContainText("Invited");

  // The invited person opens the link in their own browser and signs up: they land in this workspace.
  const mail = await lastEmail(page, email, "invite");
  const other = await browser.newContext();
  const p2 = await other.newPage();
  await p2.goto(mail.link);
  await expect(p2.getByLabel("Email")).toHaveValue(email);
  await p2.getByLabel("Your name").fill("Tea Mate");
  await p2.getByLabel("Password", { exact: true }).fill("a long enough passphrase");
  await p2.getByRole("checkbox", { name: /I agree to the Terms/ }).check();
  await p2.getByRole("button", { name: "Create account" }).click();
  await expect(p2).toHaveURL(/\/app$/, { timeout: 30_000 });
  const s = await (await p2.request.get("/v1/session")).json();
  expect(s.member.role).toBe("viewer");
  expect(s.workspace.id).toBe((await (await page.request.get("/v1/session")).json()).workspace.id);
  await other.close();

  await page.reload();
  await expect(page.getByRole("row", { name: /Tea Mate/ })).not.toContainText("Invited");

});

test("editor: can't approve, and settings are read-only", async ({ page }) => {
  await logIn(page, EDITOR);
  await page.goto("/app/approvals");
  await expect(page.getByRole("list", { name: "Posts" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "You're signed in as Editor." })).toBeVisible();
  await page.getByRole("checkbox", { name: "Select all" }).check();
  await page.getByRole("button", { name: "Approve selected" }).click();
  await expect(page.getByText("As an Editor you can't approve or reject posts. Ask the owner.")).toBeVisible();

  await page.goto("/app/settings");
  await expect(page.getByText("Only the owner can change settings. You can look around.")).toBeVisible();
  await expect(page.getByLabel("Workspace name")).toBeDisabled();
  // And the server says the same if the page is bypassed.
  const res = await page.request.patch("/v1/workspace", { headers: { origin: new URL(page.url()).origin, "x-cb-csrf": "1" }, data: { city: "Nowhere" } });
  expect(res.status()).toBe(403);
});

test("switching to a client workspace and back", async ({ page }) => {
  await logIn(page, OWNER);
  const switcher = page.getByRole("button", { name: /^Workspace: / });
  const home = (await switcher.getAttribute("aria-label"))!.replace(/^Workspace: (.*)\. Switch workspace$/, "$1");
  await switcher.click();
  const list = page.getByRole("dialog").or(page.locator("[data-slot=popover-content]"));
  const client = list.getByRole("listitem").getByRole("button").filter({ hasNotText: home }).first();
  const clientName = (await client.locator("span.truncate").innerText()).trim();
  await client.click();
  await expect(page.getByText(`Now working in ${clientName}`)).toBeVisible();
  await expect(page.getByRole("button", { name: `Workspace: ${clientName}. Switch workspace` })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: `Workspace: ${clientName}. Switch workspace` })).toBeVisible();

  await page.getByRole("button", { name: /^Workspace: / }).click();
  await list.getByRole("listitem").getByRole("button").filter({ hasText: home }).click();
  await expect(page.getByRole("button", { name: `Workspace: ${home}. Switch workspace` })).toBeVisible();
});

test("owner: region follows the country, alerts and the audit log (B4)", async ({ page }) => {
  await logIn(page, OWNER);
  await page.goto("/app/settings?tab=region");
  const country = page.getByLabel("Country");
  const before = await country.inputValue();
  await country.selectOption("Germany");
  await expect(page.getByText("Region set to Germany · EUR")).toBeVisible();
  await expect(page.getByRole("group", { name: "Preview" })).toContainText("€");
  await page.reload();
  await expect(page.getByLabel("Country")).toHaveValue("Germany");

  await section(page, "Notifications").click();
  const sw = page.getByRole("switch", { name: "A post failed: Email" });
  await expect(sw).toBeChecked();
  await sw.click();
  await expect(sw).not.toBeChecked();
  await page.reload();
  await expect(page.getByRole("switch", { name: "A post failed: Email" })).not.toBeChecked();
  await page.getByRole("switch", { name: "A post failed: Email" }).click();
  await expect(page.getByRole("switch", { name: "A post failed: Email" })).toBeChecked();

  await section(page, "Audit log").click();
  await expect(page.getByRole("table", { name: "Audit log" })).toContainText("Set the region to Germany · EUR");

  // put the region back
  await section(page, "Region & languages").click();
  await page.getByLabel("Country").selectOption(before);
  await expect(page.getByText(`Region set to ${before}`)).toBeVisible();
});

/* (R2) Settings → Trend reading → "Your page's insights" on the real API: its own switch (no picks needed), saved and
   still on after a reload; the demo workspace's own accounts are listed, not read yet (no browser in this test). */
test("owner: insights reading has its own switch and lists the own accounts", async ({ page }) => {
  await logIn(page, OWNER);
  await page.goto("/app/settings?tab=trends");
  const card = page.getByRole("region", { name: "Your page's insights" });
  await expect(card).toBeVisible();
  const on = card.getByRole("switch", { name: "Read my insights in my browser" });
  await expect(on).not.toBeChecked();
  try {
    await on.click();
    await expect(on).toBeChecked();
    await page.reload();
    await expect(page.getByRole("region", { name: "Your page's insights" }).getByRole("switch", { name: "Read my insights in my browser" })).toBeChecked();
    await expect(card.getByRole("status")).toBeVisible();
  } finally {
    // leave the shared demo workspace as it was
    const sw = page.getByRole("region", { name: "Your page's insights" }).getByRole("switch", { name: "Read my insights in my browser" });
    if (await sw.isChecked()) {
      await sw.click();
      await expect(sw).not.toBeChecked();
    }
  }
});
