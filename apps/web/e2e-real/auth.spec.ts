import { expect, test, type Page } from "@playwright/test";
import { OWNER, SEED_PASSWORD, lastEmail, logIn, uniqueEmail, startTrial } from "./helpers";

/* B3 on the real API: sign-up → (B11a) plan page and test checkout (the free trial) → onboarding → first week → approve, log in and out, a session that ends sends you to log in, password reset. */

const main = (page: Page) => page.getByRole("main");
const next = (page: Page) => main(page).getByRole("button", { name: /^(Continue|Make my first plan)/ });

test("sign up creates the account and its workspace, then onboarding runs to the dashboard", async ({ page }) => {
  test.setTimeout(180_000);
  const email = uniqueEmail("owner");
  await page.goto("/signup");
  await page.getByLabel("Your name").fill("Lena Park");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("short");
  await page.getByRole("checkbox", { name: /I agree to the Terms/ }).check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Use 10 or more characters")).toBeVisible();
  await page.getByLabel("Password", { exact: true }).fill("a long enough passphrase");
  await page.getByRole("button", { name: "Create account" }).click();
  await startTrial(page);

  // The server made a setup workspace for this person (real session).
  const me = await page.request.get("/v1/session");
  expect(me.ok()).toBe(true);
  const session = await me.json();
  expect(session.user.email).toBe(email);
  expect(session.workspace.status).toBe("setup");
  expect(session.member.role).toBe("owner");

  // Onboarding runs on the real API (B4): the draft autosaves on the server and finish writes the workspace.
  await expect(page.getByRole("heading", { level: 1, name: "Tell us about your business" })).toBeVisible();
  await page.getByLabel("Business name").fill("Park Plants");
  await next(page).click();
  await expect(page.getByRole("heading", { level: 1, name: "How your posts should sound" })).toBeVisible();
  await next(page).click();
  await expect(page.getByRole("heading", { level: 1, name: "Let's get to know your products" })).toBeVisible();
  await main(page).getByRole("button", { name: "Use example photos" }).click();
  await expect(main(page).getByText("AI is identifying the product…")).toHaveCount(0, { timeout: 10_000 });
  await next(page).click();
  await expect(page.getByRole("heading", { level: 1, name: "Connect where you post" })).toBeVisible();
  await main(page).getByRole("button", { name: /^Connect / }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Allow" }).click();
  await dialog.getByRole("button", { name: "Connect this one" }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
  await next(page).click();
  await expect(page.getByRole("heading", { level: 1, name: "Approve posts from your phone" })).toBeVisible();
  await page.getByRole("button", { name: "I've sent the code" }).click();
  await next(page).click();
  await expect(page.getByRole("heading", { level: 1, name: "How much should TrendBerry do alone?" })).toBeVisible();
  await next(page).click();
  await expect(page.getByRole("heading", { level: 1, name: "Your first week is ready" })).toBeVisible({ timeout: 15_000 });
  // (A5 re-test) Telegram wasn't linked, so the plan doesn't promise it.
  await expect(page.getByText("Each one waits for your approval in TrendBerry before it goes out.")).toBeVisible();
  await expect(page.getByText(/comes to you on Telegram/)).toHaveCount(0);
  await page.getByRole("link", { name: "Go to my dashboard" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening), Lena$/ })).toBeVisible();

  // Finishing made the workspace active with the answers and the example products the owner kept.
  const after = await (await page.request.get("/v1/session")).json();
  expect(after.workspace).toMatchObject({ status: "active", name: "Park Plants" });
  const products = await (await page.request.get("/v1/products", { headers: { "x-workspace": after.workspace.id } })).json();
  expect(products.length).toBeGreaterThan(0);
  // (A5 re-test) The first week came from the strategy agent: each post says why, some show a product, pillars vary.
  const posts = await (await page.request.get("/v1/posts", { headers: { "x-workspace": after.workspace.id } })).json();
  expect(posts.length).toBeGreaterThan(0);
  for (const p of posts) expect(p.plan?.why?.length ?? 0).toBeGreaterThan(8);
  expect(posts.some((p: { productId: string | null }) => p.productId)).toBe(true);

  // (B11a, the full journey) the free trial is on: the banner, and Billing counts the first week's posts
  await expect(page.getByText(/^Free trial: 14 days left\./)).toBeVisible();
  const billing = await (await page.request.get("/v1/billing", { headers: { "x-workspace": after.workspace.id } })).json();
  expect(billing).toMatchObject({ state: "trialing", trial: { daysLeft: 14 }, currentPlan: "growth" });
  expect(billing.posts.used).toBe(posts.length);
  expect(billing.invoices).toHaveLength(0);
  // …and the owner approves one of the first week's posts: ContentBee writes it ahead of time (R0's pre-write, run now)
  // and it waits on the Approvals page
  const first = posts[0] as { id: string; title: string };
  const origin = new URL(page.url()).origin;
  expect((await page.request.post("/v1/test/prewrite", { headers: { origin, "x-cb-csrf": "1" }, data: { postId: first.id } })).ok()).toBe(true);
  await expect.poll(async () => (await (await page.request.get(`/v1/posts/${first.id}`, { headers: { "x-workspace": after.workspace.id } })).json()).status, { timeout: 30_000 }).toBe("review");
  await page.goto(`/app/approvals?post=${first.id}`);
  const detail = page.getByRole("region", { name: "Post details" });
  await detail.getByRole("button", { name: /^Approve/ }).first().click();
  await expect(page.getByText(/^Approved · publishes/)).toBeVisible({ timeout: 15_000 });
});

test("a taken email is refused on sign-up", async ({ page }) => {
  await page.goto("/signup");
  await page.getByLabel("Your name").fill("Someone");
  await page.getByLabel("Email").fill(OWNER.email);
  await page.getByLabel("Password", { exact: true }).fill("a long enough passphrase");
  await page.getByRole("checkbox", { name: /I agree to the Terms/ }).check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByTestId("auth-error")).toContainText("There's already an account with this email.");
});

test("log in (wrong password first), log out, and a page that needs a session sends you back to log in", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(OWNER.email);
  await page.getByRole("textbox", { name: "Password" }).fill("not the password");
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await expect(page.getByTestId("auth-error")).toContainText("That email and password don't match.");

  await logIn(page, OWNER);
  await expect(page.getByRole("heading", { level: 1, name: /, Nadia$/ })).toBeVisible();
  const cookies = await page.context().cookies();
  const session = cookies.find((c) => c.name.startsWith("cb.") && c.name.includes("session"));
  expect(session?.httpOnly).toBe(true);

  await page.getByRole("button", { name: /^Workspace: / }).click();
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login/);
  expect((await page.request.get("/v1/session")).status()).toBe(401);

  await page.goto("/app/settings");
  await expect(page).toHaveURL(/\/login\?next=%2Fapp%2Fsettings/, { timeout: 30_000 });
  // Logging in from there goes back to the page that asked.
  await page.getByLabel("Email").fill(OWNER.email);
  await page.getByRole("textbox", { name: "Password" }).fill(SEED_PASSWORD);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/settings$/, { timeout: 30_000 });
});

test("forgot password: the emailed link sets a new password once", async ({ page }) => {
  const email = uniqueEmail("reset");
  const origin = new URL(page.url() === "about:blank" ? "http://localhost:3200" : page.url()).origin;
  const created = await page.request.post("/v1/auth/sign-up/email", {
    headers: { origin, "x-cb-csrf": "1" },
    data: { name: "Reset Person", email, password: "the first passphrase" },
  });
  expect(created.ok()).toBe(true);
  await page.context().clearCookies();

  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await expect(page.getByTestId("link-sent")).toContainText(email);

  const mail = await lastEmail(page, email, "reset-password");
  await page.goto(mail.link);
  await expect(page).toHaveURL(/\/reset-password\?token=/);
  await page.getByLabel("New password").fill("password1");
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByText("Use 10 or more characters.")).toBeVisible();
  await page.getByLabel("New password").fill("the second passphrase");
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByTestId("reset-done")).toBeVisible();

  await logIn(page, { email }, "the second passphrase");
  // The same link a second time is refused.
  await page.goto(mail.link);
  await expect(page.getByText("This link has expired or was already used.")).toBeVisible();
});
