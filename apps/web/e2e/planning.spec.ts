import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/* F7 (testing.md): labels render; drag to reschedule updates the slot; creating a campaign generates its slots. */

async function seriousAxe(page: Page) {
  await page.waitForTimeout(500); // let entry animations finish
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  return results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

async function force(page: Page, state: "Empty" | "Error") {
  await page.getByRole("button", { name: "Open the scenario panel" }).click();
  await page.getByRole("radio", { name: state }).click();
  await page.keyboard.press("Escape");
}

test.describe("research", () => {
  test("research labels render and findings go into the plan", async ({ page }) => {
    await page.goto("/app/research");
    await expect(page.getByRole("heading", { level: 1, name: "What's working for shops like yours this week" })).toBeVisible();
    const findings = page.getByRole("list", { name: "Findings" });
    await expect(findings.getByRole("listitem")).toHaveCount(8);
    for (const label of ["Verified", "Estimated", "AI suggestion"]) await expect(findings.getByText(label, { exact: true }).first()).toBeVisible();
    // the seasonal event and its campaign come from the holiday calendar + research
    await expect(page.getByRole("link", { name: /Open the Mother’s Day Gift Edit campaign/ })).toBeVisible();

    const use = page.getByRole("button", { name: "Use in plan: Linen and cotton are the fabrics people ask about" });
    await use.click();
    await expect(page.getByRole("button", { name: "In plan: Linen and cotton are the fabrics people ask about" })).toHaveAttribute("aria-pressed", "true");

    await page.getByRole("button", { name: "Why? Show the price in the first line" }).click();
    const why = page.getByRole("dialog");
    await expect(why.getByText("How sure are we?")).toBeVisible();
    await expect(why.getByText(/AI suggestion means this is an idea/)).toBeVisible();
    await why.getByRole("button", { name: "Close" }).first().click();

    await page.getByRole("button", { name: "Gift guide carousel" }).click();
    await expect(page.getByRole("button", { name: "Gift guide carousel" })).toHaveAttribute("aria-pressed", "true");
  });

  test("run again shows the AI working, then fresh results", async ({ page }) => {
    await page.goto("/app/research");
    await page.getByRole("button", { name: "Run again" }).click();
    await expect(page.getByRole("region", { name: "Running research" })).toBeVisible();
    await expect(page.getByText(/^Research updated · /)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/Updated just now/)).toBeVisible();
  });

  test("(A4) Why? lists the checked sources with a link, date, quote and what the label is based on", async ({ page }) => {
    await page.goto("/app/research");
    await page.getByRole("button", { name: /^Why\? Mother’s Day/ }).click();
    const sources = page.getByRole("list", { name: "Sources" });
    await expect(sources.getByRole("link", { name: "Mother’s Day searches" })).toHaveAttribute("href", "https://trends.example/mothers-day");
    await expect(sources.getByText(/trends\.example · /)).toBeVisible();
    await expect(sources.getByText(/rose 2\.6× in the last 7 days/)).toBeVisible();
    await expect(page.getByTestId("research-basis")).toHaveText("Quoted from trends.example: we opened the page and found these words, with the figure, on it.");
    // (A4 fix) What code saw on the live page, and "How sure" true to the source (no "we counted" for a web quote).
    await expect(sources.getByTestId("source-check")).toHaveText("We found these words on the page.");
    await expect(page.getByText(/opened the page ourselves and found these exact words/)).toBeVisible();
    await expect(page.getByText(/counted real numbers/)).toHaveCount(0);
  });

  test("forced error and empty states", async ({ page }) => {
    await page.goto("/app/research");
    await expect(page.getByRole("list", { name: "Findings" })).toBeVisible();
    await force(page, "Empty");
    await expect(page.getByText("Your first research runs tonight")).toBeVisible();
    // (A6 fix) No report yet: no week number and no "Updated" time.
    await expect(page.getByText(/^No report yet · runs every /)).toBeVisible();
    await expect(page.getByText(/Updated /)).toHaveCount(0);
    await expect(page.getByText(/· week \d/)).toHaveCount(0);
    await force(page, "Error");
    await expect(page.getByRole("alert").filter({ hasText: "This week's research couldn't load" })).toBeVisible();
  });
});

test.describe("calendar", () => {
  test("drag to reschedule updates the slot, with a best-time hint", async ({ page, isMobile }) => {
    test.skip(isMobile, "dragging is a desktop gesture; phones move posts from the post drawer");
    await page.goto("/app/calendar?date=2026-04-06");
    const card = page.getByRole("button", { name: /^Friday style tips/ });
    await expect(page.locator('[data-slot="2026-04-10T15"]').getByRole("button", { name: /^Friday style tips/ })).toBeVisible();
    await page.waitForTimeout(400); // the page fades in; drag once the cards stand still
    // native drag and drop in automation can miss a drop; retry the gesture until the card lands
    await expect(async () => {
      await card.dragTo(page.locator('[data-slot="2026-04-08T09"]'));
      await expect(page.locator('[data-slot="2026-04-08T09"]').getByRole("button", { name: /^Friday style tips/ })).toBeVisible({ timeout: 2500 });
    }).toPass({ timeout: 15_000 });
    await expect(page.locator('[data-slot="2026-04-10T15"]').getByRole("button", { name: /^Friday style tips/ })).toHaveCount(0);
    // 09:00 is a weak hour: the hint offers the best time that day
    const hint = page.getByRole("status").filter({ hasText: "less reach" });
    await expect(hint).toBeVisible();
    await hint.getByRole("button", { name: /^Move to/ }).click();
    await expect(page.locator('[data-slot^="2026-04-08T2"]').getByRole("button", { name: /^Friday style tips/ })).toBeVisible();
    await expect(page.locator('[data-slot="2026-04-08T09"]').getByRole("button", { name: /^Friday style tips/ })).toHaveCount(0);
  });

  test("open a post, move it with the keyboard form, filter and switch views", async ({ page, isMobile }) => {
    await page.goto("/app/calendar?date=2026-04-06");
    await page.getByRole("radio", { name: "List" }).click();
    await page.getByRole("button", { name: /^Friday style tips/ }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByRole("heading", { name: "Friday style tips" })).toBeVisible();
    await sheet.getByLabel("Day").fill("2026-04-09");
    await sheet.getByLabel("Time").selectOption("20");
    await sheet.getByRole("button", { name: "Move", exact: true }).click();
    await expect(page.locator("#day-2026-04-09").getByRole("button", { name: /^Friday style tips/ })).toBeVisible();

    // platform filter comes from the registry
    await page.getByRole("group", { name: "Platforms" }).getByRole("button", { name: "Facebook" }).click();
    await expect(page.getByRole("button", { name: /^Friday style tips/ })).toHaveCount(0);
    await page.getByRole("group", { name: "Platforms" }).getByRole("button", { name: "Facebook" }).click();

    await page.getByRole("radio", { name: "Month" }).click();
    await expect(page.getByRole("region", { name: /April 2026/ })).toBeVisible();
    if (!isMobile) await expect(page.getByText("Earth Day").first()).toBeVisible(); // holiday names fold away on phones
  });

  test("generate next week adds AI ideas", async ({ page }) => {
    await page.goto("/app/calendar?date=2026-04-06");
    await page.getByRole("button", { name: "Generate next week" }).click();
    await expect(page.getByRole("dialog").getByText("AI is planning")).toBeVisible();
    await expect(page.getByText(/The week is planned: \d+ post ideas/)).toBeVisible({ timeout: 10_000 });
  });

  test("forced error state", async ({ page }) => {
    await page.goto("/app/calendar");
    await expect(page.getByRole("heading", { level: 1, name: "Content calendar" })).toBeVisible();
    await force(page, "Error");
    await expect(page.getByRole("alert").filter({ hasText: "The calendar didn't load" })).toBeVisible();
  });
});

test.describe("campaigns", () => {
  test("creating a campaign generates its slots", async ({ page }) => {
    await page.goto("/app/campaigns");
    await expect(page.getByText(/Mother’s Day is in \d+ weeks/)).toBeVisible();
    await page.getByRole("button", { name: "New campaign" }).first().click();
    const d = page.getByRole("dialog");
    await d.getByRole("button", { name: "Continue" }).click();
    await expect(d.getByText("Give the campaign a name.")).toBeVisible();
    await d.getByRole("radio", { name: "New arrivals" }).click();
    await d.getByLabel("Name").fill("Linen week");
    await d.getByRole("button", { name: "Continue" }).click();
    await d.getByRole("button", { name: "Plan it with AI" }).click();
    await expect(d.getByRole("alert").filter({ hasText: "Pick at least one product." })).toBeVisible();
    await d.getByRole("list", { name: "Products" }).getByRole("button").first().click();
    await d.getByRole("list", { name: "Products" }).getByRole("button").nth(1).click();
    await d.getByRole("button", { name: "Plan it with AI" }).click();
    const plan = d.getByRole("list", { name: "Proposed posts" });
    await expect(plan).toBeVisible({ timeout: 10_000 });
    await expect(plan.getByRole("listitem")).toHaveCount(6);
    // (A5 re-test) Each step keeps its date: a post swaps only with another post of the same step.
    const items = plan.getByRole("listitem");
    await expect(items.nth(1).getByRole("button", { name: /^Swap .* launch post before it$/ })).toBeDisabled();
    await expect(items.nth(1).getByRole("button", { name: /^Swap .* launch post after it$/ })).toBeDisabled();
    const title = (i: number) => items.nth(i).locator(".truncate").first();
    const [a, b] = [await title(2).textContent(), await title(3).textContent()];
    // The date and time stay with the step (the format moves with the post).
    const when = (await items.nth(2).locator(".text-muted-foreground").first().textContent())!.split(" · ").slice(0, 2).join(" · ");
    await items.nth(3).getByRole("button", { name: /^Swap .* showcase post before it$/ }).click();
    await expect(title(2)).toHaveText(b!);
    await expect(title(3)).toHaveText(a!);
    await expect(items.nth(2).locator(".text-muted-foreground").first()).toContainText(when);
    await plan.getByRole("button", { name: /^Remove/ }).last().click();
    await expect(plan.getByRole("listitem")).toHaveCount(5);
    await d.getByRole("button", { name: "Create 5 posts" }).click();

    await expect(page).toHaveURL(/\/app\/campaigns\/camp\d+$/);
    await expect(page.getByRole("heading", { level: 1, name: "Linen week" })).toBeVisible();
    await expect(page.getByText("5 posts in 3 stages")).toBeVisible();
    await page.getByRole("radio", { name: "List" }).click();
    await expect(page.getByRole("table", { name: "Campaign posts" }).getByRole("row")).toHaveCount(6);
  });

  test("A3 fix: a Giveaway campaign needs its prize and how to enter", async ({ page }) => {
    await page.goto("/app/campaigns");
    await page.getByRole("button", { name: "New campaign" }).first().click();
    const d = page.getByRole("dialog");
    await d.getByRole("radio", { name: "Giveaway" }).click();
    await d.getByLabel("Name").fill("Scarf giveaway");
    await d.getByRole("button", { name: "Continue" }).click();
    await expect(d.getByText("Add the prize.")).toBeVisible();
    await expect(d.getByText("Say how people enter.")).toBeVisible();
    await d.getByLabel("Prize").fill("one Tie-dye Scarf");
    await d.getByLabel("How to enter").fill("tag a friend in the comments");
    // the error lines animate out and move the button; click once the layout has settled
    await expect(d.getByText("Say how people enter.")).toHaveCount(0);
    await expect(d.getByText("Add the prize.")).toHaveCount(0);
    await expect(async () => {
      await d.getByRole("button", { name: "Continue" }).click();
      await expect(d.getByText("Products and platforms")).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 10_000 });
  });

  test("a draft's empty slots are filled by the AI", async ({ page }) => {
    await page.goto("/app/campaigns/mothers");
    await expect(page.getByRole("heading", { level: 1, name: "Mother’s Day Gift Edit" })).toBeVisible();
    await expect(page.getByText("Not written yet").first()).toBeVisible();
    await page.getByRole("button", { name: /Fill 4 empty slots with AI/ }).click();
    await expect(page.getByText(/The AI drafted 4 posts/)).toBeVisible();
    await expect(page.getByText("Not written yet")).toHaveCount(0);
  });

  test("a missing campaign shows a clear message", async ({ page }) => {
    await page.goto("/app/campaigns/nope");
    await expect(page.getByRole("alert").filter({ hasText: "That campaign no longer exists" })).toBeVisible();
  });
});

test("research, calendar and campaigns pass axe", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [path, ready] of [
    ["/app/research", "Findings"],
    ["/app/calendar", null],
    ["/app/campaigns", null],
    ["/app/campaigns/summer", null],
  ] as const) {
    await page.goto(path);
    if (ready) await expect(page.getByRole("list", { name: ready })).toBeVisible();
    await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
    expect(await seriousAxe(page), path).toEqual([]);
  }
});
