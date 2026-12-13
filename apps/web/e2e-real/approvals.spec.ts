import { expect, test } from "@playwright/test";
import { OWNER, logIn } from "./helpers";

/* B6 on the real API: approve, undo and reject with a reason in the inbox; every change is read back after a reload. */

test("approve, undo, reject with a reason: all saved", async ({ page }) => {
  await logIn(page, OWNER);
  await page.goto("/app/approvals");
  await expect(page.getByText("2 posts are waiting.")).toBeVisible();
  const detail = page.getByRole("region", { name: "Post details" });
  await expect(detail.getByRole("heading", { name: "New cotton tunic just landed" })).toBeVisible();
  await detail.getByRole("button", { name: "Approve" }).first().click();
  await expect(page.getByText(/^Approved · publishes/)).toBeVisible();
  await expect(page.getByText("1 post is waiting.")).toBeVisible();

  await page.reload();
  await expect(page.getByText("1 post is waiting.")).toBeVisible();
  await page.getByRole("radio", { name: "Approved" }).click();
  await page.getByRole("list", { name: "Posts" }).getByRole("button", { name: /New cotton tunic/ }).click();
  await detail.getByRole("button", { name: "Undo approval" }).click();
  await expect(page.getByText("Moved back to review")).toBeVisible();
  await page.reload();
  await expect(page.getByText("2 posts are waiting.")).toBeVisible();

  await page.getByRole("list", { name: "Posts" }).getByRole("button", { name: /3 ways to style a cotton scarf/ }).click();
  await detail.getByRole("button", { name: "Reject" }).click();
  await detail.getByRole("button", { name: "Image", exact: true }).click();
  await detail.getByRole("button", { name: "Reject and send back" }).click();
  await expect(page.getByText("Sent back. The AI will make a new version.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("1 post is waiting.")).toBeVisible();
  await page.getByRole("radio", { name: /Changes/ }).click();
  await expect(page.getByRole("list", { name: "Posts" })).toContainText("3 ways to style a cotton scarf");
});

test("bulk approve", async ({ page }) => {
  await logIn(page, OWNER);
  await page.goto("/app/approvals");
  await expect(page.getByText("1 post is waiting.")).toBeVisible();
  await page.getByRole("checkbox", { name: "Select all" }).check();
  await page.getByRole("button", { name: "Approve selected" }).click();
  await expect(page.getByText("1 post approved")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Nothing is waiting.")).toBeVisible();

  // put one back in review for the specs that follow (an editor tries to approve it)
  await page.getByRole("radio", { name: "Approved" }).click();
  await page.getByRole("list", { name: "Posts" }).getByRole("button", { name: /New cotton tunic/ }).click();
  await page.getByRole("region", { name: "Post details" }).getByRole("button", { name: "Undo approval" }).click();
  await expect(page.getByText("1 post is waiting.")).toBeVisible();
});
