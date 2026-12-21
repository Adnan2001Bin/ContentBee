import { expect, test, type Page } from "@playwright/test";
import { OWNER, firstImageSettled, logIn, postIds, resetTestKnobs } from "./helpers";

test.afterEach(async ({ request }) => resetTestKnobs(request));

/* A2 on the real API with the e2e server's FakeLlm (never a paid model): "Write with AI" writes an idea post for
   every platform in two caption languages (one in a non-Latin script), with options to swap and prices only from the
   product; when the model refuses, the simple version is written and the editor says why. */

const call = (page: Page, method: string, path: string, body?: unknown) =>
  page.evaluate(
    async ({ method, path, body }) => {
      const s = await (await fetch("/v1/session", { headers: { "x-cb-csrf": "1" } })).json();
      const r = await fetch(path, { method, headers: { "x-cb-csrf": "1", "x-workspace": s.workspace.id, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      return r.status;
    },
    { method, path, body },
  );

test("Write with AI: an idea post gets captions in English and Bangla, options to swap, a refusal falls back", async ({ page }) => {
  test.setTimeout(120_000);
  await logIn(page, OWNER);
  expect(await call(page, "PATCH", "/v1/workspace", { languages: { captions: ["en", "bn"], default: "en" }, what: "the caption languages" })).toBe(200);
  try {
    const ids = await postIds(page);
    await page.goto(`/app/studio/${ids["Office-to-evening top"]}`);
    await expect(page.getByRole("textbox", { name: "Post name" })).toHaveValue("Office-to-evening top");
    await page.getByRole("button", { name: "Write with AI" }).click();
    await expect(page.getByText("The AI wrote the captions")).toBeVisible({ timeout: 30_000 });
    // the post's first image renders in the background after the captions; it re-runs the gate when saved, so the
    // edits below wait for it (it takes longer under load since A7.5's designer)
    await firstImageSettled(page, ids["Office-to-evening top"]);
    const caption = page.getByRole("textbox", { name: "Caption" });
    await expect(caption).toHaveValue(/Georgette Party Top/);
    // prices only from the product ($72), never the fake's invented discount
    await expect(caption).not.toHaveValue(/%/);
    const options = page.getByRole("group", { name: "Caption options from the AI" });
    await expect(options.getByTestId("caption-option")).toHaveCount(3);
    await expect(options.getByText("In use")).toBeVisible();
    await expect(options.getByText("Best")).toBeVisible();

    // Bangla: a non-Latin caption, written from the same facts
    await page.getByRole("tablist", { name: "Caption language" }).getByRole("tab", { name: /বাংলা/ }).click();
    await expect(caption).toHaveValue(/\p{Script=Bengali}/u);
    const before = await caption.inputValue();
    await options.getByRole("button", { name: /^Use option/ }).first().click();
    await expect(caption).not.toHaveValue(before);
    await expect(caption).toHaveValue(/\p{Script=Bengali}/u);
    await page.getByRole("button", { name: "Save" }).first().click();
    await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
    await page.reload();
    await page.getByRole("tablist", { name: "Caption language" }).getByRole("tab", { name: /বাংলা/ }).click();
    await expect(page.getByRole("group", { name: "Caption options from the AI" }).getByText("In use")).toBeVisible();

    // The model refuses: the simple version from the product facts, and the editor says why.
    const fail = await page.request.post("/v1/test/ai/fail-next", { data: { failures: ["refused", "refused"] }, headers: { "x-cb-csrf": "1", origin: new URL(page.url()).origin } });
    expect(fail.ok()).toBe(true);
    await page.getByRole("button", { name: "Write again" }).click();
    await expect(page.getByText(/simple version/).first()).toBeVisible({ timeout: 30_000 });
    await page.getByRole("tablist", { name: "Caption language" }).getByRole("tab", { name: /English/ }).click();
    await expect(page.getByRole("textbox", { name: "Caption" })).toHaveValue(/Georgette Party Top/);
  } finally {
    await call(page, "PATCH", "/v1/workspace", { languages: { captions: ["en", "es"], default: "en" }, what: "the caption languages" });
  }
});

const testPost = (page: Page, path: string, data: unknown) => page.request.post(path, { data, headers: { "x-cb-csrf": "1", origin: new URL(page.url()).origin } });

test("while the AI writes: the button shows its progress, the caption and Save are locked, nothing double-submits", async ({ page }) => {
  test.setTimeout(120_000);
  await logIn(page, OWNER);
  const ids = await postIds(page);
  await page.goto(`/app/studio/${ids["Thank-you post"]}`);
  await expect(page.getByRole("textbox", { name: "Post name" })).toHaveValue("Thank-you post");
  expect((await testPost(page, "/v1/test/ai/delay", { ms: 3_000 })).ok()).toBe(true);
  try {
    await page.getByRole("button", { name: "Write with AI" }).click();
    const busy = page.getByRole("button", { name: /^Writing… \d+%$/ });
    await expect(busy).toBeVisible();
    await expect(busy).toBeDisabled();
    await expect(page.getByRole("textbox", { name: "Caption" })).toHaveAttribute("readonly", "");
    await expect(page.getByText("Locked while the AI writes")).toBeVisible();
    await expect(page.getByRole("button", { name: "Save" }).first()).toBeDisabled();
    await expect(page.getByRole("group", { name: "Rewrite with AI" }).getByRole("button").first()).toBeDisabled();
    // Done (written by the AI, or the simple version if an earlier test left a queued failure): unlocked again.
    await expect(page.getByRole("button", { name: "Write again" })).toBeEnabled({ timeout: 30_000 });
    await expect(page.getByRole("textbox", { name: "Caption" })).not.toHaveAttribute("readonly", "");
    await expect(page.getByText("Locked while the AI writes")).toHaveCount(0);
  } finally {
    await testPost(page, "/v1/test/ai/delay", { ms: 0 });
  }
});

test("calendar sheet: Write it shows its progress and turns off the other buttons until the editor opens", async ({ page }) => {
  test.setTimeout(120_000);
  await logIn(page, OWNER);
  // (AWP) a week is planned once: calendar.spec plans the week of 2026-05-04 and weekly-plan.spec ContentBee's 2026-05-11
  await page.goto("/app/calendar?date=2026-05-11");
  await page.getByRole("button", { name: "Generate next week" }).click();
  await expect(page.getByText(/The week is planned: \d+ post ideas/)).toBeVisible({ timeout: 10_000 });
  await page.getByRole("radio", { name: "List" }).click();
  expect((await testPost(page, "/v1/test/ai/delay", { ms: 3_000 })).ok()).toBe(true);
  try {
    await page.getByRole("main").getByRole("button").filter({ hasText: "Idea" }).first().click();
    const sheet = page.getByRole("dialog");
    await sheet.getByRole("button", { name: "Write it" }).click();
    await expect(sheet.getByRole("button", { name: /^Writing… \d+%$/ })).toBeDisabled();
    await expect(sheet.getByRole("button", { name: "Delete" })).toBeDisabled();
    await expect(sheet.getByRole("button", { name: "Edit in studio" })).toBeDisabled();
    await expect(page).toHaveURL(/\/app\/studio\//, { timeout: 30_000 });
  } finally {
    await testPost(page, "/v1/test/ai/delay", { ms: 0 });
  }
});

test("under the AI budget: a rewrite chip uses the simple version and says so, with the budget that ran out", async ({ page }) => {
  test.setTimeout(120_000);
  await logIn(page, OWNER);
  const ids = await postIds(page);
  await page.goto(`/app/studio/${ids["Last chance: summer prices"]}`);
  await expect(page.getByRole("textbox", { name: "Post name" })).toHaveValue("Last chance: summer prices");
  expect((await testPost(page, "/v1/test/ai/caps", { dailyUsd: 0.000001 })).ok()).toBe(true);
  try {
    await page.getByRole("group", { name: "Rewrite with AI" }).getByRole("button", { name: /Shorter/ }).click();
    await expect(page.getByText("Simple version (shorter): today's AI budget is used up (it resets tomorrow).")).toBeVisible({ timeout: 40_000 });
    await expect(page.getByText(/AI rewrote it/)).toHaveCount(0);
    // Write it under the day's cap (after saving the change): the editor names today's budget, not the month's.
    await page.getByRole("button", { name: "Save" }).first().click();
    await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
    await page.getByRole("button", { name: "Write with AI" }).click();
    // (CI e2e) a small runner is slower: the write and its first image share the API's process
    await expect(page.getByText(/^Today's AI budget is used up \(it resets tomorrow\), so this is a simple version/).first()).toBeVisible({ timeout: 60_000 });
    await firstImageSettled(page, ids["Last chance: summer prices"]);
    await expect(page.getByText(/This month's AI budget/)).toHaveCount(0);
    // A3 fix: the simple version fills every caption language (not only the default one), with hashtags.
    await page.getByRole("tablist", { name: "Caption language" }).getByRole("tab", { name: /Español/ }).click();
    await expect(page.getByRole("textbox", { name: "Caption" })).not.toHaveValue("");
    await expect(page.getByRole("button", { name: /^Remove #/ }).first()).toBeVisible();
  } finally {
    await testPost(page, "/v1/test/ai/caps", {});
  }
});

test("A3: the AI review shows after writing; Check with AI flags a claim the business info doesn't back; a rewrite locks the caption", async ({ page }) => {
  test.setTimeout(120_000);
  await logIn(page, OWNER);
  const ids = await postIds(page);
  await page.goto(`/app/studio/${ids["Office-to-evening top"]}`);
  await expect(page.getByRole("textbox", { name: "Post name" })).toHaveValue("Office-to-evening top");
  await page.getByRole("button", { name: /Write (with AI|again)/ }).click();
  await expect(page.getByRole("button", { name: "Write again" })).toBeEnabled({ timeout: 30_000 });
  await firstImageSettled(page, ids["Office-to-evening top"]);
  const review = page.getByRole("region", { name: "Quality check" });
  await expect(review.getByRole("heading", { name: "AI review" })).toBeVisible();

  // A person writes a claim the brain doesn't back: it never blocks, but the reviewer asks a person to look.
  const caption = page.getByRole("textbox", { name: "Caption" });
  await caption.fill("Georgette Party Top for evenings out. We can't wait to start seeing your photos wearing it! Shop now.");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Check with AI" }).click();
  await expect(review.getByText("Needs a person", { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(review.getByRole("list", { name: "AI review checks" })).toContainText("Only claims your business info backs");

  // A rewrite chip: the caption and Save wait for the answer (typed text is never overwritten).
  expect((await testPost(page, "/v1/test/ai/delay", { ms: 2_000 })).ok()).toBe(true);
  try {
    await page.getByRole("group", { name: "Rewrite with AI" }).getByRole("button", { name: /Shorter/ }).click();
    await expect(page.getByText("Locked while the AI rewrites")).toBeVisible();
    await expect(caption).toHaveAttribute("readonly", "");
    await expect(page.getByRole("button", { name: "Save" }).first()).toBeDisabled();
    await expect(page.getByText(/AI rewrote it \(shorter\)/)).toBeVisible({ timeout: 20_000 });
    await expect(caption).not.toHaveAttribute("readonly", "");
  } finally {
    await testPost(page, "/v1/test/ai/delay", { ms: 0 });
  }
});

test("A3 fix: a giveaway post asks for its details; saved on the server, its words then pass the offer rule", async ({ page }) => {
  await logIn(page, OWNER);
  const ids = await postIds(page);
  await page.goto(`/app/studio/${ids["Tie-dye scarf giveaway"]}`);
  const band = page.getByText("This is a giveaway post. Add the prize, how to enter and the last day below");
  await expect(band).toBeVisible();
  const gate = page.getByRole("region", { name: "Quality check" });
  await expect(gate.getByRole("listitem").filter({ hasText: "Only offers you set" })).toContainText("no giveaway set");
  const panel = page.getByRole("region", { name: "Giveaway details" });
  await panel.getByLabel("Prize").fill("one Tie-dye Scarf");
  await panel.getByLabel("How to enter").fill("tag a friend in the comments");
  await panel.getByLabel("Last day to enter").fill("2026-04-20");
  await page.getByRole("button", { name: "Save", exact: true }).first().click();
  await expect(band).toBeHidden();
  await page.reload();
  await expect(page.getByRole("region", { name: "Giveaway details" }).getByLabel("Prize")).toHaveValue("one Tie-dye Scarf");
  await expect(gate.getByRole("listitem").filter({ hasText: "Only offers you set" })).not.toContainText("no giveaway set");
});
