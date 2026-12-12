/* Mock approvals + Telegram + automation API (F9). The Telegram simulator works on the same posts as the app:
   pressing ✅ Approve in the chat approves the post everywhere, and approving in the app shows in the chat. */
import { formatMoney } from "@contentbee/shared/rules/format";
import { regionFmt, inSentence } from "@contentbee/shared/rules/region";
import { rewrite } from "@contentbee/shared/rules/studio";
import { RECOMMENDED_RULES } from "@contentbee/shared/rules/automation";
import { languages } from "@contentbee/shared/markets/languages";
import { registry } from "@contentbee/shared/platforms/registry";
import { publishPostNow } from "../publishing";
import { addAudit, getDb, nextId, nowWall, me } from "../state";
import * as F from "@contentbee/shared/fixtures";
import type { Captions, ContentItem, TelegramButton, TelegramMessage, WallTime } from "@contentbee/shared/types";
import { ApiError, authWrite, read, write } from "./core";

const fmt = () => regionFmt(getDb().workspace.region, nowWall());
const findPost = (id: string): ContentItem => {
  const p = getDb().posts.find((x) => x.id === id);
  if (!p) throw new ApiError("That post no longer exists.", "not_found");
  return p;
};
const names = (p: ContentItem) => p.platforms.map((x) => registry.manifest(x).name).join(" and ");
const pad = (n: number) => String(n).padStart(2, "0");

function approveOne(p: ContentItem, via: "web" | "telegram") {
  if (p.status !== "review") throw new ApiError("This post isn't waiting for approval any more.", "conflict");
  if (p.issues?.length || p.changesRequested) throw new ApiError("Fix the problems first, then approve.", "invalid");
  p.status = "scheduled";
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

/* ---------- Telegram ---------- */
const REASONS = ["Wrong product", "Tone", "Image", "Timing", "Price or offer", "Other"];
const APPROVE_BUTTONS: TelegramButton[] = [
  { label: "✅ Approve", action: "approve" }, { label: "✏️ Edit", action: "edit" }, { label: "❌ Reject", action: "reject" },
  { label: "🖼 New image", action: "new_image" }, { label: "🕒 Change time", action: "change_time" },
];

function say(m: Omit<TelegramMessage, "id" | "at">): TelegramMessage {
  const msg = { id: nextId("tg"), at: nowWall(), ...m };
  getDb().telegram.push(msg);
  return msg;
}
const markDone = (m: TelegramMessage, tone: "ok" | "no" | "info", text: string) => { m.done = { tone, text, at: nowWall() }; };

/** Preview messages show the post's state: approved or sent back in the app shows here too. */
function withState(m: TelegramMessage): TelegramMessage {
  if (m.done || !m.postId || !m.buttons?.some((b) => b.action === "approve")) return m;
  const p = getDb().posts.find((x) => x.id === m.postId);
  if (!p) return m;
  if (["scheduled", "approved", "publishing", "published"].includes(p.status)) return { ...m, done: { tone: "ok", text: "✅ Approved", at: m.at } };
  if (p.status === "draft" && p.changesRequested) return { ...m, done: { tone: "no", text: "❌ Sent back", at: m.at } };
  return m;
}

function preview(p: ContentItem, text?: string, imageSeed?: number) {
  getDb().telegramActive = p.id;
  return say({ kind: "preview", postId: p.id, text: text ?? `New post for ${names(p)} · ${fmt().when(p.scheduledAt)} · Quality ${p.score ?? "–"}/100`, buttons: APPROVE_BUTTONS, imageSeed });
}

function setCaption(p: ContentItem, text: string, lang = getDb().workspace.languages.default) {
  p.captions = { ...p.captions, [lang]: text };
  for (const v of Object.values(p.versions ?? {})) if (v) v.captions = { ...v.captions, [lang]: text };
}

/** Times offered by "Change time": the best hour today (if still ahead) and tomorrow, plus one more each day. */
function timeOptions(p: ContentItem): TelegramButton[] {
  const now = nowWall();
  const today = now.slice(0, 10);
  const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);
  const opts = [`${today}T20:00`, `${today}T21:30`, `${tomorrow}T13:00`, `${tomorrow}T20:30`];
  return opts.filter((t) => t > now && t !== p.scheduledAt).slice(0, 4).map((t, i) => ({ label: `${i === 0 ? "⭐ " : ""}${fmt().when(t)}${i === 0 ? " (best)" : ""}`, action: "time" as const, value: t }));
}

export const telegramApi = {
  /** The chat. Forced "empty" = Telegram not linked yet. */
  messages: () => read("page", () => (me().telegramLinked ? getDb().telegram.map(withState) : []), () => []),
  linkCode: () => read("shell", () => getDb().onboarding.telegramCode, () => getDb().onboarding.telegramCode),

  /** A tap on an inline button. Returns the new state of the chat. */
  press: (messageId: string, index: number) =>
    authWrite(async () => {
      const db = getDb();
      const m = db.telegram.find((x) => x.id === messageId);
      if (!m?.buttons?.[index]) throw new ApiError("That message has no such button.", "not_found");
      if (m.done) throw new ApiError("That was already answered.", "conflict");
      const b = m.buttons[index];
      const p = m.postId ? findPost(m.postId) : null;
      if (p) db.telegramActive = p.id;
      switch (b.action) {
        case "approve": {
          approveOne(p!, "telegram");
          db.telegram.filter((x) => x.postId === p!.id && !x.done && x.buttons?.some((y) => y.action === "approve")).forEach((x) => markDone(x, "ok", "✅ Approved by you"));
          say({ kind: "bot", text: `👍 Done. “${p!.title}” will publish ${inSentence(fmt().when(p!.scheduledAt))} on ${names(p!)}.` });
          break;
        }
        case "reject":
          markDone(m, "info", "❌ Rejecting… tell me why");
          say({ kind: "bot", postId: p!.id, text: "What was wrong? Your answer teaches the AI for next time.", buttons: REASONS.map((r) => ({ label: `• ${r}`, action: "reason" as const, value: r })) });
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
          markDone(m, "info", "🖼 Making a new image…");
          p!.imageSeed = ((p!.imageSeed ?? 0) + 1) % 5;
          addAudit("ContentBee AI", "ai", `Made a new image for “${p!.title}” (product unchanged)`);
          preview(p!, `New image · same product, new background · Quality ${p!.score ?? "–"}/100`, p!.imageSeed);
          break;
        }
        case "new_video":
          markDone(m, "info", "🎬 Opening the video studio");
          say({ kind: "bot", text: "Videos are edited in the app.", link: { href: `/app/studio/${p!.id}/video`, label: "Open the video studio" } });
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
          if (m.undo && p) { p.captions = { ...m.undo }; for (const v of Object.values(p.versions ?? {})) if (v) v.captions = { ...m.undo }; }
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
      const pid = db.telegramActive ?? [...db.telegram].reverse().find((x) => x.kind === "preview")?.postId;
      const p = pid ? db.posts.find((x) => x.id === pid) : undefined;
      if (!p) { say({ kind: "bot", text: "Nothing is waiting for you right now. I'll message you when there is. 🎉" }); return db.telegram.map(withState); }
      addAudit(me().name, "telegram", `Asked for a change on “${p.title}”: “${q}”`);
      const ws = db.workspace;
      const prod = p.productId ? db.products.find((x) => x.id === p.productId) : undefined;
      const price = prod ? formatMoney(prod.price, ws.region) : null;
      const base = p.captions[ws.languages.default] ?? "";
      const t = q.toLowerCase();
      const time = t.match(/\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|\bat\s+(\d{1,2})(?::(\d{2}))?\b/);
      if (time) {
        let h = Number(time[1] ?? time[4]);
        const min = time[2] ?? time[5] ?? "00";
        if (time[3] === "pm" && h < 12) h += 12;
        if (time[3] === "am" && h === 12) h = 0;
        const at = `${p.scheduledAt.slice(0, 10)}T${pad(h)}:${min}`;
        if (at <= nowWall()) { say({ kind: "bot", text: "That time has already passed today. Pick a later time." }); return db.telegram.map(withState); }
        const was = p.scheduledAt;
        p.scheduledAt = at;
        addAudit(me().name, "telegram", `Moved “${p.title}” to ${fmt().when(at)}`);
        say({ kind: "bot", postId: p.id, text: `🕒 Moved “${p.title}” to ${fmt().when(at)}.`, buttons: [{ label: `↩️ Keep ${fmt().time(was)}`, action: "time", value: was }] });
        return db.telegram.map(withState);
      }
      const lang = languages.captionLanguages().find((l) => t.includes(l.name.toLowerCase()) || t.includes(l.native.toLowerCase()));
      const before: Captions = { ...p.captions };
      let cap: string;
      let intro: string;
      if (lang && lang.code !== ws.languages.default) {
        if (!ws.languages.captions.includes(lang.code)) {
          say({ kind: "bot", text: `${lang.native} isn't one of your caption languages yet. Add it in the app (Business brain → Brand kit), then I can write it.` });
          return db.telegram.map(withState);
        }
        cap = p.captions[lang.code] || rewrite(base, "translate", { price, region: ws.region, source: base });
        setCaption(p, cap, lang.code);
        say({ kind: "bot", postId: p.id, text: `✏️ Here it is in ${lang.native}:\n“${cap}”`, buttons: [{ label: "✅ Approve", action: "approve" }, { label: "↩️ Undo", action: "undo" }, { label: "✏️ Edit again", action: "edit_again" }], undo: before });
        return db.telegram.map(withState);
      }
      if (/short/.test(t)) { cap = rewrite(base, "shorter", { price, region: ws.region }); intro = "✏️ Here is a shorter version:"; }
      else if (/price|cost/.test(t)) { cap = rewrite(base, "price", { price, region: ws.region }); intro = price ? "✏️ Price added and checked against your product list:" : "✏️ This post has no product, so there's no price to add:"; }
      else if (/emoji/.test(t)) { cap = rewrite(base, "emoji", { price, region: ws.region }); intro = "✏️ A bit more fun:"; }
      else if (/professional|formal/.test(t)) { cap = rewrite(base, "pro", { price, region: ws.region }); intro = "✏️ A calmer version:"; }
      else { cap = `${base.replace(/\.\s*$/, "")}. ${q.replace(/^./, (c) => c.toUpperCase())}.`; intro = "✏️ Done. New version:"; }
      if (/price/.test(t) && /short/.test(t)) cap = rewrite(rewrite(base, "shorter", { price, region: ws.region }), "price", { price, region: ws.region });
      setCaption(p, cap);
      say({ kind: "bot", postId: p.id, text: `${intro}\n“${cap}”`, buttons: [{ label: "✅ Approve", action: "approve" }, { label: "↩️ Undo", action: "undo" }, { label: "✏️ Edit again", action: "edit_again" }], undo: before });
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
