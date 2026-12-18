import { expect, test, type Page } from "@playwright/test";
import { EDITOR, OWNER, apiCall, logIn, reelInReview } from "./helpers";

/* B9 on the real API: linking a chat with the code from the Telegram page, then approve, reject with a reason and a
   typed edit through the bot's buttons (sent to the real webhook, as Telegram would); the app shows each change.
   The bot API is a fake in the e2e server (apps/api/src/testing/e2e-server.ts); the demo's owner and approver are
   linked already (chats 100000001 and 100000002). */

const SECRET = "e2e-telegram-webhook-secret-0123456789";
const OWNER_CHAT = 100000001;
const APPROVER_CHAT = 100000002;
let update = 5_000_000;

type Sent = { messageId: number; text: string; buttons?: { text: string; callback_data?: string }[][] };

/** Posts an update the way Telegram does. (A6 fix) The webhook answers at once and the `telegram` queue's worker runs
 *  the update: this waits until it is done, so the test reads the bot's answer. */
async function webhook(page: Page, body: object) {
  const id = update++;
  const started = Date.now();
  const res = await page.request.post("/v1/webhooks/telegram", { headers: { "x-telegram-bot-api-secret-token": SECRET }, data: { update_id: id, ...body } });
  expect(res.ok()).toBe(true);
  expect(Date.now() - started, "the webhook answers before the work is done").toBeLessThan(3_000);
  await expect.poll(async () => ((await (await page.request.get(`/v1/test/telegram/update?id=${id}`)).json()) as { state: string }).state, { timeout: 20_000 }).toBe("done");
}
const say = (page: Page, chat: number, text: string) => webhook(page, { message: { message_id: update, chat: { id: chat, type: "private" }, from: { id: chat }, text } });
const labels = (m: Sent | undefined) => (m?.buttons ?? []).flat().map((b) => b.text);
const sent = async (page: Page, chat: number) => (await (await page.request.get(`/v1/test/telegram/sent?chat=${chat}`)).json()) as Sent[];

/** Taps the button with this label in the newest message (to the chat) that has it, and mentions `about`. */
async function tap(page: Page, chat: number, label: string, about?: string) {
  const msgs = (await sent(page, chat)).reverse();
  for (const m of msgs) {
    if (about && !m.text.includes(about)) continue;
    const b = m.buttons?.flat().find((x) => x.text === label && x.callback_data);
    if (b) return webhook(page, { callback_query: { id: `cb${update}`, from: { id: chat }, message: { message_id: m.messageId, chat: { id: chat, type: "private" } }, data: b.callback_data } });
  }
  throw new Error(`no "${label}" button in chat ${chat}${about ? ` for "${about}"` : ""}. Last messages: ${JSON.stringify(msgs.slice(0, 3).map((m) => m.text.slice(0, 80)))}`);
}

/** A new post sent for approval (the studio's own calls), so the test doesn't depend on the demo's waiting posts. */
async function reviewPost(page: Page, title: string, caption: string) {
  const id = await submitForReview(page, title, caption);
  // (A7) The approval preview goes out once the post's image is ready, a moment after submit: wait for it,
  // so it is not taken for the bot's reply to the next message.
  for (const chat of [OWNER_CHAT, APPROVER_CHAT]) {
    await expect.poll(async () => (await sent(page, chat)).some((m) => m.text.includes(title)), { timeout: 20_000 }).toBe(true);
  }
  return id;
}
async function submitForReview(page: Page, title: string, caption: string) {
  return page.evaluate(
    async ([title, caption]) => {
      const s = await (await fetch("/v1/session", { headers: { "x-cb-csrf": "1" } })).json();
      const h = { "x-cb-csrf": "1", "x-workspace": s.workspace.id, "content-type": "application/json" };
      const made = await (await fetch("/v1/posts", { method: "POST", headers: h, body: JSON.stringify({ start: "blank" }) })).json();
      const ws = await (await fetch("/v1/workspace", { headers: h })).json();
      const lang = ws.languages.default;
      const v = { captions: { [lang]: caption }, hashtags: [], ratio: "4:5" };
      const draft = { title, platforms: ["facebook", "instagram"], versions: { facebook: v, instagram: v }, scheduledAt: made.scheduledAt };
      await fetch(`/v1/posts/${made.id}`, { method: "PUT", headers: h, body: JSON.stringify(draft) });
      const out = await fetch(`/v1/posts/${made.id}/submit`, { method: "POST", headers: h, body: JSON.stringify(draft) });
      if (!out.ok) throw new Error(await out.text());
      return made.id as string;
    },
    [title, caption],
  );
}
const postOf = (page: Page, id: string) =>
  page.evaluate(async (id) => {
    const s = await (await fetch("/v1/session", { headers: { "x-cb-csrf": "1" } })).json();
    return (await (await fetch(`/v1/posts/${id}`, { headers: { "x-cb-csrf": "1", "x-workspace": s.workspace.id } })).json()) as { status: string; note?: string; captions: Record<string, string> };
  }, id);

test("link a chat with the code on the Telegram page, then a test message", async ({ page }) => {
  await logIn(page, EDITOR);
  await page.goto("/app/telegram");
  await expect(page.getByText("Not linked yet")).toBeVisible();
  await expect(page.getByText("@ContentBeeE2eBot").first()).toBeVisible();
  const code = page.getByTestId("telegram-code");
  await expect(code).toHaveText(/^BEE-[A-Z0-9]{6}$/);
  await expect(page.getByRole("link", { name: "Open Telegram" })).toHaveAttribute("href", /^https:\/\/t\.me\/ContentBeeE2eBot\?start=BEE-/);
  await say(page, 990001, `/start ${await code.textContent()}`);
  // the page notices by itself
  await expect(page.getByRole("button", { name: "Send me a test message" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("log", { name: "Chat" })).toContainText("Linked to");
  await page.getByRole("button", { name: "Send me a test message" }).click();
  await expect(page.getByRole("log", { name: "Chat" })).toContainText("This is a test from ContentBee");
  expect((await sent(page, 990001)).at(-1)?.text).toMatch(/This is a test from ContentBee/);
});

test("approve and reject from Telegram: the app shows both", async ({ page }) => {
  await logIn(page, OWNER);
  const a = await reviewPost(page, "Telegram approve check", "Light linen for warm days.");
  const r = await reviewPost(page, "Telegram reject check", "Linen in three new colours.");
  await tap(page, APPROVER_CHAT, "✅ Approve", "Telegram approve check");
  await tap(page, APPROVER_CHAT, "❌ Reject", "Telegram reject check");
  await tap(page, APPROVER_CHAT, "• Tone");
  // a second tap on the same button changes nothing
  await tap(page, APPROVER_CHAT, "✅ Approve", "Telegram approve check");
  expect((await postOf(page, a)).status).toBe("scheduled");
  expect(await postOf(page, r)).toMatchObject({ status: "draft", note: "Tone" });

  await page.goto("/app/approvals");
  await page.getByRole("radio", { name: "Approved" }).click();
  await expect(page.getByRole("list", { name: "Posts" })).toContainText("Telegram approve check");
  await page.getByRole("radio", { name: /Changes/ }).click();
  await expect(page.getByRole("list", { name: "Posts" })).toContainText("Telegram reject check");
  // the owner's Telegram page lists what changed, by whom and through Telegram
  await page.goto("/app/telegram");
  const log = page.getByRole("list", { name: "Activity" });
  await expect(log).toContainText("Approved “Telegram approve check”");
  await expect(log).toContainText("via Telegram");
});

test("edit from Telegram: a typed change saves a new caption the studio shows", async ({ page }) => {
  await logIn(page, OWNER);
  const long = "Light linen for warm days. Soft, breathable and made to last all summer long, in five colours.";
  const id = await reviewPost(page, "Telegram edit check", long);
  await tap(page, OWNER_CHAT, "✏️ Edit", "Telegram edit check");
  await say(page, OWNER_CHAT, "make it shorter");
  const caption = async () => Object.values((await postOf(page, id)).captions)[0];
  await expect.poll(caption).not.toBe(long);
  const now = await caption();
  expect(now.length).toBeLessThan(long.length);
  await page.goto("/app/telegram");
  await expect(page.getByRole("log", { name: "Chat" })).toContainText("make it shorter");
  await page.goto(`/app/studio/${id}`);
  await expect(page.getByText(now).first()).toBeVisible();
});

test("(A8 re-test 2) Telegram: 🎬 New video, then Keep the current one: the post keeps its reel in the app", async ({ page }) => {
  test.setTimeout(180_000);
  await logIn(page, OWNER);
  const title = "Telegram reel keep check";
  const { id, mediaId } = await reelInReview(page, title);
  try {
    await expect.poll(async () => (await sent(page, OWNER_CHAT)).some((m) => m.text.includes(title) && (m.buttons ?? []).flat().some((b) => b.text === "🎬 New video")), { timeout: 30_000 }).toBe(true);
    await tap(page, OWNER_CHAT, "🎬 New video", title);
    // the new video comes to the chat with Use / Keep; the post keeps its video meanwhile
    await expect.poll(async () => (await sent(page, OWNER_CHAT)).some((m) => m.text.includes(`New video ready for “${title}”`)), { timeout: 60_000 }).toBe(true);
    expect((await apiCall(page, "GET", `/v1/posts/${id}`)).body).toMatchObject({ video: { mediaId }, newVideo: { mediaId: expect.any(String) } });
    await tap(page, OWNER_CHAT, "↩️ Keep the current one", title);
    const kept = (await sent(page, OWNER_CHAT)).at(-1);
    expect(kept?.text).toMatch(/keeps its current video/);
    // (A8 re-test 3) the post still waits: Approve / Reject (and another try) are on the reply
    expect(labels(kept)).toEqual(["✅ Approve", "❌ Reject", "🎬 New video"]);
    const after = (await apiCall(page, "GET", `/v1/posts/${id}`)).body as { video: { mediaId: string }; newVideo?: unknown };
    expect(after.video.mediaId).toBe(mediaId);
    expect(after.newVideo ?? null).toBeNull();
    // the app shows the same reel (the editor and approvals), with nothing waiting
    await page.goto(`/app/studio/${id}`);
    await expect(page.getByTestId("post-video").first()).toHaveAttribute("src", new RegExp(mediaId));
    await expect(page.getByTestId("new-video-ready")).toHaveCount(0);
    await page.goto("/app/approvals");
    await page.getByRole("list", { name: "Posts" }).getByRole("button", { name: new RegExp(title) }).click();
    await expect(page.getByRole("region", { name: "Post details" }).locator('video[aria-label$=" reel"]').first()).toHaveAttribute("src", new RegExp(mediaId));
  } finally {
    await apiCall(page, "DELETE", `/v1/posts/${id}`);
  }
});

test("(A8 re-test 3) Telegram: 🎬 New video, then Use it: Approve / Reject stay at hand while it is made and after, and approving works", async ({ page }) => {
  test.setTimeout(180_000);
  await logIn(page, OWNER);
  const title = "Telegram reel use check";
  const { id, mediaId } = await reelInReview(page, title);
  try {
    await expect.poll(async () => (await sent(page, OWNER_CHAT)).some((m) => m.text.includes(title) && labels(m).includes("🎬 New video")), { timeout: 30_000 }).toBe(true);
    await tap(page, OWNER_CHAT, "🎬 New video", title);
    // while the new video is made, the reply carries Approve / Reject (the preview's buttons were used by the tap)
    const making = (await sent(page, OWNER_CHAT)).findLast((m) => /Making a new video/.test(m.text));
    expect(making?.text).toMatch(/Making a new video/);
    expect(labels(making)).toEqual(["✅ Approve", "❌ Reject"]);
    await expect.poll(async () => (await sent(page, OWNER_CHAT)).some((m) => m.text.includes(`New video ready for “${title}”`)), { timeout: 60_000 }).toBe(true);
    await tap(page, OWNER_CHAT, "✅ Use the new video", title);
    const used = (await sent(page, OWNER_CHAT)).at(-1);
    expect(used?.text).toMatch(new RegExp(`The new video is on “${title}” now`));
    expect(labels(used)).toEqual(["✅ Approve", "❌ Reject", "🎬 New video"]);
    const swapped = (await apiCall(page, "GET", `/v1/posts/${id}`)).body as { video: { mediaId: string }; status: string };
    expect(swapped.video.mediaId).not.toBe(mediaId);
    // approve from that reply: the post is approved with the new video
    await tap(page, OWNER_CHAT, "✅ Approve", title);
    expect((await postOf(page, id)).status).toBe("scheduled");
    await page.goto("/app/approvals");
    await page.getByRole("radio", { name: "Approved" }).click();
    await expect(page.getByRole("list", { name: "Posts" })).toContainText(title);
  } finally {
    await apiCall(page, "DELETE", `/v1/posts/${id}`);
  }
});

/* A6: normal messages go to the chat agent (the e2e server's FakeLlm stands in for the model), which picks one action
   among the member's tools; code checks it and acts through the same services. */
test.describe("talking to ContentBee (A6)", () => {
  test.beforeEach(async ({ page }) => {
    await page.request.post("/v1/test/telegram/reset-limits");
  });

  test("'post it tomorrow at 9 pm' moves the post the owner looks at; the app shows the new time and the message", async ({ page }) => {
    await logIn(page, OWNER);
    const id = await reviewPost(page, "Telegram chat move check", "Light linen for warm days.");
    await say(page, OWNER_CHAT, "post it tomorrow at 9 pm");
    await expect.poll(async () => ((await postOf(page, id)) as unknown as { scheduledAt: string }).scheduledAt).toMatch(/T21:00$/);
    expect((await sent(page, OWNER_CHAT)).at(-1)?.text).toMatch(/Moved “Telegram chat move check”/);
    await page.goto("/app/telegram");
    await expect(page.getByRole("log", { name: "Chat" })).toContainText("post it tomorrow at 9 pm");
  });

  test("an approver can't change a post by message; approving stays a button; automation goes to the app", async ({ page }) => {
    await logIn(page, OWNER);
    const long = "Light linen for warm days. Soft and breathable.";
    const id = await reviewPost(page, "Telegram chat role check", long);
    await say(page, APPROVER_CHAT, "make it shorter");
    expect((await sent(page, APPROVER_CHAT)).at(-1)?.text).toMatch(/As an Approver you can't/);
    expect(Object.values((await postOf(page, id)).captions)[0]).toBe(long);
    await say(page, APPROVER_CHAT, "approve it");
    const last = (await sent(page, APPROVER_CHAT)).at(-1)!;
    expect(last.buttons?.flat().map((b) => b.text)).toContain("✅ Approve");
    expect((await postOf(page, id)).status).toBe("review");
    await say(page, APPROVER_CHAT, "pause autopilot please");
    expect((await sent(page, APPROVER_CHAT)).at(-1)?.text).toMatch(/stay in the app[\s\S]*\/app\/automation/);
  });

  test("why a post was planned: an honest answer from what was stored", async ({ page }) => {
    await logIn(page, OWNER);
    await reviewPost(page, "Telegram chat why check", "Light linen for warm days.");
    await say(page, OWNER_CHAT, "why this post?");
    expect((await sent(page, OWNER_CHAT)).at(-1)?.text).toMatch(/“Telegram chat why check”[\s\S]*no saved reason/);
  });
});
