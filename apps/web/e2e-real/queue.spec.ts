import { expect, test, type Page } from "@playwright/test";
import { OWNER, logIn, resetTestKnobs } from "./helpers";

test.afterEach(async ({ request }) => resetTestKnobs(request));

/* B7 on the real API: the worker publishes through the mock platform plug-in and the queue page follows it live (event
   stream + refresh while publishing). Publish now; a failure → Retry → fails again → Retry → live (I1: no smaller copy); a post on
   hold → reconnect on the accounts page → back on schedule. The e2e API runs the worker in its own process with short
   retry waits (apps/api/src/testing/e2e-server.ts). */

/** Makes the mock platform's next publish on a platform fail (a route only the e2e API has). */
async function failNext(page: Page, platform: string, errorClass = "permanent") {
  const res = await page.request.post("/v1/test/platform/fail-next", { data: { platform, class: errorClass }, headers: { "x-cb-csrf": "1", origin: new URL(page.url()).origin } });
  expect(res.ok()).toBe(true);
}

test.describe.configure({ mode: "serial" });

test("publish now: the worker runs the steps and the post goes live", async ({ page }) => {
  await logIn(page, OWNER);
  await page.goto("/app/queue");
  const first = page.getByRole("tabpanel").getByRole("listitem").filter({ has: page.getByRole("button", { name: /Publish now/ }) }).first();
  const title = (await first.locator(".truncate.font-semibold").first().textContent())!;
  await first.getByRole("button", { name: /Publish now/ }).click();
  await expect(page.getByRole("tab", { name: /Publishing/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText(`“${title}” is live on`)).toBeVisible({ timeout: 30_000 });
  await page.getByRole("tab", { name: /Published/ }).click();
  await expect(page.getByRole("tabpanel").getByText(title).first()).toBeVisible();
  await expect(page.getByRole("tabpanel").getByRole("link", { name: /View on/ }).first()).toBeVisible();
  // it stays published after a reload (the server's record, not the page's)
  await page.reload();
  await page.getByRole("tab", { name: /Published/ }).click();
  await expect(page.getByRole("tabpanel").getByText(title).first()).toBeVisible();
});

test("a failed publish: retry fails again, then a retry goes live", async ({ page }) => {
  await logIn(page, OWNER);
  await page.goto("/app/queue?tab=failed");
  const card = page.getByRole("article", { name: "Weekend sale reminder" });
  await expect(card.getByRole("list", { name: "Attempts" })).toContainText("Attempt 3");

  await failNext(page, "instagram");
  await card.getByRole("button", { name: "Retry now" }).click();
  await expect(page.getByText(/^It failed again/)).toBeVisible({ timeout: 30_000 });
  await expect(card.getByRole("list", { name: "Attempts" })).toContainText("Attempt 4");

  // (I1) the owner's photo goes as uploaded: no "Smaller image" copy; Retry sends it again
  await expect(card.getByRole("button", { name: "Smaller image" })).toHaveCount(0);
  await card.getByRole("button", { name: "Retry now" }).click();
  await expect(page.getByText(/“Weekend sale reminder” is live on/)).toBeVisible({ timeout: 30_000 });
  await expect(card).toHaveCount(0);
  await page.getByRole("tab", { name: /Published/ }).click();
  await expect(page.getByRole("tabpanel").getByText("Weekend sale reminder")).toBeVisible();
});

test("a post on hold goes back on schedule after reconnecting", async ({ page }) => {
  await logIn(page, OWNER);
  await page.goto("/app/queue?tab=failed");
  const held = page.getByRole("article").filter({ has: page.getByText("Not tried yet") }).first();
  await expect(held).toBeVisible();
  const title = (await held.getAttribute("aria-label"))!;
  await held.getByRole("link", { name: /Reconnect Instagram/ }).click();
  await expect(page).toHaveURL(/\/app\/accounts/);

  const ig = page.getByRole("region", { name: "Instagram" });
  await ig.getByRole("button", { name: "Reconnect" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("button", { name: "Allow" }).click();
  await dlg.getByRole("button", { name: "Connect this one" }).click();
  await expect(dlg.getByText(/back on schedule/)).toBeVisible();
  await dlg.getByRole("button", { name: "Done" }).click();
  await expect(ig.getByText("Connected", { exact: true })).toBeVisible();

  await page.goto("/app/queue?tab=failed");
  await expect(page.getByRole("article", { name: title })).toHaveCount(0);
  await page.goto("/app/queue?tab=upcoming");
  await expect(page.getByRole("tabpanel").getByText(title)).toBeVisible();
});

test("accounts: refusing access connects nothing; disconnect and connect again", async ({ page }) => {
  await logIn(page, OWNER);
  await page.goto("/app/accounts");
  const fb = page.getByRole("region", { name: "Facebook" });
  await expect(fb.getByText("Connected", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Connect account" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /^Facebook/ }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: "Allow" })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog").getByText("Nothing was connected")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).first().click();

  await fb.getByRole("button", { name: "Disconnect Facebook" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Disconnect" }).click();
  await expect(fb.getByText("Not connected")).toBeVisible();
  await page.reload();
  await expect(fb.getByText("Not connected")).toBeVisible();

  await fb.getByRole("button", { name: "Connect" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("button", { name: "Allow" }).click();
  await dlg.getByRole("button", { name: "Connect this one" }).click();
  await expect(dlg.getByText(/is connected$/)).toBeVisible();
  await dlg.getByRole("button", { name: "Done" }).click();
  await page.reload();
  await expect(fb.getByText("Connected", { exact: true })).toBeVisible();
  await expect(fb.getByText("60 of 60 days left")).toBeVisible();
});
