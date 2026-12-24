import { createHmac } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { resetTestKnobs, uniqueEmail } from "./helpers";

/* (AD1) The admin dashboard on the real API: a new account granted Super admin (the CLI's grant, through the e2e
   server's test route) logs in, is sent to set up two-step login (the key on the screen → a real TOTP code), logs out,
   logs in again through the code step, opens the overview and users, changes another staff member's role with a reason
   and finds that change in the admin audit log. Anyone who isn't staff gets 404 from /v1/admin. */

const ORIGIN = "http://localhost:3200";
const PASSWORD = "admin e2e passphrase";
const headers = { origin: ORIGIN, "x-cb-csrf": "1" };

/** RFC 6238 (SHA-1, 6 digits, 30 s): what an authenticator app shows for the key. */
function totp(base32: string, at = Date.now()): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...base32.replace(/[\s=]/g, "").toUpperCase()].map((c) => alphabet.indexOf(c).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const h = createHmac("sha1", key).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String((((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1_000_000).padStart(6, "0");
}

/** A code from a 30-second window after `after` (a code is used once), not one about to run out. */
async function nextCode(secret: string, after = 0): Promise<{ code: string; window: number }> {
  for (;;) {
    const now = Date.now();
    const window = Math.floor(now / 30_000);
    const left = 30_000 - (now % 30_000);
    if (window > after && left > 4_000) return { code: totp(secret, now), window };
    await new Promise((r) => setTimeout(r, left + 250));
  }
}

async function signUp(page: Page, name: string, email: string) {
  const res = await page.request.post("/v1/auth/sign-up/email", { headers, data: { name, email, password: PASSWORD } });
  expect(res.ok(), `sign-up ${email}: ${res.status()}`).toBe(true);
  await page.context().clearCookies();
}

async function grant(page: Page, email: string, role: string) {
  const res = await page.request.post("/v1/test/admin/grant", { headers, data: { email, role } });
  expect(res.ok(), `grant ${email}: ${res.status()}`).toBe(true);
}

async function logInForm(page: Page, email: string) {
  await page.goto("/login?next=/admin");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("textbox", { name: "Password" }).fill(PASSWORD);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
}

const go = (page: Page, name: string) => page.getByRole("navigation", { name: "Admin pages" }).getByRole("link", { name, exact: true }).click();

test("admin: grant → two-step setup → log in with the code → overview → users → a role change with a reason → the audit row", async ({ page }) => {
  test.setTimeout(180_000);
  await resetTestKnobs(page.request);
  const adminEmail = uniqueEmail("admin");
  const otherEmail = uniqueEmail("support");
  await signUp(page, "Avery Admin", adminEmail);
  await signUp(page, "Sam Support", otherEmail);

  // not staff (signed out here): the same 404 as an unknown endpoint
  const anon = await page.request.get("/v1/admin/me", { headers });
  expect(anon.status()).toBe(404);

  await grant(page, adminEmail, "super_admin");
  await grant(page, otherEmail, "support");

  // first login: the admin area sends staff to set up two-step login before anything else
  await logInForm(page, adminEmail);
  await expect(page.getByRole("heading", { name: "Set up two-step login" })).toBeVisible({ timeout: 30_000 });
  expect((await page.request.get("/v1/admin/overview", { headers })).status()).toBe(403);
  await page.getByLabel("Your password").fill(PASSWORD);
  await page.getByRole("button", { name: "Start setup" }).click();
  await expect(page.getByRole("img", { name: "QR code for your authenticator app" })).toBeVisible();
  const secret = ((await page.getByTestId("totp-secret").textContent()) ?? "").replace(/\s/g, "");
  expect(secret.length).toBeGreaterThanOrEqual(16);
  await expect(page.getByTestId("backup-codes").getByRole("listitem")).toHaveCount(10);
  const first = await nextCode(secret);
  await page.getByLabel(/Code from the app/).fill(first.code);
  await page.getByLabel("I saved my backup codes").check();
  await page.getByRole("button", { name: "Turn on two-step login" }).click();
  await expect(page.getByRole("heading", { name: "Overview", level: 1 })).toBeVisible({ timeout: 30_000 });

  // log out, log in again: the password, then the code step
  await page.getByRole("complementary", { name: "Admin" }).getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login/, { timeout: 30_000 });
  await logInForm(page, adminEmail);
  const step = page.getByTestId("two-step");
  await expect(step).toBeVisible({ timeout: 30_000 });
  const second = await nextCode(secret, first.window);
  await step.getByLabel("Code").fill(second.code);
  await step.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/admin$/, { timeout: 30_000 });
  await expect(page.getByTestId("tile-signups")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("img", { name: /New sign-ups per day/ })).toBeVisible();

  // users: search finds the new account
  await go(page, "Users");
  await page.getByRole("searchbox", { name: "Search users" }).fill(otherEmail);
  await page.getByRole("searchbox", { name: "Search users" }).press("Enter");
  const users = page.getByRole("region", { name: "Users" });
  await expect(users.getByRole("row")).toHaveCount(2);
  await expect(users).toContainText("Sam Support");
  await expect(users).toContainText("Support");

  // staff and roles: Sam moves from Support to Read-only, with a reason
  await go(page, "Staff and roles");
  await page.getByRole("button", { name: `Change ${otherEmail}'s role` }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("New role").selectOption({ label: "Read-only" });
  await dialog.getByLabel(/^Reason/).fill("E2E: moved to read-only");
  await dialog.getByRole("button", { name: "Change role", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("region", { name: "Staff" }).getByRole("row", { name: /Sam Support/ })).toContainText("Read-only");

  // the audit log: who, what and why
  await go(page, "Audit log");
  const row = page.getByRole("region", { name: "Admin audit log" }).getByRole("row").nth(1);
  await expect(row).toContainText("Changed a staff role");
  await expect(row).toContainText("E2E: moved to read-only");
  await expect(row).toContainText(adminEmail);
  await expect(row).toContainText(otherEmail);
});
