import { expect, test, type Page } from "@playwright/test";
import { OWNER, logIn, postIds } from "./helpers";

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
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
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
