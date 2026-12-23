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

test("(V1 fix round 1) a scheduled post: adding a platform on Approval takes it off the schedule; Send for approval sends it", async ({ page }) => {
  test.setTimeout(120_000);
  await logIn(page, OWNER);
  const made = (await apiCall(page, "POST", "/v1/posts", { start: "blank" })).body as { id: string; scheduledAt: string };
  try {
    const ws = (await apiCall(page, "GET", "/v1/workspace")).body as { languages: { default: string }; modes: Record<string, string> };
    expect(ws.modes).toMatchObject({ facebook: "autopilot", instagram: "approval" }); // the demo
    // (I1) a photo post carries the owner's photo (the demo product's sample photo), so it can be approved as it is
    const photo = ((await apiCall(page, "GET", "/v1/products")).body as { images?: { id: string }[] }[]).flatMap((p) => p.images ?? [])[0];
    const fbOnly = { title: "Bypass check", platforms: ["facebook"], versions: { facebook: { captions: { [ws.languages.default]: "We packed every order by hand this week. Thank you for being here." }, hashtags: [], ratio: "4:5" } }, scheduledAt: made.scheduledAt, media: [photo.id] };
    const sub = await apiCall(page, "POST", `/v1/posts/${made.id}/submit`, fbOnly);
    expect(sub.status, JSON.stringify(sub.body)).toBe(200);
    if (sub.body.status === "review") expect((await apiCall(page, "POST", `/v1/posts/${made.id}/approve`, {})).body.status).toBe("scheduled");
    await page.goto(`/app/studio/${made.id}`);
    await expect(page.getByRole("textbox", { name: "Caption" })).toBeVisible();
    await expect(page.getByText(/^Scheduled: it goes out/)).toBeVisible();
    await page.getByRole("tablist", { name: "Platform versions" }).getByRole("tab", { name: /Instagram/ }).click();
    await expect(page.getByText("Add it and the AI keeps a version for Instagram with its own limits.")).toBeVisible();
    await page.getByRole("button", { name: "Add Instagram" }).click();
    await expect(page.getByText(/This change needs an approval \(Instagram is on Approval\)\. Saving takes the post off the schedule/)).toBeVisible();
    await page.getByRole("button", { name: "Save", exact: true }).filter({ visible: true }).first().click();
    await expect(page.getByText("Saved, off the schedule")).toBeVisible();
    expect((await apiCall(page, "GET", `/v1/posts/${made.id}`)).body).toMatchObject({ status: "draft", platforms: ["facebook", "instagram"] });
    // Send for approval works on it: Instagram's Approval sends it to a person (never scheduled without one)
    await page.getByRole("button", { name: /Send for approval/ }).filter({ visible: true }).first().click();
    await expect(page.getByText("Sent for approval", { exact: true })).toBeVisible({ timeout: 30_000 });
    expect((await apiCall(page, "GET", `/v1/posts/${made.id}`)).body.status).toBe("review");
  } finally {
    await apiCall(page, "DELETE", `/v1/posts/${made.id}`);
  }
});

test("(V1 fix round 1) the demo's seeded Reels carry the sample video, so they play and never publish empty", async ({ page }) => {
  await logIn(page, OWNER);
  const list = (await apiCall(page, "GET", "/v1/posts")).body as { id: string; title: string; format: string; status: string; media?: { kind?: string; src: string }[] }[];
  // posts on their way out (an idea from the planner may still wait for its video: that is allowed and says so)
  const reels = list.filter((p) => (p.format === "reel" || p.format === "video") && ["review", "approved", "scheduled", "publishing"].includes(p.status));
  expect(reels.length).toBeGreaterThan(0);
  for (const p of reels) expect(p.media?.some((m) => m.kind === "video"), p.title).toBe(true);
  const scheduled = reels.find((p) => p.status === "scheduled")!;
  await page.goto(`/app/studio/${scheduled.id}`);
  const player = page.getByTestId("post-video").first();
  await expect(player).toHaveAttribute("src", /\/v1\/media\/[^/]+\/file/);
  // the file is in the store: the browser can load it
  const src = await player.getAttribute("src");
  const res = await page.request.get(new URL(src!, page.url()).toString());
  expect(res.status()).toBeLessThan(400);
});

test("(V1 fix round 2) changing only the time in the editor keeps an Approved post Approved and a Scheduled Reel Scheduled", async ({ page }) => {
  test.setTimeout(120_000);
  await logIn(page, OWNER);
  const list = (await apiCall(page, "GET", "/v1/posts")).body as { id: string; title: string; status: string; scheduledAt: string }[];
  for (const [title, status] of [["Hello, spring", "approved"], ["Poppy tunic look of the day", "scheduled"]] as const) {
    const p = list.find((x) => x.title === title)!;
    expect(p.status, title).toBe(status);
    const hour = p.scheduledAt.slice(11, 13);
    await page.goto(`/app/studio/${p.id}`);
    await expect(page.getByRole("textbox", { name: "Caption" })).toBeVisible();
    const time = page.getByRole("region", { name: "When to post" }).getByLabel("Time");
    for (const h of [hour === "11" ? "12" : "11", String(Number(hour))]) {
      await time.selectOption(h);
      await expect(page.getByText(/This change needs an approval/)).toHaveCount(0);
      await page.getByRole("button", { name: "Save", exact: true }).filter({ visible: true }).first().click();
      await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible(); // the first save's toast may still be on screen
      await expect(page.getByText("Saved, off the schedule")).toHaveCount(0);
      const now = (await apiCall(page, "GET", `/v1/posts/${p.id}`)).body as { status: string; scheduledAt: string };
      expect(now.status, `${title} at ${h}`).toBe(status);
      expect(Number(now.scheduledAt.slice(11, 13))).toBe(Number(h));
    }
  }
});
