import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/* (R4) The comment helper and the reach playbook on the mock: Settings → Trend reading → "Comment helper" switch; the
   scenario panel's "New comment arrives" puts a comment on an own published post → Approvals → Comments shows it with a
   suggested reply (Approve), a question it can't answer (the owner writes the reply) and spam (Skip); the Telegram
   chat gets the cards with Approve / Edit / Skip (Edit takes the typed reply); "Rhythm drop" warns once; a generated
   week shows each post's reach-playbook choices with their labels. Nothing replies by itself. */
test.describe.configure({ timeout: 120_000 });

async function scenario(page: Page, button: string) {
  // on a phone the toasts sit over the panel's button: wait until they are gone. The pointer is moved off them first:
  // a toast under the pointer pauses its timer (that made this flaky on mobile)
  await page.mouse.move(1, 1);
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0, { timeout: 20_000 });
  await page.getByRole("button", { name: "Open the scenario panel" }).click();
  await page.getByRole("dialog").getByRole("button", { name: button }).click();
  await page.keyboard.press("Escape");
}

async function keep(page: Page) {
  await page.getByRole("button", { name: "Open the scenario panel" }).click();
  await page.getByRole("switch", { name: "Keep changes after reload" }).click();
  await page.keyboard.press("Escape");
}

async function helperOn(page: Page) {
  await page.goto("/app/settings?tab=trends");
  await keep(page);
  const card = page.getByRole("region", { name: "Comment helper" });
  await expect(card).toBeVisible();
  await expect(card).toContainText("never by themselves");
  const on = card.getByRole("switch", { name: "Read comments and suggest replies" });
  await expect(on).not.toBeChecked();
  await on.click();
  await expect(on).toBeChecked();
  return card;
}

const chat = (page: Page) => page.getByRole("log", { name: "Chat" });
/** A bot message's buttons (the keyboard right after its bubble). */
const kb = (bubble: ReturnType<Page["locator"]>) => bubble.locator("xpath=following-sibling::div[contains(@class,'kb')][1]");

test("comments: a suggested reply approved, a question answered by the owner, spam skipped", async ({ page }) => {
  const card = await helperOn(page);
  await scenario(page, "New comment arrives");
  await scenario(page, "New comment arrives");
  await scenario(page, "New comment arrives");
  await expect(card.getByRole("link", { name: /3 waiting for you in Approvals → Comments/ })).toBeVisible();

  await card.getByRole("link", { name: /waiting for you/ }).click();
  const inbox = page.getByRole("region", { name: "Comments" });
  await expect(inbox).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("radio", { name: /Comments/ })).toBeChecked();
  const cards = inbox.getByTestId("comment-card");
  await expect(cards).toHaveCount(3);

  // praise: a suggested reply → Approve
  const praise = cards.filter({ hasText: "maya.rose" });
  await expect(praise).toContainText("Reply suggested");
  await praise.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByText("Replied to maya.rose")).toBeVisible();
  await expect(cards).toHaveCount(2);

  // a question it can't answer: the owner writes the reply
  const question = cards.filter({ hasText: "dan_k" });
  await expect(question).toContainText("Needs you");
  await expect(question).toContainText("can't answer this");
  await question.getByRole("textbox", { name: "Reply to dan_k" }).fill("Yes, we ship everywhere in the country within 3 days.");
  await question.getByRole("button", { name: "Approve edited reply" }).click();
  await expect(page.getByText("Replied to dan_k")).toBeVisible();

  // spam: flagged, skipped
  const spam = cards.filter({ hasText: "promo.deals" });
  await expect(spam).toContainText("Looks like spam");
  await spam.getByRole("button", { name: "Skip" }).click();
  await expect(cards).toHaveCount(0);
  await expect(inbox).toContainText("No comments waiting");

  // All: the answered ones with their replies
  await inbox.getByRole("radio", { name: "All" }).click();
  await expect(cards).toHaveCount(3);
  await expect(cards.filter({ hasText: "dan_k" })).toContainText("Your reply: “Yes, we ship everywhere");
  await expect(cards.filter({ hasText: "promo.deals" })).toContainText("Skipped");
  // audited
  await page.goto("/app/settings?tab=audit");
  await expect(page.getByRole("table", { name: "Audit log" })).toContainText("Approved a reply to maya.rose");
});

test("comments on Telegram: the card with Approve / Edit / Skip; Edit takes the typed reply", async ({ page }) => {
  await helperOn(page);
  await scenario(page, "New comment arrives");
  await scenario(page, "New comment arrives");
  await page.goto("/app/telegram");
  await expect(chat(page).locator(".bubble").first()).toBeVisible({ timeout: 30_000 });
  const praise = chat(page).locator(".bubble").filter({ hasText: "💬 New comment" }).filter({ hasText: "maya.rose" });
  await expect(praise).toContainText("Suggested reply:");
  await expect(praise).toContainText("never by themselves");
  await kb(praise).getByRole("button", { name: "✅ Approve" }).click();
  await expect(chat(page).getByText("✅ Replied to maya.rose")).toBeVisible();

  const q = chat(page).locator(".bubble").filter({ hasText: "💬 New comment" }).filter({ hasText: "dan_k" });
  await expect(kb(q).getByRole("button", { name: "✅ Approve" })).toHaveCount(0);
  await kb(q).getByRole("button", { name: "✏️ Edit" }).click();
  await expect(chat(page).getByText(/Reply to this message with the reply you want to post under dan_k's comment/)).toBeVisible();
  await page.getByRole("textbox", { name: "Message" }).fill("We ship in 2 to 3 days.");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(chat(page).getByText("✅ Replied to dan_k")).toBeVisible();

  await page.goto("/app/approvals?tab=comments");
  await page.getByRole("region", { name: "Comments" }).getByRole("radio", { name: "All" }).click();
  await expect(page.getByTestId("comment-card").filter({ hasText: "dan_k" })).toContainText("We ship in 2 to 3 days.");
});

test("rhythm drop warns once; a generated week shows the reach playbook's choices with labels", async ({ page }) => {
  await page.goto("/app/calendar?date=2026-04-06");
  await keep(page);
  await scenario(page, "Rhythm drop");
  await expect(page.getByText(/^Your posting slowed down:/).first()).toBeVisible();
  await scenario(page, "Rhythm drop");
  await expect(page.getByText("The rhythm warning was already shown this week.")).toBeVisible();

  await page.getByRole("button", { name: "Generate next week" }).click();
  await expect(page.getByText(/The week is planned: \d+ post ideas/)).toBeVisible({ timeout: 10_000 });
  // open one of the new ideas: its playbook says what it tried and how sure (never a promise)
  await page.getByRole("button", { name: /^[^,]+: [\w ]+ post, .+, Idea$/ }).first().click();
  const pb = page.getByTestId("playbook");
  await expect(pb).toBeVisible();
  await expect(pb).toContainText("Reach playbook:");
  await pb.locator("summary").click();
  await expect(pb).toContainText("a strong first line");
  await expect(pb.getByText(/^(DEFAULT|ESTIMATED|VERIFIED)$/).first()).toBeVisible();
  await expect(pb).toContainText("reach isn't promised");
});

test("the Comments inbox has no serious accessibility problems", async ({ page }) => {
  await helperOn(page);
  await scenario(page, "New comment arrives");
  await page.goto("/app/approvals?tab=comments");
  await expect(page.getByTestId("comment-card").first()).toBeVisible();
  await page.waitForTimeout(400);
  const results = await new AxeBuilder({ page }).include("[aria-label=Comments]").withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
});
