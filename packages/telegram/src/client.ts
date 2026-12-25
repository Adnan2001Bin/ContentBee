/* The Telegram Bot API (https://core.telegram.org/bots/api), only the calls ContentBee uses. The token never leaves
   this file's requests (the logger redacts URLs with it, see config/logger.ts). `FakeTelegram` records every call for
   tests and the e2e server. */

/** One inline keyboard button: a callback (a tap the webhook receives) or a link. */
export type InlineButton = { text: string; callback_data: string } | { text: string; url: string };

export type Photo = { bytes: Buffer; mime: string; name: string };
/** (A8) A video file (the Bot API takes uploads up to 50 MB; bigger ones go as their cover and a link). */
export type Video = { bytes: Buffer; mime: string; name: string; width?: number; height?: number; seconds?: number };

export type SendInput = {
  chatId: number;
  text: string;
  /** Rows of buttons. */
  buttons?: InlineButton[][];
  /** Delivered without a sound (quiet hours). */
  silent?: boolean;
  /** Sent as a photo with `text` as its caption (Telegram allows 1,024 characters there). */
  photo?: Photo;
  /** (A8) Sent as a video with `text` as its caption (wins over `photo`). */
  video?: Video;
};

export interface BotClient {
  send(m: SendInput): Promise<{ messageId: number }>;
  /** Removes the buttons under a message (after a tap). */
  clearButtons(chatId: number, messageId: number): Promise<void>;
  /** (A6 real-bot test) Replaces a text message's words and buttons (after a tap: what happened stays in the chat). */
  editText(chatId: number, messageId: number, text: string, buttons?: InlineButton[][]): Promise<void>;
  /** The small toast Telegram shows after a tap (it must be answered, or the button keeps spinning). */
  answer(callbackQueryId: string, text?: string): Promise<void>;
  setWebhook(url: string, secret: string): Promise<void>;
  /** (A6 fix) "typing…" in the chat while the bot works on a message (Telegram shows it for about 5 seconds). */
  typing(chatId: number): Promise<void>;
  /** Removes the webhook (the real-bot test's clean-up). */
  deleteWebhook(): Promise<void>;
  /** Where Telegram sends updates now, and how many wait (never the token). */
  webhookInfo(): Promise<{ url: string; pending: number; lastError: string | null }>;
}

/** An error the Bot API returned. `blocked`: the person blocked the bot or deleted the chat (403). */
export class TelegramError extends Error {
  constructor(
    readonly code: number,
    readonly description: string,
    readonly retryAfter?: number,
  ) {
    super(`Telegram ${code}: ${description}`);
    this.name = "TelegramError";
  }
  get blocked() {
    return this.code === 403;
  }
  /** (A6 real-bot test) The chat can't get messages any more: blocked, a deactivated account, or a chat Telegram doesn't
   *  know ("chat not found", e.g. a made-up chat id in seed data). */
  get gone() {
    return this.blocked || (this.code === 400 && /chat not found|user not found|peer_id_invalid|user is deactivated|bot was kicked/i.test(this.description));
  }
  /** "message is not modified" and "message to edit not found" are harmless when clearing buttons. */
  get harmless() {
    return this.code === 400 && /not modified|not found|can't be edited/i.test(this.description);
  }
}

/** Telegram's own limits: a text message, and the text under a photo or a video. */
export const TEXT_MAX = 4096;
export const CAPTION_MAX = 1024;
const cut = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1)}…`);

type Fetch = typeof fetch;

export class HttpBotClient implements BotClient {
  private readonly base: string;
  constructor(
    token: string,
    private readonly opts: { fetch?: Fetch; apiBase?: string; sleep?: (ms: number) => Promise<void> } = {},
  ) {
    this.base = `${opts.apiBase ?? "https://api.telegram.org"}/bot${token}`;
  }

  /** One call; a 429 is retried once after `retry_after` (up to 5 s; longer waits fail and the caller logs it). */
  private async call<T>(method: string, body: Record<string, unknown> | FormData, retried = false): Promise<T> {
    const f = this.opts.fetch ?? fetch;
    const res = await f(`${this.base}/${method}`, body instanceof FormData ? { method: "POST", body } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const json = (await res.json().catch(() => ({ ok: false, error_code: res.status, description: res.statusText }))) as {
      ok: boolean;
      result?: T;
      error_code?: number;
      description?: string;
      parameters?: { retry_after?: number };
    };
    if (json.ok) return json.result as T;
    const err = new TelegramError(json.error_code ?? res.status, json.description ?? "error", json.parameters?.retry_after);
    if (err.code === 429 && !retried && (err.retryAfter ?? 0) <= 5) {
      await (this.opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))((err.retryAfter ?? 1) * 1000);
      return this.call(method, body, true);
    }
    throw err;
  }

  async send(m: SendInput) {
    const markup = m.buttons?.length ? { inline_keyboard: m.buttons } : undefined;
    if (m.video) {
      const form = new FormData();
      form.set("chat_id", String(m.chatId));
      form.set("caption", cut(m.text, CAPTION_MAX));
      if (markup) form.set("reply_markup", JSON.stringify(markup));
      if (m.silent) form.set("disable_notification", "true");
      form.set("supports_streaming", "true");
      if (m.video.width) form.set("width", String(m.video.width));
      if (m.video.height) form.set("height", String(m.video.height));
      if (m.video.seconds) form.set("duration", String(Math.round(m.video.seconds)));
      form.set("video", new Blob([new Uint8Array(m.video.bytes)], { type: m.video.mime }), m.video.name);
      const r = await this.call<{ message_id: number }>("sendVideo", form);
      return { messageId: r.message_id };
    }
    if (m.photo) {
      const form = new FormData();
      form.set("chat_id", String(m.chatId));
      form.set("caption", cut(m.text, CAPTION_MAX));
      if (markup) form.set("reply_markup", JSON.stringify(markup));
      if (m.silent) form.set("disable_notification", "true");
      form.set("photo", new Blob([new Uint8Array(m.photo.bytes)], { type: m.photo.mime }), m.photo.name);
      const r = await this.call<{ message_id: number }>("sendPhoto", form);
      return { messageId: r.message_id };
    }
    const r = await this.call<{ message_id: number }>("sendMessage", {
      chat_id: m.chatId,
      text: cut(m.text, TEXT_MAX),
      link_preview_options: { is_disabled: true },
      ...(markup ? { reply_markup: markup } : {}),
      ...(m.silent ? { disable_notification: true } : {}),
    });
    return { messageId: r.message_id };
  }

  async clearButtons(chatId: number, messageId: number) {
    try {
      await this.call("editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } });
    } catch (e) {
      if (!(e instanceof TelegramError && e.harmless)) throw e;
    }
  }

  async editText(chatId: number, messageId: number, text: string, buttons: InlineButton[][] = []) {
    try {
      await this.call("editMessageText", { chat_id: chatId, message_id: messageId, text: cut(text, TEXT_MAX), link_preview_options: { is_disabled: true }, reply_markup: { inline_keyboard: buttons } });
    } catch (e) {
      if (!(e instanceof TelegramError && e.harmless)) throw e;
    }
  }

  async answer(callbackQueryId: string, text?: string) {
    await this.call("answerCallbackQuery", { callback_query_id: callbackQueryId, ...(text ? { text: cut(text, 200) } : {}) });
  }

  async setWebhook(url: string, secret: string) {
    await this.call("setWebhook", { url, secret_token: secret, allowed_updates: ["message", "callback_query"], drop_pending_updates: false });
  }

  async typing(chatId: number) {
    await this.call("sendChatAction", { chat_id: chatId, action: "typing" });
  }

  async deleteWebhook() {
    await this.call("deleteWebhook", { drop_pending_updates: false });
  }

  async webhookInfo() {
    const r = await this.call<{ url: string; pending_update_count: number; last_error_message?: string }>("getWebhookInfo", {});
    return { url: r.url, pending: r.pending_update_count, lastError: r.last_error_message ?? null };
  }
}

/** Records what the bot did. `failNext(code)` makes the next send fail (403 = blocked). */
export class FakeTelegram implements BotClient {
  readonly sent: (SendInput & { messageId: number })[] = [];
  readonly cleared: { chatId: number; messageId: number }[] = [];
  /** Messages whose text was replaced (after a tap). */
  readonly edited: { chatId: number; messageId: number; text: string; buttons: InlineButton[][] }[] = [];
  readonly answers: { id: string; text?: string }[] = [];
  readonly webhooks: { url: string; secret: string }[] = [];
  /** Chats that were shown "typing…". */
  readonly typings: number[] = [];
  private next = 1000;
  private failures: { code: number; description?: string }[] = [];

  /** The next send fails with this Bot API error (403 = blocked; 400 "Bad Request: chat not found" = no such chat). */
  failNext(code: number, description?: string) {
    this.failures.push({ code, ...(description ? { description } : {}) });
  }

  async send(m: SendInput) {
    const f = this.failures.shift();
    if (f) throw new TelegramError(f.code, f.description ?? (f.code === 403 ? "Forbidden: bot was blocked by the user" : "Bad Request"));
    const messageId = this.next++;
    this.sent.push({ ...m, messageId });
    return { messageId };
  }
  async clearButtons(chatId: number, messageId: number) {
    this.cleared.push({ chatId, messageId });
  }
  async editText(chatId: number, messageId: number, text: string, buttons: InlineButton[][] = []) {
    this.edited.push({ chatId, messageId, text, buttons });
  }
  async answer(id: string, text?: string) {
    this.answers.push({ id, ...(text ? { text } : {}) });
  }
  async setWebhook(url: string, secret: string) {
    this.webhooks.push({ url, secret });
  }
  async typing(chatId: number) {
    this.typings.push(chatId);
  }
  async deleteWebhook() {
    this.webhooks.length = 0;
  }
  async webhookInfo() {
    return { url: this.webhooks.at(-1)?.url ?? "", pending: 0, lastError: null };
  }
  /** Messages sent to one chat (newest last). */
  to(chatId: number) {
    return this.sent.filter((m) => m.chatId === chatId);
  }
  clear() {
    this.sent.length = 0;
    this.cleared.length = 0;
    this.edited.length = 0;
    this.answers.length = 0;
    this.typings.length = 0;
  }
}
