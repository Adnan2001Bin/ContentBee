import { expect, test } from "@playwright/test";
import { OWNER, logIn } from "./helpers";

/* (R4) The comment helper on the real API with the e2e server's FakeLlm (never a paid model, never a platform page):
   Settings → Trend reading → "Comment helper" switch (saved); three comments on an own published post (as the
   extension's read stores them) → Approvals → Comments: a suggested reply in the brand voice (Approve), a question
   it can't answer (the owner writes the reply) and spam (Skip). No browser is online here, so an approved reply waits
   to go out ("Going out"); nothing replies by itself. */
const ORIGIN = "http://localhost:3200";
const knob = (page: import("@playwright/test").Page, clear = false) => page.request.post("/v1/test/comments", { data: { clear }, headers: { "x-cb-csrf": "1", origin: ORIGIN } });

test.afterAll(async ({ request }) => {
  await request.post(`${ORIGIN}/v1/test/comments`, { data: { clear: true }, headers: { "x-cb-csrf": "1", origin: ORIGIN } });
});

test("comment helper: the switch, then Approve a suggestion, answer a question, skip spam", async ({ page }) => {
  test.setTimeout(120_000);
  await logIn(page, OWNER);
  await page.goto("/app/settings?tab=trends");
  const card = page.getByRole("region", { name: "Comment helper" });
  await expect(card).toBeVisible();
  const on = card.getByRole("switch", { name: "Read comments and suggest replies" });
  if (!(await on.isChecked())) await on.click();
  await expect(on).toBeChecked();
  // saved on the server
  await page.reload();
  await expect(page.getByRole("region", { name: "Comment helper" }).getByRole("switch", { name: "Read comments and suggest replies" })).toBeChecked();

  const made = await (await knob(page)).json();
  expect(made).toMatchObject({ ok: true, count: 3, suggested: 1, flagged: 2 });
  await page.goto("/app/approvals?tab=comments");
  const inbox = page.getByRole("region", { name: "Comments" });
  await expect(inbox).toBeVisible();
  const cards = inbox.getByTestId("comment-card");
  await expect(cards).toHaveCount(3);

  const praise = cards.filter({ hasText: "Maya Rose" });
  await expect(praise).toContainText("Reply suggested");
  await expect(praise.getByRole("textbox", { name: "Reply to Maya Rose" })).toHaveValue(/Thank you so much, Maya Rose!/);
  await praise.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByText("Approved: the reply goes out from your browser")).toBeVisible();

  const question = cards.filter({ hasText: "Dan K" });
  await expect(question).toContainText("can't answer this");
  // a link is refused by code, with the reason
  await question.getByRole("textbox", { name: "Reply to Dan K" }).fill("See www.example.com for shipping");
  await question.getByRole("button", { name: "Approve edited reply" }).click();
  await expect(page.getByText("Leave links out of a reply.")).toBeVisible();
  await question.getByRole("textbox", { name: "Reply to Dan K" }).fill("We ship everywhere in the country within 3 days.");
  await question.getByRole("button", { name: "Approve edited reply" }).click();

  const spam = cards.filter({ hasText: "Promo Deals" });
  await expect(spam).toContainText("Looks like spam");
  await spam.getByRole("button", { name: "Skip" }).click();
  await expect(cards).toHaveCount(0);

  await inbox.getByRole("radio", { name: "All" }).click();
  await expect(cards).toHaveCount(3);
  // no browser online: the approved replies wait to go out, exactly as approved
  await expect(cards.filter({ hasText: "Maya Rose" })).toContainText("Going out");
  await expect(cards.filter({ hasText: "Dan K" })).toContainText("Your reply: “We ship everywhere in the country within 3 days.”");
  await expect(cards.filter({ hasText: "Promo Deals" })).toContainText("Skipped");

  // audited (who and where, never the comment's words)
  await page.goto("/app/settings?tab=audit");
  await expect(page.getByRole("table", { name: "Audit log" })).toContainText("Approved a reply to Maya Rose on Facebook");
  await expect(page.getByRole("table", { name: "Audit log" })).toContainText("Skipped a comment from Promo Deals on Facebook");
});
