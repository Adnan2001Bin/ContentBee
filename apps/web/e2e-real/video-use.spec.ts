import { expect, test } from "@playwright/test";
import { OWNER, apiCall, logIn, reelInReview } from "./helpers";

/* A8 re-test 2 on the real API: a reel's video stays on the post after an unused "New video". In Approvals, "Keep the
   current one" is a server action (after a reload the post, the approvals preview and the editor still play the same
   file, and no "New video ready" is offered); "Use the new video" swaps it. The post is removed at the end. */

test("(A8 re-test 2) Approvals: New video → Keep the current one keeps the reel after a reload; Use the new video swaps it", async ({ page }) => {
  test.setTimeout(180_000);
  await logIn(page, OWNER);
  const { id, mediaId } = await reelInReview(page, "Reel keep check");
  try {
    await page.goto("/app/approvals");
    await page.getByRole("list", { name: "Posts" }).getByRole("button", { name: /Reel keep check/ }).click();
    const detail = page.getByRole("region", { name: "Post details" });
    const reel = detail.locator('video[aria-label$=" reel"]').first();
    await expect(reel).toHaveAttribute("src", new RegExp(mediaId));
    await detail.getByRole("button", { name: "New video" }).click();
    const ready = detail.getByTestId("new-video-ready");
    await expect(ready).toBeVisible({ timeout: 60_000 });
    await expect(ready.getByText("New video ready: use it?")).toBeVisible();
    // the post keeps its video while the new one waits
    await expect(reel).toHaveAttribute("src", new RegExp(mediaId));
    await ready.getByRole("button", { name: "Keep the current one" }).click();
    await expect(page.getByText("Kept the current video")).toBeVisible();
    await expect(ready).toHaveCount(0);

    await page.reload();
    await page.getByRole("list", { name: "Posts" }).getByRole("button", { name: /Reel keep check/ }).click();
    await expect(detail.locator('video[aria-label$=" reel"]').first()).toHaveAttribute("src", new RegExp(mediaId));
    await expect(detail.getByTestId("new-video-ready")).toHaveCount(0);
    expect((await apiCall(page, "GET", `/v1/posts/${id}`)).body).toMatchObject({ video: { mediaId } });
    await page.goto(`/app/studio/${id}`);
    await expect(page.getByTestId("post-video").first()).toHaveAttribute("src", new RegExp(mediaId));
    await expect(page.getByTestId("new-video-ready")).toHaveCount(0);

    // another new video, used this time: the post plays the new file
    await page.goto("/app/approvals");
    await page.getByRole("list", { name: "Posts" }).getByRole("button", { name: /Reel keep check/ }).click();
    await detail.getByRole("button", { name: "New video" }).click();
    await expect(detail.getByTestId("new-video-ready")).toBeVisible({ timeout: 60_000 });
    await detail.getByTestId("new-video-ready").getByRole("button", { name: "Use the new video" }).click();
    await expect(page.getByText("The new video is on the post")).toBeVisible();
    const now = (await apiCall(page, "GET", `/v1/posts/${id}`)).body as { video: { mediaId: string } };
    expect(now.video.mediaId).not.toBe(mediaId);
    await page.reload();
    await page.getByRole("list", { name: "Posts" }).getByRole("button", { name: /Reel keep check/ }).click();
    await expect(detail.locator('video[aria-label$=" reel"]').first()).toHaveAttribute("src", new RegExp(now.video.mediaId));
  } finally {
    await apiCall(page, "DELETE", `/v1/posts/${id}`);
  }
});
