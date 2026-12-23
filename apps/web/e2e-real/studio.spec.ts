import { expect, test } from "@playwright/test";
import { EDITOR, OWNER, logIn, postIds, productPng } from "./helpers";

/* B6 on the real API: the server's quality gate refuses a failing post, the fixes are saved and it is sent (the
   refused draft is kept, so sending again is not a conflict). (V1) The video studio is off: see video-use.spec.ts. */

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

test("(I1) the image engine is off: the post shows the owner's own photo, no New image or Re-render; a save is not a conflict", async ({ page }) => {
  await logIn(page, OWNER);
  const ids = await postIds(page);
  await page.goto(`/app/studio/${ids["Behind the scenes: packing orders"]}`);
  await expect(page.getByRole("textbox", { name: "Post name" })).toHaveValue("Behind the scenes: packing orders");
  const media = page.getByRole("region", { name: /Media$/ });
  // the demo seed's sample photo, served as stored (the owner's file, exactly as uploaded)
  const img = media.getByRole("img", { name: /\.jpg$/ });
  await expect(img).toHaveAttribute("src", /\/v1\/media\/[^/]+\/file/);
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth), { timeout: 15_000 }).toBeGreaterThan(300);
  await expect(media.getByRole("button", { name: "New image" })).toHaveCount(0);
  await expect(media.getByRole("button", { name: "Re-render" })).toHaveCount(0);
  await page.getByRole("textbox", { name: "Caption" }).fill("Packing orders this morning.");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await expect(page.getByText(/Someone else changed this post/)).toHaveCount(0);
});

test("(I1) a product photo is kept as uploaded: no cut-out check while the image engine is off", async ({ page }) => {
  test.setTimeout(120_000);
  await logIn(page, EDITOR);
  await page.goto("/app/brand?tab=products");
  await page.getByRole("list", { name: "Products" }).getByRole("button", { name: "Edit Breezy Cotton Tunic" }).click();
  const sheet = page.getByRole("dialog");
  await sheet.locator('input[aria-label="Product photo files"]').setInputFiles({ name: "tunic.png", mimeType: "image/png", buffer: productPng() });
  await expect(sheet.getByRole("group", { name: "Photos" }).getByRole("button", { name: /^Remove photo/ })).toHaveCount(2, { timeout: 20_000 });
  await expect(sheet.getByTestId("cutout-check")).toHaveCount(0);
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();

  // leave the demo product as it was (the sample photo first, the new one removed)
  await page.getByRole("list", { name: "Products" }).getByRole("button", { name: "Edit Breezy Cotton Tunic" }).click();
  await page.getByRole("dialog").getByRole("group", { name: "Photos" }).getByRole("button", { name: /^Remove photo/ }).last().click();
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
});

// (V1, owner decision 2026-12-20) the video studio is switched off (VIDEO_MAKER_ENABLED): video-use.spec.ts checks
// that its page and API answer 404 and that the owner's own video is uploaded and posted instead.
