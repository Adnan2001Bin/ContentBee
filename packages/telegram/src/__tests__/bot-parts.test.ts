/* B9 unit tests: the keyboard by role, callback data, links in text vs buttons, quiet hours, the report hour, and the
   Bot API client (token in the url only, 429 retried once, 403 = blocked, long texts cut, photos as multipart).
   (LI1) A preview's texts give way before its lines do. */
import { describe, expect, it, vi } from "vitest";
import { APPROVE_BUTTONS } from "@contentbee/shared/rules/telegram";
import { HttpBotClient, TelegramError } from "../client";
import { inQuietHours, platformNames } from "../bot";
import { CAPTION_MAX, TEXT_MAX } from "../client";
import { callbackData, cutAtWord, keyboard, mayUse, parseCallback, previewMessage, textWithLink } from "../render";
import { reportTime, waitingText } from "../reports";

const ID = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
const labels = (rows: ReturnType<typeof keyboard>) => rows.map((r) => r.map((b) => b.text));

describe("keyboard", () => {
  it("shows each role only the buttons it may use, keeping the stored index", () => {
    expect(labels(keyboard(ID, APPROVE_BUTTONS, "owner"))).toEqual([["✅ Approve"], ["✏️ Edit", "❌ Reject"], ["🖼 New image", "🕒 Change time"]]);
    const approver = keyboard(ID, APPROVE_BUTTONS, "approver");
    expect(labels(approver)).toEqual([["✅ Approve"], ["❌ Reject"]]);
    expect(approver[1][0]).toEqual({ text: "❌ Reject", callback_data: `${ID}:2` });
    expect(keyboard(ID, APPROVE_BUTTONS, "viewer")).toEqual([]);
    expect(labels(keyboard(ID, APPROVE_BUTTONS, "editor"))).toEqual([["✏️ Edit", "🖼 New image"], ["🕒 Change time"]]);
  });

  it("puts long labels one per row and links as url buttons only on https", () => {
    const b = [{ label: "⭐ Tomorrow 13:00 (best)", action: "time" as const, value: "x" }, { label: "Tomorrow 20:30", action: "time" as const, value: "y" }];
    expect(labels(keyboard(ID, b, "editor"))).toEqual([["⭐ Tomorrow 13:00 (best)"], ["Tomorrow 20:30"]]);
    const link = { href: "/app/accounts", label: "Reconnect" };
    expect(keyboard(ID, [], "owner", link, "https://app.example").at(-1)).toEqual([{ text: "🔗 Reconnect", url: "https://app.example/app/accounts" }]);
    expect(keyboard(ID, [], "owner", link, "http://localhost:3000")).toEqual([]);
    expect(textWithLink("Login ended.", link, "http://localhost:3000")).toBe("Login ended.\n\nReconnect: http://localhost:3000/app/accounts");
    expect(textWithLink("Login ended.", link, "https://app.example")).toBe("Login ended.");
  });

  it("callback data fits Telegram's 64 bytes and rejects anything else", () => {
    const d = callbackData(ID, 12);
    expect(Buffer.byteLength(d)).toBeLessThanOrEqual(64);
    expect(parseCallback(d)).toEqual({ messageId: ID, index: 12 });
    for (const bad of [undefined, "", "approve", `${ID}:`, `${ID}:123`, `x${ID}:1`, `${ID}:1;drop`]) expect(parseCallback(bad)).toBeNull();
  });

  it("role checks follow the app's permissions", () => {
    expect(mayUse("approver", "approve")).toBe(true);
    expect(mayUse("approver", "edit")).toBe(false);
    expect(mayUse("editor", "approve")).toBe(false);
    expect(mayUse("editor", "retry")).toBe(false);
    expect(mayUse("owner", "retry")).toBe(true);
    expect(mayUse("viewer", "open")).toBe(true);
    expect(mayUse("viewer", "reject")).toBe(false);
  });
});

describe("a preview (LI1)", () => {
  const LINES = "New post for A, B, and C · Tue, 18:00 · Quality 92/100\n⚠️ A person must look at this one.";
  const MORE = "The texts are too long to show here.";
  const long = "One plain sentence about planning the week together. ".repeat(40).trim();

  it("shows the title, the text, the other platform's own text and the lines about the post", () => {
    const m = previewMessage({ title: "Team plan", texts: [{ text: "Short text." }, { label: "The text for C:", text: "Its own, longer text." }], lines: LINES, more: MORE, max: CAPTION_MAX });
    expect(m).toEqual({ cut: false, text: `📝 Team plan\n\nShort text.\n\nThe text for C:\nIts own, longer text.\n\n${LINES}` });
    // no caption yet: no empty lines for it
    expect(previewMessage({ title: "Team plan", texts: [{ text: "" }], lines: LINES, more: MORE, max: CAPTION_MAX }).text).toBe(`📝 Team plan\n\n${LINES}`);
  });

  it("texts that don't fit are cut at a word, the longest first; the lines stay whole, and it says so", () => {
    const short = "Short text for the usual platforms.";
    for (const max of [CAPTION_MAX, TEXT_MAX - 200]) {
      const own = long + "\n\n" + long + "\n\n" + long;
      const { text, cut } = previewMessage({ title: "Team plan", texts: [{ text: short }, { label: "The text for C:", text: own }], lines: LINES, more: MORE, max });
      expect(cut).toBe(true);
      expect(text.length).toBeLessThanOrEqual(max);
      expect(text.length).toBeGreaterThan(max - 60);
      expect(text.endsWith(`…\n\n${MORE}\n\n${LINES}`)).toBe(true);
      expect(text).toContain(`${short}\n\nThe text for C:\nOne plain sentence`);
      // cut between words
      expect(own.startsWith(text.split("The text for C:\n")[1].split("…")[0])).toBe(true);
      expect(text).toMatch(/[\p{L}.]…/u);
    }
    // two long texts share the room
    const two = previewMessage({ title: "T", texts: [{ text: long }, { label: "C:", text: long }], lines: LINES, more: MORE, max: CAPTION_MAX }).text;
    const [first, second] = [two.split("\n\nC:")[0].length, two.split("C:\n")[1].split("…")[0].length];
    expect(Math.abs(first - second)).toBeLessThan(40);
  });

  it("a text is cut at a word in any script, never inside a character", () => {
    expect(cutAtWord("Plan the week together", 100)).toBe("Plan the week together");
    expect(cutAtWord("Plan the week together", 16)).toBe("Plan the week…");
    const bangla = "সপ্তাহের কাজ একসাথে গুছিয়ে নিন";
    const cut = cutAtWord(bangla, 20);
    expect(bangla.startsWith(cut.slice(0, -1))).toBe(true);
    expect(bangla[cut.length - 1]).toBe(" ");
    // one long word, and emoji: no half character
    expect(cutAtWord("x".repeat(50), 10)).toBe(`${"x".repeat(9)}…`);
    expect(cutAtWord("🐝".repeat(20), 10)).toMatch(/^(🐝)+…$/u);
    expect(cutAtWord("abc", 1)).toBe("");
  });

  it("lists platforms as a sentence would", () => {
    expect(platformNames(["facebook"])).toBe("Facebook");
    expect(platformNames(["facebook", "instagram"])).toBe("Facebook and Instagram");
    expect(platformNames(["facebook", "instagram", "linkedin"])).toBe("Facebook, Instagram, and LinkedIn");
  });
});

describe("quiet hours and reports", () => {
  it("quiet hours, also across midnight", () => {
    expect(inQuietHours("23:00", { on: true, from: "22:00", to: "07:00" })).toBe(true);
    expect(inQuietHours("06:59", { on: true, from: "22:00", to: "07:00" })).toBe(true);
    expect(inQuietHours("07:00", { on: true, from: "22:00", to: "07:00" })).toBe(false);
    expect(inQuietHours("13:00", { on: true, from: "12:00", to: "14:00" })).toBe(true);
    expect(inQuietHours("23:00", { on: false, from: "22:00", to: "07:00" })).toBe(false);
  });

  it("the report hour comes from the automation rule's text", () => {
    expect(reportTime("Daily at 9:30 on Telegram")).toBe("09:30");
    expect(reportTime("Every evening")).toBe("21:00");
    expect(reportTime(null)).toBe("21:00");
    expect(reportTime("Off")).toBeNull();
  });
});

describe("HttpBotClient", () => {
  const TOKEN = "123456:test-token-for-unit-tests-only";
  const ok = (result: unknown) => new Response(JSON.stringify({ ok: true, result }), { status: 200 });
  const fail = (code: number, description: string, retry?: number) => new Response(JSON.stringify({ ok: false, error_code: code, description, parameters: retry ? { retry_after: retry } : undefined }), { status: code });

  it("sends JSON to the method url, cuts long text and maps the message id", async () => {
    const fetch = vi.fn(async (..._a: unknown[]) => ok({ message_id: 42 }));
    const c = new HttpBotClient(TOKEN, { fetch: fetch as unknown as typeof globalThis.fetch });
    expect(await c.send({ chatId: 7, text: "x".repeat(5000), buttons: [[{ text: "A", callback_data: `${ID}:0` }]], silent: true })).toEqual({ messageId: 42 });
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    const body = JSON.parse(String(init.body));
    expect(body.text).toHaveLength(4096);
    expect(body).toMatchObject({ chat_id: 7, disable_notification: true, reply_markup: { inline_keyboard: [[{ text: "A" }]] } });
  });

  it("sends a photo as multipart with a caption of at most 1,024 characters", async () => {
    const fetch = vi.fn(async (..._a: unknown[]) => ok({ message_id: 1 }));
    const c = new HttpBotClient(TOKEN, { fetch: fetch as unknown as typeof globalThis.fetch });
    await c.send({ chatId: 7, text: "y".repeat(2000), photo: { bytes: Buffer.from([1, 2, 3]), mime: "image/png", name: "p.png" } });
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/sendPhoto$/);
    const form = init.body as FormData;
    expect(String(form.get("caption"))).toHaveLength(1024);
    expect(form.get("photo")).toBeInstanceOf(Blob);
  });

  it("(A8) sends a video as multipart (streamable, with its size and length) and a video wins over a photo", async () => {
    const fetch = vi.fn(async (..._a: unknown[]) => ok({ message_id: 2 }));
    const c = new HttpBotClient(TOKEN, { fetch: fetch as unknown as typeof globalThis.fetch });
    await c.send({ chatId: 7, text: "Your video", video: { bytes: Buffer.from([0, 0, 0, 24]), mime: "video/mp4", name: "v.mp4", width: 1080, height: 1920, seconds: 15 }, photo: { bytes: Buffer.from([1]), mime: "image/jpeg", name: "c.jpg" } });
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/sendVideo$/);
    const form = init.body as FormData;
    expect(form.get("video")).toBeInstanceOf(Blob);
    expect(form.get("photo")).toBeNull();
    expect([form.get("supports_streaming"), form.get("width"), form.get("height"), form.get("duration")]).toEqual(["true", "1080", "1920", "15"]);
    expect(form.get("caption")).toBe("Your video");
  });

  it("retries a 429 once after retry_after; a 403 is 'blocked'", async () => {
    const sleep = vi.fn(async () => {});
    const fetch = vi.fn().mockResolvedValueOnce(fail(429, "Too Many Requests", 2)).mockResolvedValueOnce(ok({ message_id: 5 }));
    const c = new HttpBotClient(TOKEN, { fetch, sleep });
    expect(await c.send({ chatId: 1, text: "hi" })).toEqual({ messageId: 5 });
    expect(sleep).toHaveBeenCalledWith(2000);

    const blocked = new HttpBotClient(TOKEN, { fetch: vi.fn().mockResolvedValue(fail(403, "Forbidden: bot was blocked by the user")), sleep });
    const err = await blocked.send({ chatId: 1, text: "hi" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TelegramError);
    expect((err as TelegramError).blocked).toBe(true);
    expect((err as Error).message).not.toContain(TOKEN);
  });

  it("(A6 real-bot test) 'chat not found' and a deactivated account count as a chat that is gone; other 400s don't", () => {
    expect(new TelegramError(400, "Bad Request: chat not found").gone).toBe(true);
    expect(new TelegramError(403, "Forbidden: user is deactivated").gone).toBe(true);
    expect(new TelegramError(403, "Forbidden: bot was blocked by the user").gone).toBe(true);
    expect(new TelegramError(400, "Bad Request: message is too long").gone).toBe(false);
    expect(new TelegramError(500, "Internal Server Error").gone).toBe(false);
  });

  it("(A6 real-bot test) editing a tapped message replaces its words and buttons", async () => {
    const fetch = vi.fn().mockResolvedValue(ok(true));
    await new HttpBotClient(TOKEN, { fetch }).editText(7, 9, "Moved.\n\n🕒 Kept 18:00");
    const [url, init] = fetch.mock.calls[0] as [string, { body: string }];
    expect(url).toMatch(/\/editMessageText$/);
    expect(JSON.parse(init.body)).toMatchObject({ chat_id: 7, message_id: 9, text: "Moved.\n\n🕒 Kept 18:00", reply_markup: { inline_keyboard: [] } });
  });

  it("clearing buttons on a message that already has none is fine", async () => {
    const c = new HttpBotClient(TOKEN, { fetch: vi.fn().mockResolvedValue(fail(400, "Bad Request: message is not modified")) });
    await expect(c.clearButtons(1, 2)).resolves.toBeUndefined();
  });
});

describe("(A6 fix) what waits for the reader", () => {
  const tz = "America/Chicago";
  const at = (wall: string) => new Date(`${wall}:00-05:00`);
  it("counts like the app (in review, no changes asked) and says which ones' time passed", () => {
    const rows = [
      { status: "review", changesRequested: false, scheduledAt: at("2026-04-07T19:00") },
      { status: "review", changesRequested: true, scheduledAt: at("2026-04-07T19:00") },
      { status: "review", changesRequested: false, scheduledAt: at("2026-04-01T19:00") },
      { status: "review", changesRequested: false, scheduledAt: at("2026-03-20T09:00") },
    ];
    expect(waitingText(rows, "2026-04-06T10:00", tz)).toBe("⏳ 3 waiting for you · 2 with the time passed: pick a new time in the app");
    expect(waitingText(rows.slice(0, 2), "2026-04-06T10:00", tz)).toBe("⏳ 1 waiting for you");
    expect(waitingText([], "2026-04-06T10:00", tz)).toBe("⏳ 0 waiting for you");
  });
});
