import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { EDITOR, OWNER, logIn } from "./helpers";

/* B10 on the real API: the analytics page reads the rollups built from the seeded metrics (account days + post
   metrics), the period switch asks the server, Export and the weekly report are made by the server, and an insight's
   Undo is saved (and brought back). */

const kpi = (page: Page, name: string) => page.getByRole("list", { name: "Key numbers" }).getByRole("listitem").filter({ hasText: name });

test.describe("analytics (real API)", () => {
  test("seeded metrics show as KPIs and charts; the period changes them", async ({ page }) => {
    await logIn(page, OWNER);
    await page.goto("/app/analytics");
    await expect(kpi(page, "Reach")).toContainText(/\d+(\.\d)?K/);
    await expect(page.getByRole("img", { name: /Reach per week, last 30 days/ })).toBeVisible();
    await expect(page.getByRole("list", { name: "Legend" })).toContainText("Instagram");
    const month = await kpi(page, "Reach").innerText();
    await page.getByRole("radiogroup", { name: "Period" }).getByRole("radio", { name: "7 days" }).click();
    await expect(page.getByRole("img", { name: /Reach per day, last 7 days/ })).toBeVisible();
    await expect(kpi(page, "Reach")).not.toHaveText(month);
    await page.getByRole("radiogroup", { name: "Period" }).getByRole("radio", { name: "90 days" }).click();
    await expect(page.getByRole("img", { name: /Reach per week, last 90 days/ })).toBeVisible();
    // A platform filter asks the server for that platform's numbers, KPIs included.
    const both = await kpi(page, "Reach").innerText();
    await page.getByRole("button", { name: /Facebook/, pressed: false }).click();
    await expect(kpi(page, "Reach")).not.toHaveText(both);
    // The best-time grid and the insights come from the server too.
    await expect(page.getByRole("img", { name: /When Instagram followers are online/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Why\? / }).first()).toBeVisible();
  });

  test("Export and the weekly report are server-made files", async ({ page }) => {
    await logIn(page, OWNER);
    await page.goto("/app/analytics");
    await expect(kpi(page, "Reach")).toBeVisible();
    const dl = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export" }).click();
    const csv = await dl;
    expect(csv.suggestedFilename()).toMatch(/^trendberry-results-30-days-\d{4}-\d{2}-\d{2}\.csv$/);
    const text = await readFile((await csv.path())!, "utf8");
    expect(text).toContain('"Metric","Value","Change","Change unit"');
    expect(text).toContain('"Instagram reach"');
    const pdf = page.waitForEvent("download");
    await page.getByRole("button", { name: "Weekly report" }).click();
    const file = await pdf;
    expect(file.suggestedFilename()).toMatch(/^trendberry-weekly-report-\d{4}-\d{2}-\d{2}\.pdf$/);
    expect((await readFile((await file.path())!)).subarray(0, 5).toString()).toBe("%PDF-");
  });

  test("an editor undoes an insight's plan change and brings it back; it stays after a reload", async ({ page }) => {
    await logIn(page, EDITOR);
    await page.goto("/app/analytics");
    const why = page.getByRole("button", { name: /^Why\? / }).first();
    const title = ((await why.getAttribute("aria-label")) ?? (await why.innerText())).replace(/^Why\?\s*/, "");
    await why.click();
    const drawer = page.getByRole("dialog");
    await drawer.getByRole("button", { name: "Undo this change" }).click();
    await expect(page.getByText(/^Undone: /).first()).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: `Why? ${title}` }).click();
    await expect(page.getByRole("dialog").getByRole("button", { name: "Bring it back" })).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Bring it back" }).click();
    await expect(page.getByText(/^Back in the plan: /).first()).toBeVisible();
  });
});

test.describe("learning loop (A9, real API)", () => {
  test("Refresh runs the learning job: insights get explanations (the AI's, checked by code); the weekly report and lessons show", async ({ page }) => {
    await logIn(page, EDITOR);
    await page.goto("/app/analytics");
    await expect(page.getByRole("region", { name: "What TrendBerry learned from your team" })).toBeVisible();
    await expect(page.getByTestId("weekly-report")).toContainText("people reached");
    await page.getByRole("button", { name: "Refresh what the AI learned" }).click();
    await expect(page.getByText(/insights? explained|Up to date|Learned/).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("insight-explanation").first()).toBeVisible();
    await page.getByRole("button", { name: /^Why\? / }).first().click();
    await expect(page.getByRole("dialog")).toContainText("What this means");
    await expect(page.getByRole("dialog")).toContainText(/Written by (the AI, checked by code|code from your numbers)/);
  });
});
