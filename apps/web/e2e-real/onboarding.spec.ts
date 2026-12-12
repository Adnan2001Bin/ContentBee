import { expect, test } from "@playwright/test";
import { uniqueEmail } from "./helpers";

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
  await expect(page).toHaveURL(/\/onboarding/, { timeout: 30_000 });

  await expect(page.getByRole("heading", { level: 1, name: "Tell us about your business" })).toBeVisible();
  await page.getByLabel("Business name").fill("Stone Ceramics");
  await page.getByRole("main").getByRole("button", { name: /^Continue/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Your look and your voice" })).toBeVisible();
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
  await expect(p2.getByRole("heading", { level: 1, name: "Your look and your voice" })).toBeVisible();
  await p2.goto("/onboarding?step=1");
  await expect(p2.getByLabel("Business name")).toHaveValue("Stone Ceramics");
  await other.close();
});
