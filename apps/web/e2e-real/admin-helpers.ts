import { createHmac } from "node:crypto";
import { expect, type Page } from "@playwright/test";

/* Shared by the real-API admin e2e specs: staff accounts (the CLI's grant, through the e2e server's test route) and
   two-step login with real TOTP codes, computed from the key the setup screen shows. */

const ORIGIN = "http://localhost:3200";
export const PASSWORD = "admin e2e passphrase";
export const headers = { origin: ORIGIN, "x-cb-csrf": "1" };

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
export async function nextCode(secret: string, after = 0): Promise<{ code: string; window: number }> {
  for (;;) {
    const now = Date.now();
    const window = Math.floor(now / 30_000);
    const left = 30_000 - (now % 30_000);
    if (window > after && left > 4_000) return { code: totp(secret, now), window };
    await new Promise((r) => setTimeout(r, left + 250));
  }
}

export async function signUp(page: Page, name: string, email: string) {
  const res = await page.request.post("/v1/auth/sign-up/email", { headers, data: { name, email, password: PASSWORD } });
  expect(res.ok(), `sign-up ${email}: ${res.status()}`).toBe(true);
  await page.context().clearCookies();
}

export async function grant(page: Page, email: string, role: string) {
  const res = await page.request.post("/v1/test/admin/grant", { headers, data: { email, role } });
  expect(res.ok(), `grant ${email}: ${res.status()}`).toBe(true);
}

export async function logInForm(page: Page, email: string) {
  await page.goto("/login?next=/admin");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("textbox", { name: "Password" }).fill(PASSWORD);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
}

/** The two-step setup screen, up to the Overview. Returns the key and the window of the code it used. */
export async function setUpTwoStep(page: Page): Promise<{ secret: string; window: number }> {
  await expect(page.getByRole("heading", { name: "Set up two-step login" })).toBeVisible({ timeout: 30_000 });
  await page.getByLabel("Your password").fill(PASSWORD);
  await page.getByRole("button", { name: "Start setup" }).click();
  await expect(page.getByRole("img", { name: "QR code for your authenticator app" })).toBeVisible();
  const secret = ((await page.getByTestId("totp-secret").textContent()) ?? "").replace(/\s/g, "");
  expect(secret.length).toBeGreaterThanOrEqual(16);
  await expect(page.getByTestId("backup-codes").getByRole("listitem")).toHaveCount(10);
  const { code, window } = await nextCode(secret);
  await page.getByLabel(/Code from the app/).fill(code);
  await page.getByLabel("I saved my backup codes").check();
  await page.getByRole("button", { name: "Turn on two-step login" }).click();
  await expect(page.getByRole("heading", { name: "Overview", level: 1 })).toBeVisible({ timeout: 30_000 });
  return { secret, window };
}

export const go = (page: Page, name: string) => page.getByRole("navigation", { name: "Admin pages" }).getByRole("link", { name, exact: true }).click();

/** The reason every change needs, then the dialog's button. */
export async function withReason(page: Page, reason: string, action: string) {
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/^Reason/).fill(reason);
  await dialog.getByRole("button", { name: action, exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
}
