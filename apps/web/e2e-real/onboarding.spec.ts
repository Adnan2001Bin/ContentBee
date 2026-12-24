import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { onboarding } from "@contentbee/shared/fixtures";
import { businessKind, campaignTypesFor } from "@contentbee/shared/rules/business-kind";
import { shopWordIn } from "@contentbee/shared/rules/facts";
import { apiCall, OWN_VIDEO, solidPng, startTrial, uniqueEmail } from "./helpers";

/* B4 on the real API: the onboarding draft lives on the server. "Save and finish later" keeps the answers, home offers
   to continue, and a fresh browser (no local copy) picks the setup up where it stopped. */
test("save and finish later keeps the answers on the server", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const email = uniqueEmail("later");
  const password = "a long enough passphrase";
  await page.goto("/signup");
  await page.getByLabel("Your name").fill("Mira Stone");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("checkbox", { name: /I agree to the Terms/ }).check();
  await page.getByRole("button", { name: "Create account" }).click();
  await startTrial(page);

  await expect(page.getByRole("heading", { level: 1, name: "Tell us about your business" })).toBeVisible();
  await page.getByLabel("Business name").fill("Stone Ceramics");
  await page.getByRole("main").getByRole("button", { name: /^Continue/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "How your posts should sound" })).toBeVisible();
  await page.getByRole("button", { name: "Save and finish later" }).click();
  await expect(page).toHaveURL(/\/app$/, { timeout: 30_000 });
  await expect(page.getByText(/You stopped at step 2 of 7\./)).toBeVisible();

  const session = await (await page.request.get("/v1/session")).json();
  const saved = await (await page.request.get("/v1/onboarding", { headers: { "x-workspace": session.workspace.id } })).json();
  expect(saved.draft).toMatchObject({ name: "Stone Ceramics" });

  // Another browser has no local copy: the answers come from the server.
  const other = await browser.newContext();
  const p2 = await other.newPage();
  await p2.goto("/login");
  await p2.getByLabel("Email").fill(email);
  await p2.getByRole("textbox", { name: "Password" }).fill(password);
  await p2.getByRole("button", { name: "Log in", exact: true }).click();
  await expect(p2).toHaveURL(/\/app$/, { timeout: 30_000 });
  await p2.getByRole("link", { name: "Continue setup" }).click();
  await expect(p2.getByRole("heading", { level: 1, name: "How your posts should sound" })).toBeVisible();
  await p2.goto("/onboarding?step=1");
  await expect(p2.getByLabel("Business name")).toHaveValue("Stone Ceramics");
  await other.close();
});

/* BT1 on the real API: a business that sells software, from sign-up to its first week. The type comes from the server's
   data; a plan keeps its screenshot, its short video, its trial link and its billing period; the first week, a written
   post and a campaign follow the software rules. */
test("a software business: plans with a trial link, a first week without a shop's words, and a campaign type of its own", async ({ page }) => {
  test.setTimeout(240_000);
  const main = page.getByRole("main");
  const next = main.getByRole("button", { name: /^(Continue|Make my first plan)/ });
  const type = onboarding.starters.find((s) => s.productKind === "software")!;
  const kind = businessKind(type.id);
  await page.goto("/signup");
  await page.getByLabel("Your name").fill("Omar Reed");
  await page.getByLabel("Email").fill(uniqueEmail("software"));
  await page.getByLabel("Password", { exact: true }).fill("a long enough passphrase");
  await page.getByRole("checkbox", { name: /I agree to the Terms/ }).check();
  await page.getByRole("button", { name: "Create account" }).click();
  await startTrial(page);

  await expect(page.getByRole("heading", { level: 1, name: "Tell us about your business" })).toBeVisible();
  await page.getByLabel("What do you sell?").selectOption({ label: type.label });
  await page.getByLabel("Business name").fill("Plainboard");
  await next.click();
  await expect(page.getByRole("heading", { level: 1, name: "How your posts should sound" })).toBeVisible();
  await expect(main.locator("[aria-live] [lang]").first()).toContainText(/sign up/i);
  await next.click();

  // a plan from a screenshot and a short video (both stored), read by the AI; its price, period and link typed by hand
  await expect(page.getByRole("heading", { level: 1, name: kind.words.step.title })).toBeVisible();
  await page.locator(`input[aria-label="${kind.words.step.input}"]`).setInputFiles([
    { name: "calendar.png", mimeType: "image/png", buffer: solidPng(120, 80, [79, 70, 229]) },
    { name: "tour.mp4", mimeType: "video/mp4", buffer: readFileSync(OWN_VIDEO) },
  ]);
  await main.getByRole("radio", { name: /^One plan or feature/ }).click();
  await main.getByRole("button", { name: "Add 1 plan or feature" }).click({ timeout: 30_000 });
  const card = main.getByRole("article");
  await expect(card.getByText(kind.words.item.reading)).toHaveCount(0, { timeout: 20_000 });
  await card.getByLabel("Name", { exact: true }).fill("Team plan");
  await expect(card.getByLabel(/^Price, optional/)).toHaveValue(""); // the AI never guesses it
  await card.getByLabel(/^Price, optional/).fill("39");
  await card.getByLabel("Billed").selectOption("Every month");
  await card.getByLabel("The link opens").selectOption("Free trial");
  await card.getByLabel("Sign-up or trial link").fill("plainboard.example/trial");
  await next.click();

  // no account yet: the fake Page already had its free trial (auth.spec), and the week is then planned for every platform
  await expect(page.getByRole("heading", { level: 1, name: "Connect where you post" })).toBeVisible();
  await main.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Approve posts from your phone" })).toBeVisible();
  await main.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "How much should ContentBee do alone?" })).toBeVisible();
  await next.click();
  await expect(page.getByRole("heading", { level: 1, name: "Your first week is ready" })).toBeVisible({ timeout: 20_000 });
  // the planner's own topics; a shop's ("Back in stock this week", which the fake AI proposes on purpose) never gets in
  await expect(page.getByTestId("first-week")).toContainText("The whole week on one board");
  await expect(page.getByTestId("first-week")).not.toContainText(/in stock/i);
  await expect(page.getByText("Your workspace is ready")).toBeVisible({ timeout: 20_000 });

  // the server has the business type, the plan as typed (link, period, screenshot and video) and the week's own pillars
  expect((await apiCall(page, "GET", "/v1/workspace")).body).toMatchObject({ name: "Plainboard", category: type.id });
  const [plan] = (await apiCall(page, "GET", "/v1/products")).body;
  expect(plan).toMatchObject({ name: "Team plan", price: 39, priceKnown: true, billingPeriod: "month", linkKind: "trial", url: "https://plainboard.example/trial", stock: null });
  expect(plan.images.map((im: { kind?: string }) => im.kind ?? "image")).toEqual(["image", "video"]);
  const week = (await apiCall(page, "GET", "/v1/posts")).body as { id: string; title: string; pillar: string; productId: string | null }[];
  expect(week.length).toBeGreaterThan(3);
  for (const p of week) {
    expect(kind.planner.pillars, p.pillar).toContain(p.pillar);
    expect(shopWordIn(p.title), p.title).toBeNull();
  }

  // one of them written: no shop words, and the plan's own link under the words
  const post = week.find((p) => p.productId === plan.id)!;
  expect((await apiCall(page, "POST", "/v1/test/prewrite", { postId: post.id })).status).toBe(200);
  await expect.poll(async () => (await apiCall(page, "GET", `/v1/posts/${post.id}`)).body.status, { timeout: 30_000 }).toBe("review");
  const written = (await apiCall(page, "GET", `/v1/posts/${post.id}`)).body as { versions: Record<string, { captions: Record<string, string> }> };
  const texts = Object.values(written.versions).flatMap((v) => Object.values(v.captions));
  for (const text of texts) expect(shopWordIn(text), text).toBeNull();
  const links = texts.map((text) => text.split("\n").at(-1));
  expect([...new Set(links)].sort()).toEqual(["https://plainboard.example/trial", "plainboard.example/trial"]);

  // its campaigns: a free trial is one of them, a shop's restock isn't
  await page.goto("/app/campaigns");
  await page.getByRole("button", { name: "New campaign" }).first().click();
  const d = page.getByRole("dialog");
  await expect(d.getByRole("radiogroup", { name: "Type" }).getByRole("radio")).toHaveText(campaignTypesFor(type.id));
  await d.getByRole("radio", { name: "Free trial" }).click();
  await d.getByLabel("Name").fill("Try the Team plan");
  await d.getByRole("button", { name: "Continue" }).click();
  await d.getByRole("list", { name: kind.words.name }).getByRole("button").first().click();
  await d.getByRole("button", { name: "Plan it with AI" }).click();
  const proposed = d.getByRole("list", { name: "Proposed posts" });
  await expect(proposed).toBeVisible({ timeout: 15_000 });
  const n = await proposed.getByRole("listitem").count();
  await d.getByRole("button", { name: `Create ${n} posts` }).click();
  await expect(page).toHaveURL(/\/app\/campaigns\/[0-9a-f-]{36}$/);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Try the Team plan" })).toBeVisible();
  const [campaign] = (await apiCall(page, "GET", "/v1/campaigns")).body as { start: string; end: string }[];
  const refused = await apiCall(page, "POST", "/v1/campaigns/propose", { type: "Restock", name: "Back soon", goal: "", start: campaign.start, end: campaign.end, productIds: [plan.id], platforms: ["facebook"] });
  expect(refused.status).toBe(422);
  expect(refused.body.error.message).toMatch(/isn't a campaign type for your kind of business/);
});
