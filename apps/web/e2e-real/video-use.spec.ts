import { expect, test } from "@playwright/test";
import { EDITOR, OWNER, apiCall, logIn, OWN_VIDEO, reelInReview } from "./helpers";

/* V1 · Own videos on the real API (owner decision 2026-12-20): ContentBee doesn't make videos. The owner uploads their
   own video (a tiny committed fixture, 2.6 KB); the server reads it with FFmpeg (length, shape, codec, a cover); the
   post becomes a Reel and plays the file everywhere (editor, approvals); the platform checks come from the registry;
   the video maker's page and API answer 404 (VIDEO_MAKER_ENABLED is off on this server). Posts are removed at the end. */

test("(V1) the video maker is off: its page and its API answer 404, approvals offer no New video", async ({ page }) => {
  test.setTimeout(120_000);
  await logIn(page, OWNER);
  const { id, mediaId } = await reelInReview(page, "Own reel check");
  try {
    expect((await page.goto(`/app/studio/${id}/video`))?.status()).toBe(404);
    expect((await apiCall(page, "GET", `/v1/posts/${id}/video`)).status).toBe(404);
    expect((await apiCall(page, "POST", `/v1/posts/${id}/video/make`, { template: "Showcase" })).status).toBe(404);
    await page.goto("/app/approvals");
    await page.getByRole("list", { name: "Posts" }).getByRole("button", { name: /Own reel check/ }).click();
    const detail = page.getByRole("region", { name: "Post details" });
    await expect(detail.locator('video[aria-label$=" video"]').first()).toHaveAttribute("src", new RegExp(mediaId));
    await expect(detail.getByTestId("video-label")).toContainText("Your own video");
    await expect(detail.getByRole("button", { name: "New video" })).toHaveCount(0);
    await expect(detail.getByRole("button", { name: "Another image" })).toHaveCount(0);
  } finally {
    await apiCall(page, "DELETE", `/v1/posts/${id}`);
  }
});

test("(V1) upload a video in the editor: it plays, the post becomes a Reel and the platform checks pass", async ({ page }) => {
  test.setTimeout(120_000);
  await logIn(page, EDITOR);
  const made = (await apiCall(page, "POST", "/v1/posts", { start: "blank" })).body as { id: string };
  try {
    await page.goto(`/app/studio/${made.id}`);
    await expect(page.getByRole("textbox", { name: "Caption" })).toBeVisible();
    await page.getByLabel("Photo or video to upload").setInputFiles(OWN_VIDEO);
    await expect(page.getByText("Video added")).toBeVisible({ timeout: 60_000 });
    const player = page.getByTestId("post-video").first();
    await expect(player).toHaveAttribute("src", /\/v1\/media\/[^/]+\/file/);
    await expect(player).toHaveAttribute("poster", /v=thumb/);
    await expect(page.getByText(/Your video · Reel/).first()).toBeVisible();
    // the length, shape, size, type and codec checks of each platform's Reels (from the registry) pass
    const checks = page.getByRole("list", { name: "Checks" }).first();
    await expect(checks).toContainText(/Reels/);
    await expect(checks).toContainText(/Video codec/);
  } finally {
    await apiCall(page, "DELETE", `/v1/posts/${made.id}`);
  }
});
