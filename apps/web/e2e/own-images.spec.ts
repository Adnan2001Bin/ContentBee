import { expect, test, type Page } from "@playwright/test";

/* (I1, own images) The demo runs with the image engine off, like production: posts use the owner's own photos,
   exactly as uploaded. A post without its photo asks for it (the bell, Telegram) and can be approved as a text post
   where a platform takes one; a photo in the wrong shape gets a plain warning (never changed). */

async function panel(page: Page, run: (p: Page) => Promise<void>) {
  await page.getByRole("button", { name: "Open the scenario panel" }).click();
  await run(page);
  await page.keyboard.press("Escape");
}

test.describe("own images", () => {
  test("a post needs a photo: the bell asks; Approvals offers “Add a photo” and “Approve as text post” (Facebook only)", async ({ page }) => {
    await page.goto("/app/approvals");
    await expect(page.getByRole("heading", { name: "Approvals" })).toBeVisible();
    await panel(page, (p) => p.getByRole("button", { name: "A post needs a photo" }).click());
    const asked = page.getByText(/^ContentBee asked for a photo for “(.+)”\.$/);
    await expect(asked).toBeVisible();
    const title = (await asked.textContent())!.match(/“(.+)”/)![1];

    // the bell
    await page.getByRole("button", { name: /Notifications/ }).click();
    await expect(page.getByRole("dialog").getByText(`“${title}” needs a photo before it can go out`).first()).toBeVisible();
    await page.keyboard.press("Escape");

    // Approvals: the post says what it needs and what a text post means, before any tap
    await page.getByRole("list", { name: "Posts" }).getByRole("button", { name: new RegExp(title) }).click();
    const detail = page.getByRole("region", { name: "Post details" });
    await expect(detail.getByTestId("needs-photo")).toContainText("This post needs a photo.");
    await expect(detail.getByTestId("needs-photo")).toContainText("Instagram needs a photo or video, so this post goes to Facebook only, as a text post.");
    await expect(detail.getByRole("link", { name: "Add a photo" })).toHaveAttribute("href", /\/app\/studio\//);
    await expect(detail.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
    await expect(detail.getByRole("button", { name: "Another image" })).toHaveCount(0);
    // (I1 fix round 1) no image-engine rows in the quality check (a template card, an image ratio)
    await expect(detail.getByText(/Image ratio fits|No product photo used|template card/)).toHaveCount(0);
    await detail.getByRole("button", { name: "Approve as text post" }).click();
    await expect(page.getByText("Approved as a text post · Facebook")).toBeVisible();
    await page.getByRole("radio", { name: "Approved" }).click();
    await page.getByRole("list", { name: "Posts" }).getByRole("button", { name: new RegExp(title) }).click();
    await expect(page.getByRole("region", { name: "Post details" }).getByRole("figure", { name: "Instagram preview" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Post details" }).getByRole("figure", { name: "Facebook preview" })).toBeVisible();
  });

  test("the editor: no photo yet asks for one; picking the owner's photo clears it", async ({ page }) => {
    await page.goto("/app/approvals");
    await panel(page, (p) => p.getByRole("button", { name: "A post needs a photo" }).click());
    const asked = page.getByText(/^ContentBee asked for a photo for “(.+)”\.$/);
    await expect(asked).toBeVisible();
    const title = (await asked.textContent())!.match(/“(.+)”/)![1];
    await page.getByRole("list", { name: "Posts" }).getByRole("button", { name: new RegExp(title) }).click();
    await page.getByRole("region", { name: "Post details" }).getByRole("link", { name: "Add a photo" }).click();
    await expect(page).toHaveURL(/\/app\/studio\//);
    const media = page.getByRole("region", { name: /Media$/ });
    await expect(media.getByTestId("needs-photo")).toHaveText("This post needs a photo.");
    await expect(media.getByTestId("no-photo")).toBeVisible();
    await expect(media.getByRole("button", { name: "New image" })).toHaveCount(0);
    await media.getByRole("button", { name: "Library" }).click();
    const lib = page.getByRole("dialog");
    await lib.getByRole("radio").first().click();
    await lib.getByRole("button", { name: /Use/ }).click();
    await expect(media.getByTestId("needs-photo")).toHaveCount(0);
    await expect(media.getByText("Your photo", { exact: true })).toBeVisible();
  });

  test("a photo in the wrong shape: a plain warning naming the platform and what it needs", async ({ page }) => {
    await page.goto("/app/calendar?date=2026-04-06");
    await panel(page, (p) => p.getByRole("button", { name: "A photo in the wrong shape" }).click());
    const warning = "Instagram feed photos must be between 4:5 and 1.91:1; this one is 9:16.";
    await expect(page.getByText(warning).first()).toBeVisible();
    // the demo's first upcoming photo post (fixture order): the calendar sheet and the editor warn too
    await page.getByRole("radio", { name: "List" }).click();
    await page.getByRole("button", { name: /^Customer favourite: Floral Maxi/ }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByTestId("photo-warnings")).toContainText(warning);
    await sheet.getByRole("link", { name: "Edit in studio" }).click();
    const media = page.getByRole("region", { name: /Media$/ });
    await expect(media.getByTestId("photo-warnings")).toContainText(warning);
    await expect(media.getByRole("img", { name: "tall.jpg" })).toBeVisible();
  });
});
