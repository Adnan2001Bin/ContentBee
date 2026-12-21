import { expect, test, type Page } from "@playwright/test";
import { OWNER, logIn, resetTestKnobs } from "./helpers";

/* (AWP) The automatic weekly plan on the real API: the test clock moves to a Monday (the demo region's week start) at
   06:00, the worker's weekly tick runs (POST /v1/test/weekly: the research, then next week's plan), and next week shows
   ContentBee's idea posts marked "Planned by ContentBee", the audit log says so, the owner's Telegram chat (the fake Bot
   API) has the summary with a link to that week, and a second tick adds nothing. The setting is on the Automation page.
   This file runs last (the moved clock lets the publishing engine send the posts that became due); it puts the clock
   back and removes the posts it made. The e2e server's AI is FakeLlm: nothing is spent. */

const WEEK_START = "2026-05-04T06:00"; // a Monday in the demo's zone, a month after the demo's "now" (no other test plans there)
const NEXT = "2026-05-11";
const OWNER_CHAT = 100000001;

const knob = (page: Page, path: string, data: unknown = {}) => page.request.post(path, { data, headers: { "x-cb-csrf": "1", origin: "http://localhost:3200" }, timeout: 60_000 });

test.afterEach(async ({ request }) => resetTestKnobs(request));

test("after the weekly research ContentBee plans next week by itself, once, with a Telegram summary", async ({ page }) => {
  test.setTimeout(120_000);
  await logIn(page, OWNER);
  // the setting is on (the default), with the note naming the week-start day
  await page.goto("/app/automation");
  await expect(page.getByRole("switch", { name: "Plan next week automatically" })).toBeChecked();
  await expect(page.getByText(/Every Monday, after the weekly research/)).toBeVisible();

  const made: string[] = [];
  try {
    expect((await knob(page, "/v1/test/clock", { wall: WEEK_START })).ok()).toBe(true);
    // the owner visits at the new time (the weekly research skips a workspace nobody visited for 14 days)
    expect((await page.request.get("/v1/session")).ok()).toBe(true);
    const tick = await knob(page, "/v1/test/weekly");
    expect(tick.ok(), await tick.text()).toBe(true);

    // next week's posts: ideas made by ContentBee
    const posts = await page.evaluate(async (from) => {
      const s = await (await fetch("/v1/session", { headers: { "x-cb-csrf": "1" } })).json();
      const list: { id: string; scheduledAt: string; status: string; plan?: { auto?: boolean } | null; platforms: string[] }[] = await (await fetch("/v1/posts", { headers: { "x-cb-csrf": "1", "x-workspace": s.workspace.id } })).json();
      return list.filter((p) => p.scheduledAt >= from && p.scheduledAt < "2026-05-18");
    }, NEXT);
    const auto = posts.filter((p) => p.plan?.auto);
    made.push(...auto.map((p) => p.id));
    expect(auto.length).toBeGreaterThan(0);
    expect(auto.every((p) => p.status === "idea")).toBe(true);

    // the calendar shows them as ContentBee's
    await page.goto(`/app/calendar?date=${NEXT}`);
    await page.getByRole("radio", { name: "List" }).click();
    await expect(page.getByText("Planned by ContentBee").first()).toBeVisible();
    await page.getByText("Planned by ContentBee").first().click();
    await expect(page.getByRole("dialog").getByText(/Planned by ContentBee/)).toBeVisible();
    await page.keyboard.press("Escape");

    // the audit log says ContentBee planned it, automatically
    await page.goto("/app/settings?tab=audit");
    await expect(page.getByRole("table", { name: "Audit log" })).toContainText(`Planned by ContentBee automatically after the weekly research: ${auto.length} post`);

    // the owner's Telegram chat: one summary with each platform's count and a link to that week
    const sent = (await (await page.request.get(`/v1/test/telegram/sent?chat=${OWNER_CHAT}`)).json()) as { text: string; buttons?: unknown }[];
    const summary = sent.filter((m) => m.text.includes("Next week is planned"));
    expect(summary).toHaveLength(1);
    expect(summary[0].text).toMatch(new RegExp(`Next week is planned: ${auto.length} posts? \\((\\d+ Facebook|\\d+ Instagram)(, \\d+ Instagram)?\\)`));
    expect(JSON.stringify(summary[0])).toContain(`/app/calendar?date=${NEXT}`);

    // a second tick the same week adds nothing
    expect((await knob(page, "/v1/test/weekly")).ok()).toBe(true);
    const again = (await (await page.request.get(`/v1/test/telegram/sent?chat=${OWNER_CHAT}`)).json()) as { text: string }[];
    expect(again.filter((m) => m.text.includes("Next week is planned"))).toHaveLength(1);
    const after = await page.evaluate(async (from) => {
      const s = await (await fetch("/v1/session", { headers: { "x-cb-csrf": "1" } })).json();
      const list: { scheduledAt: string; plan?: { auto?: boolean } | null }[] = await (await fetch("/v1/posts", { headers: { "x-cb-csrf": "1", "x-workspace": s.workspace.id } })).json();
      return list.filter((p) => p.scheduledAt >= from && p.scheduledAt < "2026-05-18" && p.plan?.auto).length;
    }, NEXT);
    expect(after).toBe(auto.length);
  } finally {
    // leave the database as it was found: the clock back to the demo's "now", ContentBee's posts removed
    await knob(page, "/v1/test/clock", { reset: true });
    await page.evaluate(async (ids) => {
      const s = await (await fetch("/v1/session", { headers: { "x-cb-csrf": "1" } })).json();
      for (const id of ids) await fetch(`/v1/posts/${id}`, { method: "DELETE", headers: { "x-cb-csrf": "1", "x-workspace": s.workspace.id } });
    }, made);
  }
});
