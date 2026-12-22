import { expect, test } from "@playwright/test";
import { OWNER, apiCall, logIn } from "./helpers";

/* (R0) Offline safety on the real API: a browser post that missed its time (no browser online; the e2e API's test route
   marks it) offers Post now / Move to the next good time / Skip on the Queue's failed card and in the post sheet, and an
   Approval-mode idea written by ContentBee ahead of time arrives on the Approvals page as a finished post. */

async function newPost(page: import("@playwright/test").Page, title: string) {
  const made = await apiCall(page, "POST", "/v1/posts", { start: "blank" });
  expect([200, 201], JSON.stringify(made.body)).toContain(made.status);
  return { id: made.body.id as string, title };
}
const knob = (page: import("@playwright/test").Page, path: string, data: unknown) => page.request.post(path, { data, headers: { "x-cb-csrf": "1", origin: new URL(page.url()).origin } });

test("a missed browser post: the failed card offers the three choices; the next good time puts it back on the schedule", async ({ page }) => {
  await logIn(page, OWNER);
  const p = await newPost(page, `Missed while offline ${Date.now().toString(36)}`);
  expect((await knob(page, "/v1/test/browser/miss", { postId: p.id, title: p.title })).ok()).toBe(true);
  await page.goto("/app/queue?tab=failed");
  const card = page.getByRole("article", { name: p.title });
  const box = card.getByTestId("missed-choices");
  await expect(box).toContainText("No browser was online, so this post didn't go out.");
  await expect(card.getByRole("button", { name: "Retry now" })).toHaveCount(0);
  await box.getByRole("button", { name: "Move to the next good time" }).click();
  await expect(page.getByText(new RegExp(`^“${p.title}” moved to `))).toBeVisible({ timeout: 15_000 });
  await expect(card).toHaveCount(0);
  const after = await apiCall(page, "GET", `/v1/posts/${p.id}`);
  expect(after.body.status).toBe("scheduled");
  // the same choice again answers; another one is refused
  expect((await apiCall(page, "POST", `/v1/posts/${p.id}/missed`, { choice: "next_time" })).status).toBe(200);
  expect((await apiCall(page, "POST", `/v1/posts/${p.id}/missed`, { choice: "skip" })).status).toBe(409);
  await apiCall(page, "DELETE", `/v1/posts/${p.id}`);
});

test("a missed browser post: Skip from the post sheet keeps it as a draft", async ({ page }) => {
  await logIn(page, OWNER);
  const p = await newPost(page, `Skip me ${Date.now().toString(36)}`);
  expect((await knob(page, "/v1/test/browser/miss", { postId: p.id, title: p.title })).ok()).toBe(true);
  const post = (await apiCall(page, "GET", `/v1/posts/${p.id}`)).body as { scheduledAt: string };
  await page.goto(`/app/calendar?date=${post.scheduledAt.slice(0, 10)}`);
  await page.getByRole("radio", { name: "List" }).click();
  await page.getByRole("button", { name: new RegExp(`^${p.title}`) }).first().click();
  const sheet = page.getByRole("dialog");
  const box = sheet.getByTestId("missed-choices");
  await expect(box).toBeVisible({ timeout: 15_000 });
  await box.getByRole("button", { name: "Skip" }).click();
  await expect(page.getByText(`Skipped “${p.title}”. It's back in your drafts.`)).toBeVisible({ timeout: 15_000 });
  expect((await apiCall(page, "GET", `/v1/posts/${p.id}`)).body.status).toBe("draft");
  await apiCall(page, "DELETE", `/v1/posts/${p.id}`);
});

test("Approval mode: ContentBee writes the idea ahead of time and it waits on the Approvals page as a finished post", async ({ page }) => {
  await logIn(page, OWNER);
  const p = await newPost(page, `Written ahead ${Date.now().toString(36)}`);
  expect((await knob(page, "/v1/test/prewrite", { postId: p.id, title: p.title })).ok()).toBe(true);
  await expect.poll(async () => (await apiCall(page, "GET", `/v1/posts/${p.id}`)).body.status, { timeout: 30_000 }).toBe("review");
  const post = (await apiCall(page, "GET", `/v1/posts/${p.id}`)).body as { captions: Record<string, string> };
  expect(Object.values(post.captions).some((c) => c.trim().length > 0)).toBe(true);
  await page.goto(`/app/approvals?post=${p.id}`);
  await expect(page.getByText(p.title).first()).toBeVisible({ timeout: 15_000 });
  const audit = await apiCall(page, "GET", "/v1/audit");
  expect(JSON.stringify(audit.body)).toContain(`ContentBee wrote “${p.title}” ahead of time and sent it for approval`);
  await apiCall(page, "DELETE", `/v1/posts/${p.id}`);
});
