/* Mock approvals + Telegram + automation API (F9). The Telegram simulator works on the same posts as the app:
   pressing ✅ Approve in the chat approves the post everywhere, and approving in the app shows in the chat. */
import { BRAND } from "@contentbee/shared/brand";
import { captionPrice } from "@contentbee/shared/rules/business-kind";
import { editWords } from "@contentbee/shared/rules/captions";
import { regionFmt, inSentence } from "@contentbee/shared/rules/region";
import { rewrite } from "@contentbee/shared/rules/studio";
import { RECOMMENDED_RULES } from "@contentbee/shared/rules/automation";
import { languages } from "@contentbee/shared/markets/languages";
import { AFTER_CHANGE_BUTTONS, APPROVE_TEXT_BUTTON, approveButtonsFor, appendSentence, changeIntro, keepWhen, LINK_CODE_MINUTES, parseInstruction, reasonButtons, timeOptions as tgTimeOptions } from "@contentbee/shared/rules/telegram";
import { chatTexts } from "@contentbee/shared/rules/telegram-chat";
import { textGroups, undoneTexts, undoTexts, versionTexts } from "@contentbee/shared/rules/writing";
import { platformNames } from "@contentbee/shared/rules/registry-text";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { askText, MEDIA_ASK_HOURS, needAction, needText, ownPhotosOf, photoWarnings, postMediaNeed, textPostCaption, textPostNote, textPostPlan } from "@contentbee/shared/rules/own-photo";
import { publishPostNow } from "../publishing";
import { addAudit, addNotification, getDb, nextId, nowWall, me } from "../state";
import * as F from "@contentbee/shared/fixtures";
import type { ContentItem, TelegramButton, TelegramMessage, WallTime } from "@contentbee/shared/types";
import { ApiError, authWrite, read, write } from "./core";
import { pressComment, typedComment } from "./comments";

const fmt = () => regionFmt(getDb().workspace.region, nowWall());
const findPost = (id: string): ContentItem => {
  const p = getDb().posts.find((x) => x.id === id);
  if (!p) throw new ApiError("That post no longer exists.", "not_found");
  return p;
};
const names = (p: ContentItem) => platformNames(p.platforms);

/** (I1) What the demo's post still needs from the owner: the demo runs with the image engine off, like production. */
export const mockNeed = (p: ContentItem) => postMediaNeed(p, false, (id) => registry.manifest(id));
const plainNames = (id: PlatformId) => registry.manifest(id).name;

/** (I1) A post that needs a photo can't be approved as it is: what to add, or approve it as a text post. */
export function needRefusal(p: ContentItem): string | null {
  const need = mockNeed(p);
  // a video post may be approved before its video arrives: it waits for it (V1)
  if (!need || need.kind === "video") return null;
  const plan = textPostPlan(p.platforms, (id) => registry.manifest(id));
  return !plan.keep.length ? `${needText(need)} Add it first.` : `${needText(need)} Add it, or use “Approve as text post”: ${textPostNote(plan, plainNames)}`;
}

function approveOne(p: ContentItem, via: "web" | "telegram") {
  if (p.status !== "review") throw new ApiError("This post isn't waiting for approval any more.", "conflict");
  if (p.issues?.length || p.changesRequested) throw new ApiError("Fix the problems first, then approve.", "invalid");
  const need = needRefusal(p);
  if (need) throw new ApiError(need, "invalid");
  p.status = "scheduled";
  addAudit(me().name, via, `Approved “${p.title}”`);
}

/** (I1) "Approve as text post": the same rules as the real API (shared/rules/own-photo.ts): a text post with its caption
 *  made for text, only on the platforms that take one; the others are taken off and the audit says so. */
function approveAsText(p: ContentItem, via: "web" | "telegram") {
  if (p.status !== "review") throw new ApiError("This post isn't waiting for approval any more.", "conflict");
  const need = mockNeed(p);
  if (!need) throw new ApiError("This post has its photo or video. Approve it as it is.", "invalid");
  if (need.kind === "video") throw new ApiError(`${needText(need)} A video post can't go out as text.`, "invalid");
  const plan = textPostPlan(p.platforms, (id) => registry.manifest(id));
  const note = textPostNote(plan, plainNames);
  if (!plan.keep.length) throw new ApiError(note, "conflict");
  const text = (t: string) => (t.trim() ? textPostCaption(t) : t);
  p.versions = Object.fromEntries(plan.keep.map((id) => {
    const v = p.versions?.[id] ?? { captions: { ...p.captions }, hashtags: [], ratio: "" };
    return [id, { ...v, ratio: "", captions: Object.fromEntries(Object.entries(v.captions).map(([l, t]) => [l, text(t ?? "")])) }];
  }));
  p.platforms = plan.keep;
  p.captions = { ...p.versions[plan.keep[0]]!.captions };
  p.format = "text";
  p.media = undefined;
  p.status = "scheduled";
  p.changesRequested = false;
  addAudit(me().name, via, `Approved “${p.title}” without a photo: ${note}`);
  addAudit(me().name, via, `Approved “${p.title}”`);
}

export const approvalsApi = {
  /** Bulk approve: approves the ones that can be, skips the rest. */
  approveMany: (ids: string[]) =>
    write(() => {
      let approved = 0;
      const skipped: string[] = [];
      for (const id of ids) {
        const p = findPost(id);
        try { approveOne(p, "web"); approved++; } catch { skipped.push(p.title); }
      }
      return { approved, skipped };
    }),
  /** (I1) Approve a post that needs a photo without one: a text post on the platforms that take one (the rest skipped). */
  approveWithoutMedia: (id: string, via: "web" | "telegram" = "web") =>
    write(() => {
      const p = findPost(id);
      approveAsText(p, via);
      return p;
    }),
  /** Undo an approval: back to review, as long as it hasn't started publishing. */
  unapprove: (id: string) =>
    write(() => {
      const p = findPost(id);
      if (!["scheduled", "approved"].includes(p.status)) throw new ApiError("It's already publishing, so it can't go back.", "conflict");
      p.status = "review";
      addAudit(me().name, "web", `Moved “${p.title}” back to review`);
      return p;
    }),
};

/* ---------- Telegram (the bot's rules are shared with the real bot: shared/rules/telegram.ts) ---------- */
/** The demo's bot (the real one comes from the server's TELEGRAM_BOT_USERNAME). */
export const DEMO_BOT = BRAND.demoBot;

function say(m: Omit<TelegramMessage, "id" | "at">): TelegramMessage {
  const msg = { id: nextId("tg"), at: nowWall(), ...m };
  getDb().telegram.push(msg);
  return msg;
}
const markDone = (m: TelegramMessage, tone: "ok" | "no" | "info", text: string) => { m.done = { tone, text, at: nowWall() }; };

/** Preview messages show the post's state: approved or sent back in the app shows here too. */
function withState(m: TelegramMessage): TelegramMessage {
  if (m.done || !m.postId || !m.buttons?.some((b) => b.action === "approve" || b.action === "approve_text")) return m;
  const p = getDb().posts.find((x) => x.id === m.postId);
  if (!p) return m;
  if (["scheduled", "approved", "publishing", "published"].includes(p.status)) return { ...m, done: { tone: "ok", text: "✅ Approved", at: m.at } };
  if (p.status === "draft" && p.changesRequested) return { ...m, done: { tone: "no", text: "❌ Sent back", at: m.at } };
  return m;
}

function preview(p: ContentItem, text?: string, imageSeed?: number) {
  getDb().telegramActive = p.id;
  // (I1) the image engine is off: no New image; a post that needs a photo says so and offers the text post
  const need = mockNeed(p);
  const plan = textPostPlan(p.platforms, (id) => registry.manifest(id));
  const textOk = !!need && need.kind !== "video" && plan.keep.length > 0;
  const warnings = photoWarnings(p.platforms, p.format, ownPhotosOf(p.media), (id) => registry.manifest(id)).map((w) => `\n⚠️ ${w.text}`).join("");
  const needLine = need && need.kind !== "video" ? `\n📷 ${needText(need)}${textOk ? ` ${textPostNote(plan, plainNames)}` : ""}` : "";
  return say({ kind: "preview", postId: p.id, text: (text ?? `New post for ${names(p)} · ${fmt().when(p.scheduledAt)} · Quality ${p.score ?? "–"}/100`) + needLine + warnings, buttons: approveButtonsFor({ format: p.format, hasVideo: p.media?.some((x) => x.kind === "video"), imageEngine: false, needsMedia: !!need && need.kind !== "video", textOk }), imageSeed, ...(need && need.kind !== "video" ? { link: { href: `/app/studio/${p.id}`, label: needAction(need) } } : {}) });
}

/** Makes the asked change on each text of the post, as the real bot does (LI1): the one the chat shows and the own text
 *  of a platform with its own way of writing. Returns the shown text and the other ones, for the reply. */
function changeTexts(p: ContentItem, from: string, to: string, edit: (text: string, now: string | undefined) => string) {
  const made = textGroups(versionTexts(p), from).map((g) => ({ ...g, text: edit(g.text, (p.versions?.[g.platforms[0]]?.captions ?? p.captions)[to]) }));
  for (const g of made) for (const pf of g.platforms) {
    const v = p.versions?.[pf];
    if (v) v.captions = { ...v.captions, [to]: g.text };
  }
  const shown = made[0]?.text ?? "";
  p.captions = { ...p.captions, [to]: shown };
  return { shown, others: made.slice(1).map((g) => `\n\n${chatTexts("en").ownText(platformNames(g.platforms))}\n“${g.text}”`).join("") };
}

const timeOptions = (p: ContentItem): TelegramButton[] => tgTimeOptions(nowWall(), p.scheduledAt, (t) => fmt().when(t));

export const telegramApi = {
  /** The mock plays the bot here (press/reply/trigger/reset); with the real bot those happen in Telegram itself. */
  simulator: true as boolean,
  /** The chat. Forced "empty" = Telegram not linked yet. */
  messages: () => read("page", () => (me().telegramLinked ? getDb().telegram.map(withState) : []), () => []),
  /** A link code like the server's (the demo always shows the same one). */
  linkCode: () =>
    read("shell", () => {
      const code = getDb().onboarding.telegramCode;
      const expiresAt = new Date(Date.parse(`${nowWall()}:00Z`) + LINK_CODE_MINUTES * 60_000).toISOString().slice(0, 16);
      return { code, expiresAt, bot: DEMO_BOT, url: `https://t.me/${DEMO_BOT}?start=${code}` };
    }, () => ({ code: "", expiresAt: nowWall(), bot: DEMO_BOT, url: "" })),
  /** Whether the current member's Telegram is linked, and the bot. */
  status: () => read("shell", () => ({ linked: !!me().telegramLinked, bot: DEMO_BOT as string | null }), () => ({ linked: false, bot: DEMO_BOT as string | null })),
  /** "Send me a test message" (the real page; the demo has its Try it buttons). */
  test: () =>
    authWrite(() => {
      if (!me().telegramLinked) throw new ApiError("Link Telegram first: open the bot and send your code.", "invalid");
      say({ kind: "bot", text: `👋 Hi ${me().name}! This is a test from ${BRAND.name} (${getDb().workspace.name}). Posts that need you will arrive here.` });
      return { sent: true };
    }),

  /** A tap on an inline button. Returns the new state of the chat. */
  press: (messageId: string, index: number) =>
    authWrite(async () => {
      const db = getDb();
      const m = db.telegram.find((x) => x.id === messageId);
      if (!m?.buttons?.[index]) throw new ApiError("That message has no such button.", "not_found");
      if (m.done) throw new ApiError("That was already answered.", "conflict");
      const b = m.buttons[index];
      // (R4) a comment's Approve / Edit / Skip
      if (pressComment(b.action, b.value)) return db.telegram.map(withState);
      const p = m.postId ? findPost(m.postId) : null;
      if (p) db.telegramActive = p.id;
      switch (b.action) {
        case "approve": {
          approveOne(p!, "telegram");
          db.telegram.filter((x) => x.postId === p!.id && !x.done && x.buttons?.some((y) => y.action === "approve")).forEach((x) => markDone(x, "ok", "✅ Approved by you"));
          say({ kind: "bot", text: `👍 Done. “${p!.title}” will publish ${inSentence(fmt().when(p!.scheduledAt))} on ${names(p!)}.` });
          break;
        }
        case "approve_text": {
          // (I1) approved without the photo: a text post where the platforms take one
          approveAsText(p!, "telegram");
          db.telegram.filter((x) => x.postId === p!.id && !x.done && x.buttons?.some((y) => y.action === "approve" || y.action === "approve_text")).forEach((x) => markDone(x, "ok", "✅ Approved as a text post"));
          say({ kind: "bot", text: `✅ Approved “${p!.title}” as a text post. It goes out ${inSentence(fmt().when(p!.scheduledAt))} on ${names(p!)} only.` });
          break;
        }
        case "reject":
          markDone(m, "info", "❌ Rejecting… tell me why");
          say({ kind: "bot", postId: p!.id, text: "What was wrong? Your answer teaches the AI for next time.", buttons: reasonButtons(db.workspace.category) });
          break;
        case "reason": {
          if (p!.status !== "review") throw new ApiError("This post isn't waiting for approval any more.", "conflict");
          p!.status = "draft";
          p!.changesRequested = true;
          addAudit(me().name, "telegram", `Sent back “${p!.title}”: ${b.value}`);
          markDone(m, "no", `❌ Rejected: ${b.value}`);
          db.telegram.filter((x) => x.postId === p!.id && x.kind === "preview" && !x.done).forEach((x) => markDone(x, "no", "❌ Rejected by you"));
          say({ kind: "bot", text: `Got it. I'll make a new version of “${p!.title}” and send it to you here.` });
          break;
        }
        case "edit":
        case "edit_again":
          markDone(m, "info", "✏️ Waiting for your change");
          say({ kind: "bot", text: `Tell me what to change in “${p!.title}”. For example “make it shorter” or “add the price”.` });
          break;
        case "new_image": {
          // (I1) the image engine is off: an old message's button points to the owner's own photo
          markDone(m, "info", "📷 Add your photo in the app");
          say({ kind: "bot", text: `${BRAND.name} doesn't make images: your posts use your own photos, exactly as you upload them. Add or change the photo in the app.`, link: { href: `/app/studio/${p!.id}`, label: "Add a photo" } });
          break;
        }
        case "new_video":
          // (V1) ContentBee doesn't make videos: an old message's button points to the editor's upload
          markDone(m, "info", "🎬 Upload your video in the editor");
          say({ kind: "bot", text: `${BRAND.name} doesn't make videos. Upload your own video in the editor.`, link: { href: `/app/studio/${p!.id}`, label: "Open the editor" } });
          break;
        case "change_time":
          markDone(m, "info", "🕒 Picking a time");
          say({ kind: "bot", postId: p!.id, text: "When should it go out?", buttons: timeOptions(p!) });
          break;
        case "time": {
          const at = b.value as WallTime;
          if (["published", "publishing"].includes(p!.status)) throw new ApiError("It's already out, so the time can't change.", "conflict");
          p!.scheduledAt = at;
          addAudit(me().name, "telegram", `Moved “${p!.title}” to ${fmt().when(at)}`);
          markDone(m, "ok", `🕒 ${fmt().when(at)}`);
          break;
        }
        case "undo":
          if (m.undo && p) {
            const undo = m.undo;
            p.captions = undoneTexts(undo, p.platforms[0]);
            for (const [pf, v] of Object.entries(p.versions ?? {})) if (v) v.captions = undoneTexts(undo, pf);
          }
          addAudit(me().name, "telegram", `Undid the last change on “${p?.title}”`);
          markDone(m, "info", "↩️ Back to the earlier version");
          break;
        case "reconnect":
          markDone(m, "info", "🔗 Link sent");
          say({ kind: "bot", text: "Here is a secure link. It opens the official login page. We never see your password.", link: { href: "/app/accounts", label: "Open secure link" } });
          break;
        case "remind_later":
          markDone(m, "info", "⏰ Reminder set for tomorrow 09:00");
          addAudit(me().name, "telegram", "Snoozed the reconnect reminder until tomorrow 09:00");
          break;
        case "retry": {
          markDone(m, "ok", "🔁 Retrying…");
          const st = await publishPostNow(p!.id);
          addAudit(me().name, "telegram", `Retried “${p!.title}”: ${st}`);
          say(st === "published"
            ? { kind: "bot", text: `✅ Published on ${names(p!)}: “${p!.title}”.`, link: { href: "/app/queue", label: "See it in the queue" } }
            : { kind: "bot", text: `⚠️ It failed again: ${p!.failReason ?? "the platform said no"}. I'll keep it in the queue for you.`, link: { href: "/app/queue", label: "Open the queue" } });
          break;
        }
        case "open":
        case "confirm":
        case "cancel":
          // (A6) Chat confirmations come from the real AI chat only; the simulator never sends them.
          markDone(m, "info", "");
          break;
      }
      return db.telegram.map(withState);
    }, "Telegram didn't answer. Try again in a moment."),

  /** A typed message (or a quick reply) about the post the chat is on. */
  reply: (text: string) =>
    authWrite(() => {
      const db = getDb();
      const q = text.trim();
      if (!q) throw new ApiError("Type a message first.", "invalid");
      say({ kind: "me", text: q });
      // (R4) the chat was waiting for an edited comment reply
      if (typedComment(q)) return db.telegram.map(withState);
      const pid = db.telegramActive ?? [...db.telegram].reverse().find((x) => x.kind === "preview")?.postId;
      const p = pid ? db.posts.find((x) => x.id === pid) : undefined;
      if (!p) { say({ kind: "bot", text: "Nothing is waiting for you right now. I'll message you when there is. 🎉" }); return db.telegram.map(withState); }
      addAudit(me().name, "telegram", `Asked for a change on “${p.title}”: “${q}”`);
      const ws = db.workspace;
      const prod = p.productId ? db.products.find((x) => x.id === p.productId) : undefined;
      const price = prod ? captionPrice(prod, ws.region, ws.category, ws.languages.default) : null;
      const ins = parseInstruction(q, { scheduledAt: p.scheduledAt, nowWall: nowWall(), defaultLanguage: ws.languages.default, captionLanguages: ws.languages.captions });
      const before = undoTexts(versionTexts(p));
      if (ins.kind === "past") { say({ kind: "bot", text: "That time has already passed today. Pick a later time." }); return db.telegram.map(withState); }
      if (ins.kind === "time") {
        const was = p.scheduledAt;
        p.scheduledAt = ins.at;
        addAudit(me().name, "telegram", `Moved “${p.title}” to ${fmt().when(ins.at)}`);
        say({ kind: "bot", postId: p.id, text: `🕒 Moved “${p.title}” to ${fmt().when(ins.at)}.`, buttons: [{ label: `↩️ Keep ${keepWhen(was, ins.at, fmt())}`, action: "time", value: was }] });
        return db.telegram.map(withState);
      }
      if (ins.kind === "translate") {
        const lang = languages.get(ins.lang);
        if (!ins.known) {
          say({ kind: "bot", text: `${lang.native} isn't one of your caption languages yet. Add it in the app (Business brain → Brand kit), then I can write it.` });
          return db.telegram.map(withState);
        }
        const { shown, others } = changeTexts(p, ws.languages.default, lang.code, (base, now) => now || rewrite(base, "translate", { price, region: ws.region, source: base }));
        say({ kind: "bot", postId: p.id, text: `${chatTexts("en").inLanguage(lang.native, shown)}${others}`, buttons: AFTER_CHANGE_BUTTONS, undo: before });
        return db.telegram.map(withState);
      }
      const { shown, others } = changeTexts(p, ws.languages.default, ws.languages.default, (base) => editWords(base, ws.category, (b) => (ins.kind === "append" ? appendSentence(b, ins.text) : ins.steps.reduce((t, k) => rewrite(t, k, { price, region: ws.region }), b))));
      say({ kind: "bot", postId: p.id, text: `${changeIntro(ins.kind === "append" ? [] : ins.steps, !!price)}\n“${shown}”${others}`, buttons: AFTER_CHANGE_BUTTONS, undo: before });
      return db.telegram.map(withState);
    }, "Telegram didn't answer. Try again in a moment."),

  /** "Try it": make the bot send a message. */
  trigger: (kind: "post" | "published" | "report" | "failed") =>
    authWrite(() => {
      const db = getDb();
      const shown = new Set(db.telegram.filter((m) => m.kind === "preview").map((m) => m.postId));
      if (kind === "post") {
        const p = db.posts.filter((x) => x.status === "review" && !x.changesRequested).sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt)).find((x) => !shown.has(x.id))
          ?? db.posts.find((x) => x.status === "review" && !x.changesRequested);
        if (p) preview(p);
        else say({ kind: "bot", text: "Nothing is waiting for you right now. 🎉" });
      }
      if (kind === "published") {
        const p = [...db.posts].filter((x) => x.status === "published").sort((a, b) => b.scheduledAt.localeCompare(a.scheduledAt))[0];
        if (p) say({ kind: "bot", text: `✅ Published on ${names(p)}: “${p.title}”.${p.metrics ? ` So far: ${fmt().number(p.metrics.reach)} people reached.` : ""}`, link: { href: "/app/queue", label: "See it in the queue" } });
      }
      if (kind === "report") {
        const today = nowWall().slice(0, 10);
        const pub = db.posts.filter((x) => x.status === "published" && x.scheduledAt.startsWith(today)).length;
        const waiting = db.posts.filter((x) => x.status === "review").length;
        const viaTg = db.audit.filter((a) => a.via === "telegram" && a.at.startsWith(today) && a.what.startsWith("Approved")).length;
        const next = db.posts.filter((x) => x.scheduledAt > nowWall() && ["scheduled", "approved"].includes(x.status)).sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt)).slice(0, 2);
        say({ kind: "bot", text: `🌙 Today in short:\n📣 ${pub} post${pub === 1 ? "" : "s"} published\n✅ ${viaTg} approved on Telegram\n⏳ ${waiting} waiting for you\n⏭️ Next: ${next.map((x) => fmt().when(x.scheduledAt)).join(", ") || "nothing scheduled"}`, link: { href: "/app/analytics", label: "Full report" } });
      }
      if (kind === "failed") {
        const p = db.posts.find((x) => x.status === "failed");
        if (p) { db.telegramActive = p.id; say({ kind: "bot", postId: p.id, text: `⚠️ “${p.title}” didn't post on ${registry.manifest(p.platforms[0]).name}. ${p.failReason ?? ""}`.trim(), buttons: [{ label: "🔁 Retry now", action: "retry" }, { label: "✏️ Edit", action: "edit" }] }); }
        else say({ kind: "bot", text: "Nothing has failed. Everything is on time. 👍" });
      }
      return db.telegram.map(withState);
    }),

  /** Clears the chat back to the demo start (posts stay as they are). */
  reset: () =>
    write(() => {
      const db = getDb();
      db.telegram = structuredClone(F.telegram);
      db.telegramActive = undefined;
      return db.telegram.map(withState);
    }),
};

export const automationExtraApi = {
  resetRules: () =>
    write(() => {
      Object.assign(getDb().automation, structuredClone(RECOMMENDED_RULES));
      addAudit(me().name, "web", "Reset the Autopilot rules to the recommended ones");
      return getDb().automation;
    }),
};

/* ---------- (I1) asking the owner for a photo ---------- */

/** The demo's ask: a post waiting for approval loses its photo (the owner deleted it, or the plan had none), and
 *  ContentBee asks for it the way the server does (shared/rules/own-photo.ts askText): the bell, and Telegram with a
 *  link to the app ("Add a photo") and "✅ Approve as text post" where a platform of the post takes one. */
export function demoMediaAsk(): { ok: boolean; message: string } {
  const db = getDb();
  const photoPost = (p: ContentItem) => ["image", "carousel", "story"].includes(p.format) && !p.issues?.length && !p.changesRequested && !!p.media?.length;
  const textOk = (p: ContentItem) => textPostPlan(p.platforms, (id) => registry.manifest(id)).keep.length > 0;
  const rank = (p: ContentItem) => (textOk(p) ? 0 : 2) + (p.format === "image" ? 0 : 1);
  // a post waiting for approval; else the next approved one (its photo gone, the approval no longer holds)
  const waiting = db.posts.filter((p) => p.status === "review" && photoPost(p)).sort((a, b) => rank(a) - rank(b))[0];
  const next = db.posts.filter((p) => ["scheduled", "approved"].includes(p.status) && p.scheduledAt > nowWall() && photoPost(p)).sort((a, b) => rank(a) - rank(b) || a.scheduledAt.localeCompare(b.scheduledAt))[0];
  const p = waiting && (rank(waiting) === 0 || !next || rank(next) > 0) ? waiting : next;
  if (!p) return { ok: false, message: "No upcoming post has a photo to take away." };
  p.media = undefined;
  if (p.status !== "review") {
    p.status = "review";
    addAudit(BRAND.ai, "ai", `“${p.title}” has no photo any more: it waits for approval again`);
  }
  return askFor(p) ?? { ok: false, message: "That post doesn't need a photo." };
}

/** Asks once for a post that needs a photo or video (the same words in the bell and on Telegram). */
export function askFor(p: ContentItem): { ok: boolean; message: string } | null {
  const need = mockNeed(p);
  if (!need) return null;
  const plan = textPostPlan(p.platforms, (id) => registry.manifest(id));
  const ok = need.kind !== "video" && plan.keep.length > 0;
  const text = askText({ title: p.title, need, when: inSentence(fmt().when(p.scheduledAt)), note: ok ? textPostNote(plan, plainNames) : null });
  addNotification("media_needed", text);
  addAudit(BRAND.ai, "ai", `Asked for ${need.kind === "video" ? "a video" : "a photo"} for “${p.title}” (${MEDIA_ASK_HOURS} hours ahead)`);
  if (me().telegramLinked) say({ kind: "bot", postId: p.id, text: `📷 ${text}`, buttons: ok && p.status === "review" ? [APPROVE_TEXT_BUTTON] : [], link: { href: `/app/studio/${p.id}`, label: needAction(need) } });
  return { ok: true, message: `${BRAND.name} asked for ${need.kind === "video" ? "a video" : "a photo"} for “${p.title}”.` };
}

/** The demo's wrong-shape photo: a post's photo becomes a tall 9:16 one, so each platform's photo rule warns. */
export function demoTallPhoto(): { ok: boolean; message: string } {
  const db = getDb();
  const tall = F.samplePhotoMedia("tall");
  const warn = (p: ContentItem) => photoWarnings(p.platforms, p.format, ownPhotosOf([tall]), (id) => registry.manifest(id));
  const p = db.posts.find((x) => ["review", "draft", "scheduled", "approved"].includes(x.status) && x.format === "image" && warn(x).length > 0);
  if (!p) return { ok: false, message: "No photo post to change." };
  p.media = [tall];
  addAudit(me().name, "web", `Changed the photo of “${p.title}”`);
  return { ok: true, message: warn(p)[0].text };
}
