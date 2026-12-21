import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/* F9 (testing.md): approving in Telegram changes the app state; bulk approve; Autopilot rules saved. */

async function seriousAxe(page: Page) {
  await page.waitForTimeout(500);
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

const chat = (page: Page) => page.getByRole("log", { name: "Chat" });

test.describe("Telegram", () => {
  test("approving in Telegram changes the post in the app", async ({ page }) => {
    await page.goto("/app/telegram");
    await chat(page).getByRole("button", { name: "✅ Approve" }).first().click();
    await expect(chat(page).getByText("👍 Done. “New cotton tunic just landed” will publish")).toBeVisible();
    await expect(chat(page).getByRole("status").filter({ hasText: "✅ Approved by you" }).first()).toBeVisible();
    await expect(page.getByRole("list", { name: "Activity" })).toContainText("Approved “New cotton tunic just landed”");

    await page.getByRole("link", { name: "Open approvals" }).click();
    await expect(page.getByRole("heading", { name: "Approvals" })).toBeVisible();
    await expect(page.getByText("1 post is waiting.")).toBeVisible();
    await page.getByRole("radio", { name: "Approved" }).click();
    await expect(page.getByRole("list", { name: "Posts" })).toContainText("New cotton tunic just landed");
  });

  test("reject with a reason, typed changes and quick replies", async ({ page }) => {
    await page.goto("/app/telegram");
    const reel = chat(page).locator(".bubble.media").filter({ hasText: "3 ways to style a cotton scarf" });
    await expect(reel).toBeVisible();
    await chat(page).getByRole("button", { name: "❌ Reject" }).nth(1).click();
    await chat(page).getByRole("button", { name: "• Tone" }).click();
    await expect(chat(page).getByText("Got it. I'll make a new version of “3 ways to style a cotton scarf”")).toBeVisible();

    await page.getByRole("group", { name: "Quick replies" }).getByRole("button", { name: "make it shorter" }).click();
    await expect(chat(page).getByText("✏️ Here is a shorter version:").last()).toBeVisible();
    await page.getByRole("textbox", { name: "Message" }).fill("post it at 9 pm instead");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(chat(page).getByText(/🕒 Moved “.+” to /)).toBeVisible();
  });

  test("try-it buttons send messages; not linked and error states", async ({ page }) => {
    await page.goto("/app/telegram");
    await page.getByRole("button", { name: "Evening report" }).click();
    await expect(chat(page).getByText("🌙 Today in short:")).toBeVisible();
    await page.getByRole("button", { name: "A post failed" }).click();
    await expect(chat(page).getByRole("button", { name: "🔁 Retry now" })).toBeVisible();

    await force(page, "Empty");
    await expect(page.getByRole("heading", { name: "Link Telegram to approve from your phone" })).toBeVisible();
    await expect(page.getByText("BEE-4821")).toBeVisible();
    await force(page, "Error");
    await expect(page.getByText("Your bot can't reach you on Telegram")).toBeVisible();
  });
});

test.describe("approvals inbox", () => {
  test("bulk approve", async ({ page }) => {
    await page.goto("/app/approvals");
    await expect(page.getByText("2 posts are waiting.")).toBeVisible();
    await page.getByRole("checkbox", { name: "Select all" }).check();
    await expect(page.getByText("2 selected")).toBeVisible();
    await page.getByRole("button", { name: "Approve selected" }).click();
    await expect(page.getByText("2 posts approved")).toBeVisible();
    await expect(page.getByText("Nothing is waiting.")).toBeVisible();
    await page.getByRole("radio", { name: "Approved" }).click();
    await expect(page.getByRole("list", { name: "Posts" })).toContainText("3 ways to style a cotton scarf");
  });

  test("approve, undo and reject with reasons in the detail", async ({ page, isMobile }) => {
    await page.goto("/app/approvals");
    const detail = page.getByRole("region", { name: "Post details" });
    await expect(detail.getByRole("heading", { name: "New cotton tunic just landed" })).toBeVisible();
    await expect(detail.getByRole("figure", { name: "Instagram preview" })).toBeVisible();
    if (isMobile) await detail.getByRole("button", { name: "Approve" }).click();
    else {
      await page.locator("body").click({ position: { x: 5, y: 300 } });
      await page.keyboard.press("a");
    }
    await expect(page.getByText(/^Approved · publishes/)).toBeVisible();
    await expect(detail.getByRole("heading", { name: "3 ways to style a cotton scarf" })).toBeVisible();

    await detail.getByRole("button", { name: "Reject" }).click();
    await detail.getByRole("button", { name: "Image", exact: true }).click();
    await detail.getByRole("button", { name: "Reject and send back" }).click();
    await expect(page.getByText("Sent back. The AI will make a new version.")).toBeVisible();
    await expect(page.getByText("Nothing is waiting.")).toBeVisible();

    await page.getByRole("radio", { name: "Approved" }).click();
    await page.getByRole("list", { name: "Posts" }).getByRole("button", { name: /New cotton tunic/ }).click();
    await detail.getByRole("button", { name: "Undo approval" }).click();
    await expect(page.getByText("Moved back to review")).toBeVisible();
    await expect(page.getByText("1 post is waiting.")).toBeVisible();
  });

  test("changes requested asks to fix first; error state", async ({ page }) => {
    await page.goto("/app/approvals");
    await page.getByRole("radio", { name: /Changes/ }).click();
    const detail = page.getByRole("region", { name: "Post details" });
    await expect(detail.getByRole("heading", { name: "Linen dress, three colours" })).toBeVisible();
    await expect(detail.getByRole("link", { name: "Fix in editor" })).toHaveAttribute("href", "/app/studio/c11");
    await force(page, "Error");
    await expect(page.getByText("Approvals didn't load")).toBeVisible();
  });
});

test.describe("automation", () => {
  test("Autopilot rules are saved and change the projection", async ({ page, isMobile }) => {
    await page.goto("/app/automation");
    await expect(page.getByRole("heading", { name: "Who presses publish?" })).toBeVisible();
    await page.getByRole("radio", { name: "Instagram mode" }).or(page.getByRole("radiogroup", { name: "Instagram mode" }).getByRole("radio", { name: "Autopilot" })).first().click();
    await expect(page.getByText("Instagram: Autopilot")).toBeVisible();
    await expect(page.getByText("Used for Facebook and Instagram.")).toBeVisible();

    const out = page.locator("output[aria-label='Max posts a day']");
    const before = Number(await out.textContent());
    await page.getByRole("button", { name: "More posts a day" }).click();
    await expect(out).toHaveText(String(before + 1));
    await page.getByRole("textbox", { name: "Add a topic" }).fill("Charity events");
    await page.getByRole("textbox", { name: "Add a topic" }).press("Enter");
    await expect(page.getByRole("button", { name: "Remove Charity events" })).toBeVisible();
    const slider = page.getByRole("slider", { name: "Minimum quality score" });
    await slider.focus();
    await slider.press("ArrowLeft");
    await expect(slider).toHaveValue("89");

    if (!isMobile) {
      await page.getByRole("link", { name: "Approvals" }).first().click();
      await page.getByRole("link", { name: "Approval rules" }).click();
    }
    await expect(out).toHaveText(String(before + 1));
    await expect(page.getByRole("button", { name: "Remove Charity events" })).toBeVisible();
    await expect(page.getByRole("slider", { name: "Minimum quality score" })).toHaveValue("89");

    await page.getByRole("button", { name: "Reset to recommended" }).click();
    await expect(page.getByRole("button", { name: "Remove Charity events" })).toHaveCount(0);
  });

  // (AWP) the automatic weekly plan's setting: on by default, the note names the region's week-start day, turning it off
  // is kept when the page is opened again and the audit log says so (the demo keeps its data until a reload)
  test("Plan next week automatically: on by default, saved, and in the audit log", async ({ page, isMobile }) => {
    await page.goto("/app/automation");
    const sw = page.getByRole("switch", { name: "Plan next week automatically" });
    await expect(sw).toBeChecked();
    await expect(page.getByText(/Every Monday, after the weekly research, ContentBee plans next week and sends a Telegram summary/)).toBeVisible();
    await sw.click();
    await expect(page.getByText("Next week won't be planned automatically")).toBeVisible();
    await expect(sw).not.toBeChecked();
    test.skip(isMobile, "the sidebar links are desktop-only; the switch itself is checked above");
    await page.getByRole("link", { name: "Settings" }).first().click();
    await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Audit log" }).click();
    await expect(page.getByRole("table", { name: "Audit log" })).toContainText("Turned off “Plan next week automatically”");
    await page.getByRole("link", { name: "Automation" }).first().click();
    await expect(page.getByRole("switch", { name: "Plan next week automatically" })).not.toBeChecked();
    await page.getByRole("switch", { name: "Plan next week automatically" }).click();
    await expect(page.getByText("ContentBee will plan next week for you")).toBeVisible();
  });

  test("pause all and resume; error state", async ({ page }) => {
    await page.goto("/app/automation");
    await page.getByRole("button", { name: "Pause all" }).click();
    await page.getByRole("menuitem").first().click();
    await expect(page.getByText(/All posting is paused/)).toBeVisible();
    await page.getByRole("button", { name: "Resume now" }).click();
    await expect(page.getByText(/All posting is paused/)).toHaveCount(0);
    await force(page, "Error");
    await expect(page.getByText("The rules didn't load.")).toBeVisible();
  });
});

test("approve pages have no serious accessibility problems", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const path of ["/app/approvals", "/app/telegram", "/app/automation"]) {
    await page.goto(path);
    await expect(page.locator("main h1")).toBeVisible();
    expect(await seriousAxe(page), path).toEqual([]);
  }
});
