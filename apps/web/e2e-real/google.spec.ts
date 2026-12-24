import { expect, test, type Page } from "@playwright/test";
import { fakeGoogleConsent, type GoogleProfile } from "../../api/src/testing/fake-google";
import { OWNER, startTrial, uniqueEmail } from "./helpers";

/* (G1) Google sign-in on the real API with a fake Google (apps/api/src/testing/fake-google.ts): the browser's visit to
   Google's sign-in page is answered here (the person "chooses" an account or cancels); the API's token call goes to the
   fake inside the e2e server. No real Google call. */

/** The browser at Google: choose this account (or cancel), then Google sends it back to our callback. */
async function atGoogle(page: Page, who: GoogleProfile | "cancel") {
  await page.unroute(/^https:\/\/accounts\.google\.com\//);
  await page.route(/^https:\/\/accounts\.google\.com\//, (route) => route.fulfill({ status: 302, headers: { location: fakeGoogleConsent(route.request().url(), who) } }));
}

test("sign up with Google: the plan page with the picked plan, the trial, onboarding; Continue with Google again is the same account", async ({ page }) => {
  test.setTimeout(120_000);
  const email = uniqueEmail("google");
  const who: GoogleProfile = { sub: `g-${Date.now()}`, email, email_verified: true, name: "Gia Google" };
  await atGoogle(page, who);
  await page.goto("/signup?plan=starter");
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await expect(page).toHaveURL(/\/start\?plan=starter$/, { timeout: 30_000 });
  const first = await (await page.request.get("/v1/session")).json();
  expect(first.user).toMatchObject({ email, name: "Gia Google", emailVerified: true });
  expect(first.workspace).toMatchObject({ status: "setup", billing: "checkout" });
  await startTrial(page, "Starter");

  // log out (the cookie gone), then back in with Google: the same person, still in onboarding
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await expect(page).toHaveURL(/\/onboarding/, { timeout: 30_000 });
  const again = await (await page.request.get("/v1/session")).json();
  expect(again.user.id).toBe(first.user.id);
  expect(again.workspaces).toHaveLength(1);
});

test("cancelling at Google comes back to the login page with a plain message", async ({ page }) => {
  await atGoogle(page, "cancel");
  await page.goto("/login");
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await expect(page).toHaveURL(/\/login\?error=access_denied/, { timeout: 30_000 });
  await expect(page.getByTestId("google-error")).toHaveText("Google sign-in was cancelled. Nothing was changed.");
  expect((await page.request.get("/v1/session")).status()).toBe(401);
});

test("Google links to the existing email account (same person); Settings → Your login shows it and can remove it", async ({ page }) => {
  test.setTimeout(90_000);
  await atGoogle(page, { sub: `g-owner-${Date.now()}`, email: OWNER.email, email_verified: true, name: "Nadia G" });
  await page.goto("/login?next=/app/settings?tab=login");
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await expect(page).toHaveURL(/^http:\/\/localhost:3200\/app\/settings\?tab=login$/, { timeout: 30_000 });
  const me = await (await page.request.get("/v1/session")).json();
  expect(me.user).toMatchObject({ email: OWNER.email, name: OWNER.name });
  await expect(page.getByTestId("login-google")).toContainText("Signed in with Google");
  await expect(page.getByTestId("login-password")).toContainText("Set");
  // leave the shared demo as it was: Google removed again (the password stays)
  await page.getByRole("button", { name: "Remove Google" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove Google" }).click();
  await expect(page.getByTestId("login-google")).toContainText("Not linked");
});
