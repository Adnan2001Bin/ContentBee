import { expect, test } from "@playwright/test";
import { EDITOR, OWNER, logIn, postIds, productPng } from "./helpers";

/* B6 on the real API: the server's quality gate refuses a failing post, the fixes are saved and it is sent (the
   refused draft is kept, so sending again is not a conflict); the video studio saves edits and puts the video on the post. */

test("quality gate on send: refused, fixed, sent and saved", async ({ page }) => {
  await logIn(page, OWNER);
  const ids = await postIds(page);
  await page.goto(`/app/studio/${ids["Linen dress, three colours"]}`);
  await expect(page.getByRole("textbox", { name: "Post name" })).toHaveValue("Linen dress, three colours");
  const gate = page.getByRole("region", { name: "Quality check" });
  await page.getByRole("button", { name: "Send for approval" }).first().click();
  await expect(page.getByText(/^Fix \d problems first/)).toBeVisible();
  await gate.getByRole("button", { name: "Use $98" }).click();
  await gate.getByRole("button", { name: "Remove it" }).click();
  await expect(gate.getByText("Ready to send")).toBeVisible();
  // each platform version has its own caption and checks
  await gate.getByRole("radio", { name: /Instagram/ }).click();
  await gate.getByRole("button", { name: "Use $98" }).click();
  await gate.getByRole("button", { name: "Remove it" }).click();
  await expect(gate.getByText(/to fix before it can be sent/)).toHaveCount(0);
  await page.getByRole("button", { name: "Send for approval" }).first().click();
  await expect(page.getByText("Sent for approval")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Caption" })).toHaveValue(/\$98\. The!$/);
  await expect(page.getByText("In review").first()).toBeVisible();
});

test("a new image and then a save is not a conflict", async ({ page }) => {
  await logIn(page, OWNER);
  const ids = await postIds(page);
  await page.goto(`/app/studio/${ids["Behind the scenes: packing orders"]}`);
  await expect(page.getByRole("textbox", { name: "Post name" })).toHaveValue("Behind the scenes: packing orders");
  await page.getByRole("button", { name: "New image" }).click();
  // (A7) a post without a product gets a template card from the image engine
  await expect(page.getByText(/New (background|card) made/)).toBeVisible({ timeout: 20_000 });
  await page.getByRole("textbox", { name: "Caption" }).fill("Packing orders this morning.");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await expect(page.getByText(/Someone else changed this post/)).toHaveCount(0);
});

test("(A7) New image: the product photo cut out and placed on a scene, its label and check, then the product left as it was", async ({ page }) => {
  test.setTimeout(120_000);
  await logIn(page, EDITOR);
  await page.goto("/app/brand?tab=products");
  await page.getByRole("list", { name: "Products" }).getByRole("button", { name: "Edit Breezy Cotton Tunic" }).click();
  const sheet = page.getByRole("dialog");
  await sheet.locator('input[aria-label="Product photo files"]').setInputFiles({ name: "tunic.png", mimeType: "image/png", buffer: productPng() });
  await expect(sheet.getByRole("group", { name: "Photos" }).getByRole("button", { name: /^Main photo/ })).toBeVisible({ timeout: 20_000 });
  // (A7 browser test) "Is this only your product?": the cut-out is made on request and shown on a checkerboard
  const check = sheet.getByTestId("cutout-check");
  await check.getByRole("button", { name: "See the cut-out" }).click();
  await expect(check.getByText("Is this only your product?")).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => check.getByRole("img", { name: "The cut-out of your main photo" }).evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth), { timeout: 15_000 }).toBeGreaterThan(100);
  // (A8: A7 follow-up) plain yes/no answers under the shown cut-out
  await expect(check.getByRole("radio", { name: "Yes, only my product" })).toBeChecked();
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();

  const ids = await postIds(page);
  await page.goto(`/app/studio/${ids["New cotton tunic just landed"]}`);
  await expect(page.getByRole("textbox", { name: "Post name" })).toHaveValue("New cotton tunic just landed");
  await page.getByRole("button", { name: "New image" }).click();
  await expect(page.getByText("New background made")).toBeVisible({ timeout: 30_000 });
  const media = page.getByRole("region", { name: /Media$/ });
  // (A7.5 browser test) one truthful label per design kind: a cut-out on a set or a scene says so, and its badge agrees
  await expect(media.getByTestId("image-label")).toHaveText(/Your product photo, cut out and (placed on|placed in|laid flat on) /);
  // the badge sits under the image, not over the render's logo and headline
  await expect(media.getByTestId("image-badge")).toHaveText(/Same product/);
  // (A7.5 browser test) Re-render: the same design again with the product's current name and price, through the API
  await expect(page.getByText("Re-render uses your product's current name and price.")).toBeVisible();
  const before = await media.getByRole("img", { name: "Breezy Cotton Tunic photo" }).getAttribute("src");
  await page.getByRole("button", { name: "Re-render" }).click();
  await expect(page.getByText("Image re-rendered")).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => media.getByRole("img", { name: "Breezy Cotton Tunic photo" }).getAttribute("src"), { timeout: 15_000 }).not.toBe(before);
  await expect(media.getByTestId("image-label")).toHaveText(/Your product photo, cut out and (placed on|placed in|laid flat on) /);
  const img = media.getByRole("img", { name: "Breezy Cotton Tunic photo" });
  await expect(img).toHaveAttribute("src", /\/v1\/media\/[^/]+\/file/);
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth), { timeout: 15_000 }).toBeGreaterThan(500);
  // the image is kept after a reload
  await page.reload();
  await expect(page.getByRole("region", { name: /Media$/ }).getByTestId("image-label")).toBeVisible();

  // the owner chooses "framed" for this photo: the next image follows it and says so (not "New background")
  await page.goto("/app/brand?tab=products");
  await page.getByRole("list", { name: "Products" }).getByRole("button", { name: "Edit Breezy Cotton Tunic" }).click();
  await page.getByRole("dialog").getByTestId("cutout-check").getByRole("radio", { name: "No, show my whole photo" }).check();
  await expect(page.getByText("Images show this photo framed")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.goto(`/app/studio/${ids["New cotton tunic just landed"]}`);
  await page.getByRole("button", { name: "New image" }).click();
  await expect(page.getByText(/New image made: your (whole photo|photo, framed)/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("region", { name: /Media$/ }).getByTestId("image-label")).toHaveText(/You chose to show this photo (whole|framed)/);

  // leave the demo product as it was
  await page.goto("/app/brand?tab=products");
  await page.getByRole("list", { name: "Products" }).getByRole("button", { name: "Edit Breezy Cotton Tunic" }).click();
  await page.getByRole("dialog").getByRole("group", { name: "Photos" }).getByRole("button", { name: /^Remove photo/ }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("video studio: edits are saved, render, use the video", async ({ page }) => {
  await logIn(page, OWNER);
  const ids = await postIds(page);
  const id = ids["3 ways to style a cotton scarf"];
  await page.goto(`/app/studio/${id}/video`);
  await page.getByRole("textbox", { name: "Scene 2 text" }).fill("Office: one shoulder");
  await page.getByRole("textbox", { name: "Scene 2 text" }).press("Enter");
  await page.getByRole("combobox", { name: "Music" }).selectOption("Golden Hour");
  await expect(page.getByText("Saved · Re-render to apply")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Scene 2 text" })).toHaveValue("Office: one shoulder");
  await expect(page.getByRole("combobox", { name: "Music" })).toHaveValue("Golden Hour");
  // (A8) the render is a job on the worker (the fake renderer here): progress, then the real file in the player
  await page.getByRole("button", { name: /Re-render|Render/ }).first().click();
  await expect(page.getByText("Your video is ready")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("video-player")).toHaveAttribute("src", /\/v1\/media\/[^/]+\/file/);
  await expect(page.getByTestId("video-label")).toBeVisible();
  await page.getByRole("button", { name: "Use video" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/studio/${id}$`));
  await expect(page.getByText("This post uses a video from the video studio.")).toBeVisible();
});

test("(A8) Make video from a product post: the storyboard and render as one job, the video plays with its label and checks", async ({ page }) => {
  test.setTimeout(90_000);
  await logIn(page, EDITOR);
  const ids = await postIds(page);
  const id = ids["New cotton tunic just landed"];
  await page.goto(`/app/studio/${id}/video`);
  await expect(page.getByText("No video for this post yet")).toBeVisible();
  await page.getByRole("radio", { name: /Showcase/ }).click();
  await page.getByRole("button", { name: "Make my video" }).click();
  // the scenes come from the storyboard job, then the render
  await expect(page.getByRole("textbox", { name: "Scene 1 text" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("video-player")).toBeVisible({ timeout: 30_000 });
  const player = page.getByTestId("video-player");
  await expect(player).toHaveAttribute("src", /\/v1\/media\/[^/]+\/file\?w=/);
  await expect(player).toHaveAttribute("poster", /v=thumb/);
  await expect(page.getByTestId("video-label")).toContainText(/1080×1920|360×640/);
  const checks = page.getByRole("list", { name: "Video checks" });
  await expect(checks.getByText(/Fits Facebook|Fits Instagram/).first()).toBeVisible();
  // the file opens (the signed file route)
  const src = await player.getAttribute("src");
  expect((await page.request.get(src!, { maxRedirects: 0 })).status()).toBe(302);
  // kept after a reload
  await page.reload();
  await expect(page.getByTestId("video-player")).toBeVisible();
});
