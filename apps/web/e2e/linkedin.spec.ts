import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/* (LI1) LinkedIn in the demo: it connects through the person's own browser only, after its own notice about the risk
   (which can be refused), in Connected accounts and in onboarding; and a workspace meets it in its lists, its filters
   and the post editor only once it is connected. The demo's fake extension pairs and looks by itself. */

const main = (page: Page) => page.getByRole("main");
const NOTICE = "Before you connect LinkedIn";
const CONNECT = "Connect LinkedIn";

async function seriousAxe(page: Page) {
  await page.waitForTimeout(400); // the dialog fades in
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  return results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

/** The demo keeps its changes when a page is opened by its address. */
async function keepChanges(page: Page) {
  await page.getByRole("button", { name: "Open the scenario panel" }).click();
  await page.getByRole("switch", { name: "Keep changes after reload" }).click();
  await page.keyboard.press("Escape");
}

/** From the open notice to the list of accounts: accept, pair a browser, look. */
async function toTheAccounts(page: Page) {
  const notice = page.getByRole("dialog", { name: NOTICE });
  await notice.getByRole("checkbox", { name: "I understand the risk and want ContentBee to use LinkedIn from my browser." }).check();
  await notice.getByRole("button", { name: "Continue" }).click();
  const dlg = page.getByRole("dialog", { name: CONNECT });
  await expect(dlg.getByText("First connect your browser")).toBeVisible();
  await dlg.getByRole("button", { name: "Show a pairing code" }).click();
  await expect(dlg.getByTestId("connect-pair-code")).toHaveText(/^CB-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  // the demo's fake extension pairs a moment later, and the dialog goes on by itself
  await expect(dlg.getByText("Log in to LinkedIn", { exact: true })).toBeVisible({ timeout: 15_000 });
  await dlg.getByRole("button", { name: "Find my accounts" }).click();
  const list = dlg.getByRole("list", { name: "Where should ContentBee post?" });
  await expect(list.getByRole("listitem")).toHaveCount(2, { timeout: 15_000 });
  return list;
}

test("Accounts: the notice says the risk plainly and can be refused; then pair, look, pick a Page", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/app/accounts");
  const card = page.getByRole("region", { name: "LinkedIn", exact: true });
  await expect(card.getByText("Not connected")).toBeVisible();
  await expect(card.getByText("Connects through your own browser. Never your password.")).toBeVisible();
  await card.getByRole("button", { name: "Connect" }).click();

  const notice = page.getByRole("dialog", { name: NOTICE });
  await expect(notice.getByText("LinkedIn's rules don't allow tools or browser extensions that automate activity, and this is one. LinkedIn can limit or close an account that uses one.")).toBeVisible();
  await expect(notice.getByText(/It never asks for your password and never reads your cookies or private messages\./)).toBeVisible();
  await expect(notice.getByText(/^It's your choice\./)).toBeVisible();
  await expect(notice.getByRole("link", { name: /Read LinkedIn's rule/ })).toHaveAttribute("href", /^https:\/\/www\.linkedin\.com\/help\//);
  await expect(notice.getByRole("button", { name: "Continue" })).toBeDisabled();
  expect(await seriousAxe(page)).toEqual([]);
  // no is fine: nothing changed
  await notice.getByRole("button", { name: "Not now" }).click();
  await expect(notice).toBeHidden();
  await expect(card.getByText("Not connected")).toBeVisible();

  await card.getByRole("button", { name: "Connect" }).click();
  const list = await toTheAccounts(page);
  await expect(list.getByRole("listitem").filter({ hasText: "Personal profile" })).toBeVisible();
  expect(await seriousAxe(page)).toEqual([]);
  await list.getByRole("listitem").filter({ hasText: "Company Page" }).getByRole("button", { name: /^Post here: / }).click();
  await expect(page.getByRole("dialog").getByText(/is connected$/)).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();

  await expect(card.getByText("Connected", { exact: true })).toBeVisible();
  await expect(card.getByText("Company Page")).toBeVisible();
  await expect(card.getByText("Linked through your browser")).toBeVisible();
  // the other platforms keep their official connection; LinkedIn's posts always go out from the browser
  const route = page.getByRole("region", { name: "How ContentBee posts" });
  await expect(route.getByRole("radio", { name: "Official connection" })).toHaveAttribute("aria-checked", "true");
  await expect(route).toContainText("Posts for LinkedIn always go out from your own browser.");
  await expect(route.getByRole("group", { name: "LinkedIn" }).getByText("Posting here")).toBeVisible();

  // changing to the personal profile: the notice was read, so it goes straight to the list
  await page.getByRole("button", { name: "Connect account" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /^LinkedIn/ }).click();
  const again = page.getByRole("dialog", { name: CONNECT }).getByRole("list", { name: "Where should ContentBee post?" });
  await again.getByRole("listitem").filter({ hasText: "Personal profile" }).getByRole("button", { name: /^Post here: / }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
  await expect(card.getByText("Personal profile")).toBeVisible();
});

test("a workspace meets LinkedIn in its lists and its posts only once it is connected", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/app/accounts");
  await keepChanges(page);
  // not connected: only the places that connect it know it
  await page.goto("/app/automation");
  await expect(page.getByRole("radiogroup", { name: "Facebook mode" })).toBeVisible();
  await expect(page.getByRole("radiogroup", { name: "LinkedIn mode" })).toHaveCount(0);
  await page.goto("/app/studio/c08");
  const tabs = page.getByRole("tablist", { name: "Platform versions" });
  await expect(tabs.getByRole("tab", { name: /Facebook/ })).toBeVisible();
  await expect(tabs.getByRole("tab", { name: /LinkedIn/ })).toHaveCount(0);

  await page.goto("/app/accounts");
  await page.getByRole("region", { name: "LinkedIn", exact: true }).getByRole("button", { name: "Connect" }).click();
  await (await toTheAccounts(page)).getByRole("listitem").filter({ hasText: "Company Page" }).getByRole("button", { name: /^Post here: / }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("region", { name: "LinkedIn", exact: true }).getByText("Linked through your browser")).toBeVisible();

  await page.goto("/app/automation");
  await expect(page.getByRole("radiogroup", { name: "LinkedIn mode" })).toBeVisible();
  await expect(page.getByRole("radiogroup", { name: "LinkedIn mode" }).getByRole("radio", { name: "Approval" })).toHaveAttribute("aria-checked", "true");

  // its version of a post: its own limit, few hashtags, and a feed preview only
  await page.goto("/app/studio/c08");
  await tabs.getByRole("tab", { name: /LinkedIn/ }).click();
  await main(page).getByRole("button", { name: "Add LinkedIn" }).click();
  await expect(tabs.getByRole("tab", { name: /LinkedIn.*\(included\)/ })).toBeVisible();
  await expect(main(page).getByText(/3[,.]?000/).first()).toBeVisible();
  await page.getByRole("textbox", { name: "Caption" }).fill("We spent last week cutting our return time from five days to two. Here is what we changed, and what we would do again.");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
  await page.reload();
  await expect(tabs.getByRole("tab", { name: /LinkedIn.*\(included\)/ })).toBeVisible();
});

test("onboarding lists LinkedIn as optional and connects it the same way", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/onboarding?step=4");
  await expect(page.getByRole("heading", { level: 1, name: "Connect where you post" })).toBeVisible();
  await expect(main(page).getByText("Optional", { exact: true })).toHaveCount(1);
  expect(await seriousAxe(page)).toEqual([]);

  // connecting the first platform never pushes LinkedIn as the next step
  await main(page).getByRole("button", { name: "Connect Instagram" }).click();
  const login = page.getByRole("dialog");
  await login.getByRole("button", { name: "Allow" }).click();
  await login.getByRole("button", { name: "Connect this one" }).click();
  await expect(login.getByRole("button", { name: "Connect Facebook next" })).toBeVisible();
  await expect(login.getByRole("button", { name: /LinkedIn/ })).toHaveCount(0);
  await login.getByRole("button", { name: "Done" }).click();

  await main(page).getByRole("button", { name: "Connect LinkedIn" }).click();
  await (await toTheAccounts(page)).getByRole("listitem").filter({ hasText: "Personal profile" }).getByRole("button", { name: /^Post here: / }).click();
  await expect(page.getByRole("dialog").getByText(/is connected$/)).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
  await expect(main(page).getByText("Connected", { exact: true })).toHaveCount(2);
  await expect(main(page).getByText("Personal profile")).toBeVisible();

  // the posting mode is asked for it too, and starts with Approval
  await main(page).getByRole("button", { name: /^Continue/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Approve posts from your phone" })).toBeVisible();
  await main(page).getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "How much should ContentBee do alone?" })).toBeVisible();
  await expect(main(page).getByRole("radiogroup", { name: "LinkedIn posting mode" }).getByRole("radio", { name: "Approval" })).toHaveAttribute("aria-checked", "true");
});
