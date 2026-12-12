import { expect, test } from "@playwright/test";
import { OWNER, logIn } from "./helpers";

/* Desktop and phone: log in on the real API and the dashboard loads with the real workspace. */
test("log in and see the dashboard", async ({ page }) => {
  await logIn(page, OWNER);
  await expect(page.getByRole("heading", { level: 1, name: /, Nadia$/ })).toBeVisible();
});
