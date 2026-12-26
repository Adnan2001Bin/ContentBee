import { expect, test } from "@playwright/test";
import { FakeExtension } from "../../api/src/testing/fake-extension";
import { OWNER, apiCall, logIn } from "./helpers";

/* (X1) The browser route on the real API with a fake extension over a real WebSocket to the e2e API (port 4100):
   the owner accepts the notice, shows a code in the app, the "extension" pairs with it and connects, the app shows the
   browser online with the Pages it found, then the owner disconnects it (the extension is told) and the route goes
   back to the official connection (the demo workspace is shared with the other specs). */
const API = `http://127.0.0.1:${process.env.E2E_API_PORT ?? 4100}`;

test("pair a browser with a code, see it online with its Pages, disconnect it", async ({ page }) => {
  const ext = new FakeExtension({ api: API, name: "Brave on the e2e desk", browser: "brave", heartbeatMs: 2_000 });
  ext.handlers.listAccounts = () => ({ data: { accounts: [{ platform: "facebook", id: "998877", name: "E2E Test Page", handle: "", avatarUrl: null }], loggedIn: { facebook: true, instagram: false } } });
  await logIn(page, OWNER);
  try {
    await page.goto("/app/accounts");
    const route = page.getByRole("region", { name: "How TrendBerry posts" });
    await route.getByRole("radio", { name: "Your browser (TrendBerry extension)" }).click();
    const notice = page.getByRole("dialog", { name: "Before you post from your browser" });
    if (await notice.isVisible().catch(() => false)) {
      await notice.getByLabel("I understand the risks and want TrendBerry to post from my browser.").check();
      await notice.getByRole("button", { name: "Post from my browser" }).click();
    }
    await route.getByRole("button", { name: "Show a pairing code" }).click();
    const code = (await route.getByTestId("pair-code").textContent())!.trim();
    expect(code).toMatch(/^TB-[A-Z2-9]{4}-[A-Z2-9]{4}$/);

    const paired = await ext.pair(code);
    expect(paired.status, JSON.stringify(paired.body)).toBe(200);
    expect(await ext.connect()).toBeTruthy();
    const list = route.getByRole("list", { name: "Connected browsers" });
    await expect(list.getByText("Brave on the e2e desk")).toBeVisible({ timeout: 20_000 });
    await expect(list.getByText("Browser online").first()).toBeVisible();
    await page.reload();
    await expect(route.getByRole("group", { name: "Facebook" }).getByText("E2E Test Page")).toBeVisible({ timeout: 20_000 });

    // a used code doesn't work again
    expect((await new FakeExtension({ api: API }).pair(code)).status).toBe(422);

    await route.getByRole("button", { name: "Disconnect this browser: Brave on the e2e desk" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Disconnect this browser" }).click();
    await ext.next((m) => m.t === "revoked", 15_000);
    await expect(list.getByText("Brave on the e2e desk")).toBeHidden();
  } finally {
    ext.close();
    await apiCall(page, "POST", "/v1/browser/route", { route: null });
  }
});
