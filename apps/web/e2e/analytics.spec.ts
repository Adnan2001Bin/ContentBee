import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/* F11 (testing.md): charts render from fixtures; date range filter. */

async function force(page: Page, state: "Empty" | "Error") {
  await page.getByRole("button", { name: "Open the scenario panel" }).click();
  await page.getByRole("radio", { name: state }).click();
  await page.keyboard.press("Escape");
}
const kpi = (page: Page, name: string) => page.getByRole("list", { name: "Key numbers" }).getByRole("listitem").filter({ hasText: name });

test.describe("analytics", () => {
  test("charts render from the fixtures and the period changes the numbers", async ({ page }) => {
    await page.goto("/app/analytics");
    await expect(kpi(page, "Reach")).toContainText("48.2K");
    await expect(kpi(page, "Posts published")).toContainText("22");
    const chart = page.getByRole("img", { name: /Reach per week, last 30 days/ });
    await expect(chart).toBeVisible();
    await expect(page.getByRole("list", { name: "Legend" })).toContainText("Instagram");
    await expect(page.getByRole("list", { name: "Legend" })).toContainText("Spring Clearance");

    await page.getByRole("radiogroup", { name: "Period" }).getByRole("radio", { name: "7 days" }).click();
    await expect(page.getByRole("img", { name: /Reach per day, last 7 days/ })).toBeVisible();
    await expect(kpi(page, "Posts published")).toContainText("6");
    await page.getByRole("radiogroup", { name: "Period" }).getByRole("radio", { name: "90 days" }).click();
    await expect(page.getByRole("img", { name: /Reach per week, last 90 days/ })).toBeVisible();
    await expect(kpi(page, "Posts published")).toContainText("64");
  });

  test("engagement switch, platform filter, tooltip and table", async ({ page }) => {
    await page.goto("/app/analytics");
    await page.getByRole("radiogroup", { name: "Chart metric" }).getByRole("radio", { name: "Engagement" }).click();
    await expect(page.getByRole("heading", { name: "Engagement rate over time" })).toBeVisible();
    const chart = page.getByRole("img", { name: /Engagement rate per week/ });
    await chart.focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("status").filter({ hasText: "Facebook" })).toContainText("%");

    await page.getByRole("group", { name: "Platforms" }).getByRole("button", { name: "Instagram" }).click();
    await expect(page.getByRole("list", { name: "Legend" })).toHaveCount(0);
    await page.getByText("Show as table").first().click();
    await expect(page.getByRole("table").first()).toContainText("5.3%");
    await expect(page.getByRole("table").first()).not.toContainText("Facebook");
  });

  test("why? drawer explains an insight and can undo its plan change", async ({ page }) => {
    await page.goto("/app/analytics");
    await page.getByRole("button", { name: "Why? Styling reels get 2.1× your average reach" }).click();
    const drawer = page.getByRole("dialog");
    await expect(drawer).toContainText("6 styling reels in 8 weeks");
    await drawer.getByRole("button", { name: "Undo this change" }).click();
    await expect(page.getByText("Undone: Added 2 styling reels to next week").first()).toBeVisible();
    await expect(drawer.getByRole("button", { name: "Bring it back" })).toBeVisible();
  });

  test("(A9) insight explanations, lessons with evidence and Undo, the weekly report in the app", async ({ page }) => {
    await page.goto("/app/analytics");
    await expect(page.getByTestId("insight-explanation").first()).toContainText("twice as many people");
    await page.getByRole("button", { name: "Why? Styling reels get 2.1× your average reach" }).click();
    await expect(page.getByRole("dialog")).toContainText("What this means");
    await expect(page.getByRole("dialog")).toContainText("Written by the AI, checked by code");
    await page.keyboard.press("Escape");

    const lessons = page.getByRole("list", { name: "Lessons" });
    await expect(lessons).toContainText("Write shorter captions");
    await page.getByRole("button", { name: /^Evidence: Write shorter captions/ }).click();
    const drawer = page.getByRole("dialog");
    await expect(drawer).toContainText("The AI wrote");
    await expect(drawer).toContainText("Your team changed it to");
    await drawer.getByRole("button", { name: "Undo this lesson" }).click();
    await expect(page.getByText(/^Undone: Write shorter captions/).first()).toBeVisible();
    await expect(drawer.getByRole("button", { name: "Bring it back" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(lessons.getByTestId("lesson").first()).toContainText("Undone");

    const report = page.getByTestId("weekly-report");
    await expect(report).toContainText("🔎 Why:");
    await expect(report).toContainText("🧪 This week's experiment");
    await page.getByRole("button", { name: "Refresh what the AI learned" }).click();
    await expect(page.getByText(/Up to date|Learned/).first()).toBeVisible();
  });

  test("best time follows the platform and the region's week", async ({ page }) => {
    await page.goto("/app/analytics");
    await expect(page.getByRole("img", { name: /When Instagram followers are online/ })).toBeVisible();
    await page.getByRole("radiogroup", { name: "Best time platform" }).getByRole("radio", { name: /Facebook/ }).click();
    await expect(page.getByRole("img", { name: /When Facebook followers are online/ })).toBeVisible();
    await expect(page.getByText("The calendar uses these times.")).toBeVisible();
  });

  test("export and the weekly report download files; empty and error states", async ({ page }) => {
    await page.goto("/app/analytics");
    await expect(kpi(page, "Reach")).toBeVisible();
    const dl = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export" }).click();
    expect((await dl).suggestedFilename()).toBe("contentbee-results-30-days-2026-04-06.csv");
    const pdf = page.waitForEvent("download");
    await page.getByRole("button", { name: "Weekly report" }).click();
    expect((await pdf).suggestedFilename()).toBe("contentbee-weekly-report-2026-04-06.pdf");
    // the "downloaded" toast sits over the scenario button on phones: wait for it to go
    await expect(page.locator("[data-sonner-toast]")).toHaveCount(0, { timeout: 10_000 });

    await force(page, "Empty");
    await expect(page.getByRole("heading", { name: "Results appear after your first week" })).toBeVisible();
    await expect(page.getByRole("progressbar", { name: "First week" })).toBeVisible();
    await force(page, "Error");
    await expect(page.getByText("We couldn't load your results")).toBeVisible();
  });

  test("analytics has no serious accessibility problems", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/app/analytics");
    await expect(kpi(page, "Reach")).toBeVisible();
    await page.waitForTimeout(500);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  });
});
