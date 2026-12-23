import { expect, test, type Page } from "@playwright/test";
import { OWNER, apiCall, logIn } from "./helpers";

/* (I1, own images) On the real API with the image engine off (the e2e server's default, like production): the
   workspace says so, the engine's routes answer 404, a post without its photo says what it needs and can be approved
   as a text post only where a platform takes one (Facebook here; Instagram skipped with a note), and a photo in the
   wrong shape gets a plain warning (never changed). */

/** A new post waiting for approval on Facebook + Instagram, with the given photos (none: it needs one). */
async function photoPostInReview(page: Page, title: string, media: string[]): Promise<string> {
  const made = (await apiCall(page, "POST", "/v1/posts", { start: "blank" })).body as { id: string; scheduledAt: unknown };
  const ws = (await apiCall(page, "GET", "/v1/workspace")).body as { languages: { default: string } };
  const v = { captions: { [ws.languages.default]: "Our linen dress is back. See it in the photo and message us to order." }, hashtags: [], ratio: "4:5" };
  const draft = { title, platforms: ["facebook", "instagram"], versions: { facebook: v, instagram: v }, scheduledAt: made.scheduledAt, media };
  const saved = await apiCall(page, "PUT", `/v1/posts/${made.id}`, draft);
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  const sub = await apiCall(page, "POST", `/v1/posts/${made.id}/submit`, draft);
  expect(sub.status, JSON.stringify(sub.body)).toBe(200);
  return made.id;
}

/** A small JPEG of the given size, uploaded the way the browser does (start, PUT, complete). */
async function uploadJpeg(page: Page, width: number, height: number): Promise<string> {
  return page.evaluate(async ([width, height]) => {
    const c = document.createElement("canvas");
    c.width = width;
    c.height = height;
    const g = c.getContext("2d")!;
    g.fillStyle = "#6E8FB5";
    g.fillRect(0, 0, width, height);
    const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), "image/jpeg", 0.8));
    const s = await (await fetch("/v1/session", { headers: { "x-cb-csrf": "1" } })).json();
    const h = { "x-cb-csrf": "1", "x-workspace": s.workspace.id, "content-type": "application/json" };
    const started = await (await fetch("/v1/media/uploads", { method: "POST", headers: h, body: JSON.stringify({ name: "tall.jpg", mime: "image/jpeg", bytes: blob.size, kind: "image" }) })).json();
    await fetch(started.upload.url, { method: "PUT", headers: { ...started.upload.headers, "content-type": "image/jpeg" }, body: blob });
    const done = await (await fetch(`/v1/media/${started.media.id}/complete`, { method: "POST", headers: h, body: "{}" })).json();
    return done.id as string;
  }, [width, height] as const);
}

test("the image engine is off: the workspace says so and the engine's routes answer 404", async ({ page }) => {
  await logIn(page, OWNER);
  expect((await apiCall(page, "GET", "/v1/workspace")).body.imageEngine).toBe(false);
  const ids = (await apiCall(page, "GET", "/v1/posts")).body as { id: string }[];
  expect((await apiCall(page, "POST", `/v1/posts/${ids[0].id}/new-image`, {})).status).toBe(404);
});

test("a post without its photo: Approvals says what it needs; “Approve as text post” sends it to Facebook only", async ({ page }) => {
  await logIn(page, OWNER);
  const title = `Linen dress back ${Date.now().toString(36)}`;
  const id = await photoPostInReview(page, title, []);
  expect((await apiCall(page, "GET", `/v1/posts/${id}`)).body.mediaNeed).toEqual({ kind: "photo", count: 1, have: 0 });
  // plain Approve is refused with the reason
  const refused = await apiCall(page, "POST", `/v1/posts/${id}/approve`, { via: "web" });
  expect(refused.status).toBe(422);
  expect(JSON.stringify(refused.body)).toContain("This post needs a photo.");

  await page.goto(`/app/approvals?post=${id}`);
  await page.getByRole("list", { name: "Posts" }).getByRole("button", { name: new RegExp(title) }).click();
  const detail = page.getByRole("region", { name: "Post details" });
  await expect(detail.getByTestId("needs-photo")).toContainText("Instagram needs a photo or video, so this post goes to Facebook only, as a text post.");
  await expect(detail.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  await detail.getByRole("button", { name: "Approve as text post" }).click();
  await expect(page.getByText("Approved as a text post · Facebook")).toBeVisible({ timeout: 20_000 });
  const after = (await apiCall(page, "GET", `/v1/posts/${id}`)).body;
  expect(after).toMatchObject({ status: "scheduled", format: "text", platforms: ["facebook"] });
  expect(after.media ?? []).toEqual([]);
  const audit = (await apiCall(page, "GET", "/v1/audit")).body as { items?: { what: string }[] } | { what: string }[];
  const rows = Array.isArray(audit) ? audit : audit.items ?? [];
  expect(rows.some((r) => r.what.startsWith(`Approved “${title}” without a photo: Instagram needs a photo or video`))).toBe(true);
  // leave the demo's queue as it was (the other specs read its first upcoming day)
  expect((await apiCall(page, "DELETE", `/v1/posts/${id}`)).status).toBe(200);
});

test("a photo in the wrong shape: a plain warning in the editor naming the platform and what it needs", async ({ page }) => {
  await logIn(page, OWNER);
  const tall = await uploadJpeg(page, 540, 960);
  const id = await photoPostInReview(page, `Tall photo ${Date.now().toString(36)}`, [tall]);
  await page.goto(`/app/studio/${id}`);
  const media = page.getByRole("region", { name: /Media$/ });
  await expect(media.getByTestId("photo-warnings")).toContainText("Instagram feed photos must be between 4:5 and 1.91:1; this one is 9:16.");
  await expect(media.getByRole("button", { name: "New image" })).toHaveCount(0);
  expect((await apiCall(page, "DELETE", `/v1/posts/${id}`)).status).toBe(200);
});
