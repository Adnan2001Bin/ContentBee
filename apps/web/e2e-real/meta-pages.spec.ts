import { expect, test } from "@playwright/test";
import { OWNER, logIn } from "./helpers";

/* B8 on the real API: the pages Meta sends people to. The login return page only finishes a login this tab started;
   the data-deletion status page looks a confirmation code up on the API. (The connect round trip itself runs on the
   mock platform here, and against Meta in the live test: platforms-server `pnpm live`.) */

test("a login return that this tab didn't start connects nothing and points back to Connected accounts", async ({ page }) => {
  await logIn(page, OWNER);
  await page.goto("/app/oauth/facebook?code=AQB-from-elsewhere&state=not-ours");
  await expect(page.getByText("This login didn't start here")).toBeVisible();
  await page.getByRole("link", { name: "Go to Connected accounts" }).click();
  await expect(page).toHaveURL(/\/app\/accounts/);
});

test("the data-deletion status page: an unknown code and a malformed one", async ({ page }) => {
  await page.goto("/data-deletion?code=0123456789ABCDEF01");
  await expect(page.getByRole("heading", { name: "Data deletion request" })).toBeVisible();
  await expect(page.getByText("We don't know this confirmation code.")).toBeVisible();
  await page.goto("/data-deletion?code=nope");
  await expect(page.getByText("We don't know this confirmation code.")).toBeVisible();
});
