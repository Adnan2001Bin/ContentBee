import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/* F13 QA: every page at 1440 / 768 / 390 — no serious axe problems, nothing wider than the screen,
   and a screenshot per width in test-results/responsive for the responsive review. (BR1) The dark theme has colours of its
   own, so every page is checked in it once too. */

const PAGES: [string, string][] = [
  ["landing", "/"],
  ["pricing", "/pricing"],
  ["login", "/login"],
  ["signup", "/signup"],
  ["onboarding", "/onboarding"],
  ["onboarding-voice", "/onboarding?step=2"],
  ["home", "/app"],
  ["brand", "/app/brand"],
  ["brand-kit", "/app/brand?tab=kit"],
  ["brand-products", "/app/brand?tab=products"],
  ["research", "/app/research"],
  ["calendar", "/app/calendar"],
  ["campaigns", "/app/campaigns"],
  ["campaign", "/app/campaigns/mothers"],
  ["studio", "/app/studio/c08"],
  ["approvals", "/app/approvals"],
  ["telegram", "/app/telegram"],
  ["automation", "/app/automation"],
  ["accounts", "/app/accounts"],
  ["queue", "/app/queue"],
  ["analytics", "/app/analytics"],
  ["settings", "/app/settings"],
  ["billing", "/app/billing"],
  ["clients", "/app/clients"],
];
const WIDTHS = [1440, 768, 390];

async function settle(page: Page) {
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(page.locator("[aria-busy=true]")).toHaveCount(0, { timeout: 15_000 });
  await page.waitForTimeout(400);
}

async function serious(page: Page) {
  const res = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  return res.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(", ")}`);
}

test.describe("every page, every width", () => {
  test.skip(({ isMobile }) => isMobile, "runs the widths itself in the desktop project");

  for (const [name, url] of PAGES) {
    test(`${name} (${url})`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      for (const w of WIDTHS) {
        await page.setViewportSize({ width: w, height: w === 390 ? 844 : 900 });
        await page.goto(url);
        await settle(page);
        const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(over, `${url} at ${w}px is ${over}px wider than the screen`).toBeLessThanOrEqual(0);
        expect(await serious(page), `${url} at ${w}px`).toEqual([]);
        await page.screenshot({ path: `test-results/responsive/${name}-${w}.png`, fullPage: false });
      }
    });
  }
});

test.describe("every page, in the dark theme", () => {
  test.skip(({ isMobile }) => isMobile, "the colours are the same at every width");

  for (const [name, url] of PAGES) {
    test(`${name} (${url})`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.addInitScript(() => localStorage.setItem("theme", "dark"));
      await page.goto(url);
      await settle(page);
      await expect(page.locator("html")).toHaveClass(/dark/);
      expect(await serious(page), `${url} in the dark theme`).toEqual([]);
    });
  }
});
