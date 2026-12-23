import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/* F10 (testing.md): mock connect/disconnect; expired token → reconnect; publish succeeds, fails and retries. */

async function seriousAxe(page: Page) {
  await page.waitForTimeout(500);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  return results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

async function panel(page: Page, run: (p: Page) => Promise<void>) {
  await page.getByRole("button", { name: "Open the scenario panel" }).click();
  await run(page);
  await page.keyboard.press("Escape");
}
const force = (page: Page, state: "Empty" | "Error") => panel(page, (p) => p.getByRole("radio", { name: state }).click());

/** Runs the mock official login to the end. */
async function login(page: Page) {
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("button", { name: "Allow" }).click();
  await dlg.getByRole("button", { name: "Connect this one" }).click();
  await expect(dlg.getByText(/is connected$/)).toBeVisible();
}

test.describe("connected accounts", () => {
  test("disconnect and connect again", async ({ page }) => {
    await page.goto("/app/accounts");
    const fb = page.getByRole("region", { name: "Facebook" });
    await expect(fb.getByText("Connected", { exact: true })).toBeVisible();
    await fb.getByRole("button", { name: "Disconnect Facebook" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Disconnect" }).click();
    await expect(page.getByText("Facebook disconnected")).toBeVisible();
    await expect(fb.getByText("Not connected")).toBeVisible();

    await fb.getByRole("button", { name: "Connect" }).click();
    await login(page);
    await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
    await expect(fb.getByText("Connected", { exact: true })).toBeVisible();
    await expect(fb.getByText("60 of 60 days left")).toBeVisible();
  });

  test("refusing access connects nothing", async ({ page }) => {
    await page.goto("/app/accounts");
    await page.getByRole("button", { name: "Connect account" }).click();
    await page.getByRole("dialog").getByRole("button", { name: /^Instagram/ }).click();
    await expect(page.getByRole("dialog").getByRole("button", { name: "Allow" })).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("dialog").getByText("Nothing was connected")).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).first().click();
    await expect(page.getByRole("region", { name: "Instagram" }).getByText(/Ends in 5 days/)).toBeVisible();
  });

  test("an expired login puts posts on hold until you reconnect", async ({ page }) => {
    await page.goto("/app/accounts");
    await panel(page, (p) => p.getByRole("button", { name: "Expire the Facebook login" }).click());
    const fb = page.getByRole("region", { name: "Facebook" });
    await expect(fb.getByText("Needs reconnect")).toBeVisible();
    await expect(fb.getByText(/upcoming posts? needs? this/)).toBeVisible();

    await fb.getByRole("button", { name: "Reconnect" }).click();
    await login(page);
    await expect(page.getByRole("dialog").getByText(/back on schedule/)).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
    await expect(fb.getByText("Connected", { exact: true })).toBeVisible();
  });

  test("demo switch, coming soon and states", async ({ page }) => {
    await page.goto("/app/accounts");
    await page.getByRole("radiogroup", { name: "Demo scenario" }).getByRole("radio", { name: /^After/ }).click();
    const ig = page.getByRole("region", { name: "Instagram" });
    await expect(ig.getByText("Needs reconnect")).toBeVisible();
    await expect(ig.getByText("Disconnected. Posts are on hold")).toBeVisible();
    await page.getByRole("radiogroup", { name: "Demo scenario" }).getByRole("radio", { name: "Today" }).click();
    await expect(ig.getByText(/Ends in 5 days/)).toBeVisible();

    await page.getByRole("button", { name: "Notify me" }).click();
    await expect(page.getByRole("button", { name: "You're on the list" })).toBeDisabled();

    await force(page, "Empty");
    await expect(page.getByRole("heading", { name: "Connect your first account" })).toBeVisible();
    await force(page, "Error");
    await expect(page.getByText("We couldn't check your connections")).toBeVisible();
  });
});

test.describe("publishing queue", () => {
  test("publish now runs the steps and succeeds", async ({ page }) => {
    await page.goto("/app/queue");
    const first = page.getByRole("tabpanel").getByRole("listitem").filter({ has: page.getByRole("button", { name: /Publish now/ }) }).first();
    const title = (await first.locator(".truncate.font-semibold").first().textContent())!;
    await first.getByRole("button", { name: /Publish now/ }).click();
    await expect(page.getByRole("tab", { name: /Publishing/ })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tabpanel").getByText(title)).toBeVisible();
    await expect(page.getByRole("group", { name: /progress/ }).first()).toBeVisible();
    await expect(page.getByText(`“${title}” is live on`)).toBeVisible({ timeout: 20_000 });
    await page.getByRole("tab", { name: /Published/ }).click();
    await expect(page.getByRole("tabpanel").getByText(title)).toBeVisible();
    await expect(page.getByRole("tabpanel").getByRole("link", { name: /View on/ }).first()).toBeVisible();
  });

  test("a failed publish shows why and retries", async ({ page }) => {
    await page.goto("/app/queue?tab=failed");
    const card = page.getByRole("article", { name: "Weekend sale reminder" });
    await expect(card.getByText("Instagram took too long to process the image. Nothing was posted.").first()).toBeVisible();
    await expect(card.getByRole("list", { name: "Attempts" })).toContainText("Attempt 3");

    await panel(page, (p) => p.getByRole("button", { name: "Fail the next publish" }).click());
    await card.getByRole("button", { name: "Retry now" }).click();
    await expect(page.getByText(/^It failed again/)).toBeVisible();
    await expect(card.getByRole("list", { name: "Attempts" })).toContainText("Attempt 4");
    // (I1) the owner's photo goes as uploaded: no "Smaller image" copy; Retry sends it again
    await expect(card.getByRole("button", { name: "Smaller image" })).toHaveCount(0);
    await card.getByRole("button", { name: "Retry now" }).click();
    await expect(page.getByText("“Weekend sale reminder” is live on Instagram")).toBeVisible();
    await expect(card).toHaveCount(0);
    await page.getByRole("tab", { name: /Published/ }).click();
    await expect(page.getByRole("tabpanel").getByText("Weekend sale reminder")).toBeVisible();
  });

  test("(X1 round 9) a post we couldn't confirm: “It's there” or “Post again”, never a plain retry", async ({ page }) => {
    await page.goto("/app/queue?tab=failed");
    const card = page.getByRole("article", { name: "Weekend sale reminder" });
    await expect(card).toBeVisible();
    await panel(page, (p) => p.getByRole("button", { name: "Couldn't confirm the failed post" }).click());
    const box = card.getByTestId("unconfirmed");
    await expect(box).toContainText("We pressed Publish on Instagram but couldn't confirm the post. Check your page, then choose “It's there” or “Post again”.");
    await expect(card.getByRole("button", { name: "Retry now" })).toHaveCount(0);
    // "Post again" asks first; Cancel posts nothing
    await box.getByRole("button", { name: "Post again…" }).click();
    await expect(page.getByRole("dialog", { name: "Post again on Instagram?" })).toContainText("If it is there, this makes a second post.");
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await expect(card).toBeVisible();
    // "It's there" with the post's link
    await box.getByRole("button", { name: "It's there" }).click();
    await page.getByRole("dialog").getByLabel("Post link (optional)").fill("https://www.instagram.com/p/abc/");
    await page.getByRole("dialog").getByRole("button", { name: "It's there" }).click();
    await expect(page.getByText("“Weekend sale reminder” is marked as published on Instagram")).toBeVisible();
    await expect(card).toHaveCount(0);
  });

  test("(R0) a post that missed its time because no browser was online: Post now, next good time or Skip", async ({ page }) => {
    await page.goto("/app/queue?tab=failed");
    const card = page.getByRole("article", { name: "Weekend sale reminder" });
    await expect(card).toBeVisible();
    await panel(page, (p) => p.getByRole("button", { name: "No browser online for the failed post" }).click());
    const box = card.getByTestId("missed-choices");
    await expect(box).toContainText("No browser was online, so this post didn't go out.");
    await expect(box.getByRole("button", { name: "Post now" })).toBeVisible();
    await expect(box.getByRole("button", { name: "Skip" })).toBeVisible();
    // instead of Retry
    await expect(card.getByRole("button", { name: "Retry now" })).toHaveCount(0);
    await box.getByRole("button", { name: "Move to the next good time" }).click();
    await expect(page.getByText(/^“Weekend sale reminder” moved to /)).toBeVisible();
    await expect(card).toHaveCount(0);
  });

  test("(R0) Skip keeps the missed post as a draft", async ({ page }) => {
    await page.goto("/app/queue?tab=failed");
    await expect(page.getByRole("article", { name: "Weekend sale reminder" })).toBeVisible();
    await panel(page, (p) => p.getByRole("button", { name: "No browser online for the failed post" }).click());
    const box = page.getByRole("article", { name: "Weekend sale reminder" }).getByTestId("missed-choices");
    await box.getByRole("button", { name: "Skip" }).click();
    await expect(page.getByText("Skipped “Weekend sale reminder”. It's back in your drafts.")).toBeVisible();
  });

  test("a post on hold can move to a new time", async ({ page }) => {
    await page.goto("/app/queue");
    await expect(page.getByText(/is on hold\./)).toBeVisible();
    await page.getByRole("button", { name: "See why" }).click();
    const hold = page.getByRole("article").filter({ hasText: "access is ending" });
    await expect(hold.getByRole("link", { name: "Reconnect Instagram" })).toHaveAttribute("href", "/app/accounts");
    await hold.getByRole("button", { name: "Change time" }).click();
    await page.getByRole("dialog").getByLabel("Time").fill("21:30");
    await page.getByRole("dialog").getByRole("button", { name: "Move" }).click();
    await expect(page.getByText(/^Moved to /)).toBeVisible();
  });

  test("platform filter, empty and error states", async ({ page }) => {
    await page.goto("/app/queue");
    await page.getByRole("group", { name: "Platform" }).getByRole("button", { name: "Facebook" }).click();
    await page.getByRole("tab", { name: /Failed/ }).click();
    await expect(page.getByText("Nothing here for this platform")).toBeVisible();
    await force(page, "Empty");
    await expect(page.getByRole("heading", { name: "Nothing in the queue yet" })).toBeVisible();
    await force(page, "Error");
    await expect(page.getByText("We couldn't load the queue")).toBeVisible();
  });
});

test("accounts and queue have no serious accessibility problems", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const path of ["/app/accounts", "/app/queue", "/app/queue?tab=failed"]) {
    await page.goto(path);
    await expect(page.locator("main h1")).toBeVisible();
    await expect(page.getByRole("status", { name: /Loading/ })).toHaveCount(0);
    expect(await seriousAxe(page), path).toEqual([]);
  }
});
