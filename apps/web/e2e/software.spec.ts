import { readFileSync } from "node:fs";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/* BT1: a software business in the demo. The whole setup, from step 1 to the first plan, speaks of plans and features:
   a screenshot or a short video, a sign-up or trial link, an optional price with its billing period, and never a shop's
   words. Then its campaign types. (The shop's own setup is onboarding-home.spec.ts, unchanged.) */

const SOFTWARE = "Software / app / online service";
const OWN_VIDEO = path.join(__dirname, "fixtures", "own-video.mp4");
const main = (page: Page) => page.getByRole("main");
const next = (page: Page) => main(page).getByRole("button", { name: /^(Continue|Make my first plan)/ });

/** A solid-colour PNG (a stand-in screenshot). */
function png(w: number, h: number, rgb: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w * 3 }, (_, i) => rgb[i % 3]))]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** Words a shop uses in what the page shows (texts, placeholders and names). */
const shopWords = (page: Page, root = "main") =>
  page.locator(root).first().evaluate((el) => {
    const said = [(el as HTMLElement).innerText, ...[...el.querySelectorAll("[placeholder], [aria-label]")].map((e) => `${e.getAttribute("placeholder") ?? ""} ${e.getAttribute("aria-label") ?? ""}`)].join("\n");
    return [...new Set(said.match(/\b(?:products?|shops?|stores?|stock|deliver(?:y|ies)|pick-?up|shoppers?|just landed|DM us|order(?:s|ing)? now)\b/gi) ?? [])];
  });

/** Opens a page from the navigation (a full page load would start the demo again). */
async function goTo(page: Page, name: string, isMobile: boolean) {
  if (isMobile) await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "More" }).click();
  await (isMobile ? page.getByRole("dialog") : page.getByRole("complementary", { name: "Main" })).getByRole("link", { name, exact: true }).click();
}

async function seriousAxe(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  return results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

/** Step 1 filled in as a software business. */
async function pickSoftware(page: Page) {
  await page.goto("/onboarding");
  await expect(page.getByRole("heading", { level: 1, name: "Tell us about your business" })).toBeVisible();
  await page.getByLabel("What do you sell?").selectOption({ label: SOFTWARE });
  await expect(page.getByRole("heading", { level: 2, name: "What makes your software special?" })).toBeVisible();
}

test("a software business: from step 1 to its first plan, without a word a shop would use", async ({ page, isMobile }) => {
  test.setTimeout(90_000);
  await pickSoftware(page);

  // 1 · Business: its own choices and audiences
  await page.getByLabel("Business name").fill("Plainboard");
  const special = page.getByRole("group", { name: "What makes your software special" });
  for (const t of ["Free trial", "Integrations", "Friendly support", "Secure data", "Works on phone"]) await expect(special.getByRole("button", { name: t })).toBeVisible();
  const buyers = page.getByRole("group", { name: "Type of customer" });
  for (const t of ["Small business owners", "Freelancers", "Agencies", "Teams", "Students"]) await expect(buyers.getByRole("button", { name: t })).toBeVisible();
  await buyers.getByRole("button", { name: "Teams" }).click();
  expect(await shopWords(page)).toEqual([]);
  expect(await seriousAxe(page)).toEqual([]);
  await next(page).click();

  // 2 · Voice: the sample ends with a sign-up, not a message or an order
  await expect(page.getByRole("heading", { level: 1, name: "How your posts should sound" })).toBeVisible();
  await expect(main(page).locator("[aria-live] [lang]").first()).toContainText(/sign up/i);
  expect(await shopWords(page)).toEqual([]);
  await next(page).click();

  // 3 · Plans: one typed by hand
  await expect(page.getByRole("heading", { level: 1, name: "Show us your plans and features" })).toBeVisible();
  if (!isMobile) await expect(page.getByRole("button", { name: "Step 3: Plans" })).toHaveAttribute("aria-current", "step");
  await main(page).getByRole("button", { name: "Add by hand" }).click();
  const card = main(page).getByRole("article");
  await card.getByLabel("Name", { exact: true }).fill("Team plan");
  await expect(card.getByText("Details ready")).toBeVisible(); // a price isn't needed
  await expect(card.getByLabel("Billed")).toBeDisabled();
  await card.getByLabel(/^Price, optional/).fill("39");
  await card.getByLabel("Billed").selectOption("Every month");
  await card.getByLabel("The link opens").selectOption("Free trial");
  const link = card.getByLabel("Sign-up or trial link");
  await link.fill("start here");
  await link.blur();
  await expect(card.getByText("Check the link")).toBeVisible();
  await link.fill("plainboard.example/trial");
  await link.blur();
  await expect(card.getByText("Details ready")).toBeVisible();
  await card.getByLabel("What it does").fill("A shared calendar and roles for up to ten people.");
  expect(await shopWords(page)).toEqual([]);
  expect(await seriousAxe(page)).toEqual([]);
  // the live preview has the plan with its price and period (a sheet on small screens)
  if (isMobile) await page.getByRole("button", { name: /Business brain preview/ }).click();
  const brain = page.getByRole("region", { name: /Your business brain/ });
  await expect(brain.getByText("Plans & features")).toBeVisible();
  await expect(brain.getByText("$39 / month")).toBeVisible();
  if (isMobile) await page.keyboard.press("Escape");
  await next(page).click();

  // 4–6 · accounts and Telegram later, Approval
  await expect(page.getByRole("heading", { level: 1, name: "Connect where you post" })).toBeVisible();
  await main(page).getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Approve posts from your phone" })).toBeVisible();
  await main(page).getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "How much should ContentBee do alone?" })).toBeVisible();
  await next(page).click();

  // 7 · First plan: the software's own kinds of post
  await expect(page.getByRole("heading", { level: 1, name: "Your first plan is being made" })).toBeVisible();
  expect(await shopWords(page)).toEqual([]);
  await expect(page.getByRole("heading", { level: 1, name: "Your first week is ready" })).toBeVisible({ timeout: 15_000 });
  const week = page.getByTestId("first-week");
  await expect(week).toContainText("Feature spotlight: Team plan");
  await expect(week).toContainText(/How to get started with Team plan|Tip of the week|Behind the scenes/);
  expect(await shopWords(page)).toEqual([]);
  await expect(page.getByText("Your workspace is ready")).toBeVisible();

  // the workspace has the plan, with its link and period, and the business brain uses the same words
  await page.getByRole("link", { name: "Go to my dashboard" }).click();
  await expect(page).toHaveURL(/\/app$/, { timeout: 15_000 });
  await goTo(page, "Business brain", isMobile);
  await page.getByRole("tab", { name: /^Plans & features/ }).click();
  const plan = page.getByRole("list", { name: "Plans & features" }).getByRole("button", { name: "Edit Team plan" });
  await expect(plan).toContainText("$39 / month");
  await expect(plan).toContainText("Free trial");
  await plan.click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByLabel("Sign-up or trial link")).toHaveValue("https://plainboard.example/trial");
  await expect(sheet.getByLabel("Billed")).toHaveValue("month");
  await expect(sheet.getByLabel(/^(Sizes|In stock)$/)).toHaveCount(0);
  expect(await shopWords(page, '[role="dialog"]')).toEqual([]);
});

test("screenshots and a short video show a plan or feature; the draft keeps them", async ({ page }) => {
  await pickSoftware(page);
  await next(page).click();
  await next(page).click();
  await expect(page.getByRole("heading", { level: 1, name: "Show us your plans and features" })).toBeVisible();
  await expect(main(page).getByRole("list", { name: "Screens that make the best posts" }).getByRole("listitem")).toHaveCount(4);
  await page.locator('input[aria-label="Screenshots and short videos"]').setInputFiles([
    { name: "calendar.png", mimeType: "image/png", buffer: png(90, 60, [79, 70, 229]) },
    { name: "tour.mp4", mimeType: "video/mp4", buffer: readFileSync(OWN_VIDEO) },
    { name: "notes.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") },
  ]);
  await expect(main(page).getByText("Use a JPG, PNG or WebP picture, or an MP4, MOV or WebM video.")).toBeVisible();
  await expect(main(page).getByText("2 of 3 files ready")).toBeVisible({ timeout: 15_000 });
  await main(page).getByRole("radio", { name: /^One plan or feature/ }).click();
  await main(page).getByRole("button", { name: "Add 1 plan or feature" }).click();
  const card = main(page).getByRole("article");
  await expect(card.getByText("AI is reading your screenshot…")).toHaveCount(0, { timeout: 10_000 });
  await expect(card.getByLabel("Name", { exact: true })).not.toHaveValue("");
  await expect(card.getByLabel(/^Price, optional/)).toHaveValue(""); // never guessed
  await expect(card.getByLabel("Billed")).toHaveValue("");
  await expect(card.getByLabel("The link opens")).toHaveValue("");
  const files = card.getByRole("list", { name: /^Pictures of / }).getByRole("listitem");
  await expect(files).toHaveCount(3); // the screenshot, the video and "add"
  await expect(files.nth(1).getByText("Video")).toBeAttached();
  expect(await shopWords(page)).toEqual([]);

  await page.waitForTimeout(600); // autosave
  await page.reload();
  await expect(main(page).getByRole("article").getByRole("list", { name: /^Pictures of / }).getByRole("listitem")).toHaveCount(3);
});

test("its campaigns: launch, new feature, free trial, discount and webinar instead of a shop's sale and restock", async ({ page, isMobile }) => {
  test.setTimeout(60_000);
  // the demo shop becomes a software business in its profile; every page follows at once
  await page.goto("/app/brand");
  await page.getByLabel("Category").selectOption({ label: SOFTWARE });
  await expect(page.getByRole("tab", { name: /^Plans & features/ })).toBeVisible();
  await expect(page.getByLabel("What makes your software special?")).toBeVisible();
  await expect(page.getByText("Saved just now")).toBeVisible({ timeout: 10_000 });
  await goTo(page, "Campaigns", isMobile);
  await expect(page.getByRole("heading", { level: 1, name: "Campaigns" })).toBeVisible({ timeout: 15_000 });
  const ideas = page.getByRole("region", { name: "Start from an idea" });
  await expect(ideas.getByRole("button")).toHaveCount(4);
  await expect(ideas.getByRole("button").first()).toContainText("Launch");

  await ideas.getByRole("button", { name: /^Free trial/ }).click();
  const d = page.getByRole("dialog");
  await expect(d.getByRole("radiogroup", { name: "Type" }).getByRole("radio")).toHaveText(["Launch", "New feature", "Free trial", "Discount", "Webinar or event", "Holiday", "Giveaway", "Something else"]);
  await expect(d.getByTestId("type-hint")).toHaveText("Pick a plan whose link opens a free trial.");
  await d.getByLabel("Name").fill("Try it this week");
  await d.getByRole("button", { name: "Continue" }).click();
  const plans = d.getByRole("list", { name: "Plans & features" }).getByRole("button");
  await plans.first().click();
  await d.getByRole("button", { name: "Plan it with AI" }).click();
  await expect(d.getByRole("alert")).toContainText(/free trial/i); // none of them has a trial link

  await d.getByRole("button", { name: "Back" }).click();
  await d.getByRole("radio", { name: "Webinar or event" }).click();
  await d.getByLabel("Name").fill("Live demo at 3 pm");
  await d.getByRole("button", { name: "Continue" }).click();
  await d.getByRole("button", { name: "Plan it with AI" }).click();
  const proposed = d.getByRole("list", { name: "Proposed posts" });
  await expect(proposed).toBeVisible({ timeout: 10_000 });
  await expect(proposed).toContainText("Live demo at 3 pm");
  expect(await shopWords(page, '[role="dialog"]')).toEqual([]);
  const n = await proposed.getByRole("listitem").count();
  await d.getByRole("button", { name: `Create ${n} posts` }).click();
  await expect(page).toHaveURL(/\/app\/campaigns\/camp/, { timeout: 15_000 });
  await expect(page.getByRole("heading", { level: 1, name: "Live demo at 3 pm" })).toBeVisible();
  await expect(page.getByText("Plans and features in this campaign")).toBeVisible();
});
