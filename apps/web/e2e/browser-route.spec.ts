import { expect, test } from "@playwright/test";

/* (X1) The browser route on the Accounts page with the demo's fake extension: the risk notice (the checkbox gates it),
   the install guide, a pairing code, the browser that pairs, the Pages it found, "Post here", pause and disconnect. */
test("browser route: notice → guide → code → paired → link a Page → pause → disconnect", async ({ page }) => {
  await page.goto("/app/accounts");
  const route = page.getByRole("region", { name: "How ContentBee posts" });
  await expect(route).toBeVisible();
  await route.getByRole("radio", { name: "Your browser (ContentBee extension)" }).click();

  const notice = page.getByRole("dialog", { name: "Before you post from your browser" });
  await expect(notice).toBeVisible();
  const go = notice.getByRole("button", { name: "Post from my browser" });
  await expect(go).toBeDisabled();
  await notice.getByLabel("I understand the risks and want ContentBee to post from my browser.").check();
  await go.click();
  await expect(notice).toBeHidden();
  await expect(route.getByText("No browser is connected yet.")).toBeVisible();

  await route.getByRole("button", { name: "Connect your browser" }).click();
  const guide = page.getByRole("dialog", { name: "Connect your browser" });
  await expect(guide.getByText("Turn on Developer mode")).toBeVisible();
  await expect(guide.getByText(/brave:\/\/extensions/)).toBeVisible();
  await expect(guide.getByRole("img")).toHaveCount(7);
  // (R0) keep posting with the window closed, start with the computer (the browsers' own setting names)
  const keep = guide.getByTestId("keep-running");
  await expect(keep.getByRole("heading", { name: "Keep posting with the window closed" })).toBeVisible();
  await expect(keep).toContainText("Continue running background apps when Google Chrome is closed");
  await expect(keep).toContainText("Continue running background apps when Brave is closed");
  await expect(keep).toContainText("shell:startup");
  await guide.getByRole("button", { name: "Show a pairing code" }).click();
  await expect(guide).toBeHidden();

  await expect(route.getByTestId("pair-code")).toHaveText(/^CB-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  // the demo's fake extension pairs a moment later
  await expect(route.getByRole("list", { name: "Connected browsers" }).getByText("Chrome on this computer")).toBeVisible({ timeout: 15_000 });
  await expect(route.getByTestId("pair-code")).toBeHidden();

  const fb = route.getByRole("group", { name: "Facebook" });
  await fb.getByRole("button", { name: "Post here" }).click();
  await expect(fb.getByText("Posting here")).toBeVisible();
  await expect(page.getByRole("region", { name: "Facebook" }).getByText("Linked through your browser")).toBeVisible();

  await route.getByRole("button", { name: "Pause browser posting" }).click();
  await expect(route.getByText(/Browser posting is paused\. Due posts wait/)).toBeVisible();
  await route.getByRole("button", { name: "Resume browser posting" }).click();
  await expect(route.getByText(/Browser posting is paused\. Due posts wait/)).toBeHidden();

  await route.getByRole("button", { name: "Disconnect this browser: Chrome on this computer" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Disconnect this browser" }).click();
  await expect(route.getByText("No browser is connected yet.")).toBeVisible();
});

test("the extension's privacy page is public", async ({ page }) => {
  await page.goto("/privacy/extension");
  await expect(page.getByRole("heading", { name: "ContentBee browser extension: privacy" })).toBeVisible();
  await expect(page.getByText(/never sends: your passwords, cookies/)).toBeVisible();
});
