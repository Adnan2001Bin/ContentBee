import { expect, test } from "@playwright/test";
import { OWNER, logIn, postIds } from "./helpers";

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
  await expect(page.getByText("New background made")).toBeVisible();
  await page.getByRole("textbox", { name: "Caption" }).fill("Packing orders this morning.");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await expect(page.getByText(/Someone else changed this post/)).toHaveCount(0);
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
  await page.getByRole("button", { name: /Re-render|Render/ }).first().click();
  await expect(page.getByText("Render finished")).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: "Use video" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/studio/${id}$`));
  await expect(page.getByText("This post uses a video from the video studio.")).toBeVisible();
});
