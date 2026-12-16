/* What the bot does with an update (api.md §2.9, security.md §3). A chat is trusted only through an active link of an
   active member; the member's role is read again on every update and every action calls the same service as the
   web app (approve, reject, reschedule, save, new image, retry), so the rules, the audit (via "telegram") and the
   post's state are one. A button is answered once: the first tap claims the message (`telegramRepo.claim`), and a
   repeated or simultaneous tap is told it was already answered. Unlinked chats only get the linking instructions. */
import type { FastifyRequest } from "fastify";
import { membersRepo, postsRepo, productsRepo, systemRepo, telegramRepo, withSystem, withWorkspace, type ScopedTx } from "@contentbee/db";
import { formatMoney } from "@contentbee/shared/rules/format";
import { inSentence } from "@contentbee/shared/rules/region";
import { roleLabel } from "@contentbee/shared/rules/roles";
import { rewrite } from "@contentbee/shared/rules/studio";
import { textEdit } from "../services/ai";
import { needsPersonText } from "@contentbee/shared/rules/review";
import {
  AFTER_CHANGE_BUTTONS, appendSentence, changeIntro, normalizeLinkCode, parseInstruction, REASON_BUTTONS, timeOptions,
} from "@contentbee/shared/rules/telegram";
import { languages } from "@contentbee/shared/markets/languages";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import type { ContentItem, Role, TelegramButton, WallTime } from "@contentbee/shared/types";
import { mayUse, parseCallback, place, platformNames, type Bot, type Chat, type Outgoing, type Place } from "@contentbee/telegram";
import { HttpError } from "../errors";
import type { WorkspaceCtx } from "../plugins/contract";
import { audit, type ServiceDeps } from "../services/common";
import * as posts from "../services/posts";
import * as pub from "../services/publishing";
import { hashCode } from "../services/telegram";
import { cancelTap, chatTyped, confirmTap } from "./chat";

/* ---------- Telegram's update (only the fields we read) ---------- */
export type TgUser = { id: number; is_bot?: boolean; first_name?: string; username?: string };
export type TgMessage = { message_id: number; chat: { id: number; type: string }; from?: TgUser; text?: string; reply_to_message?: { message_id: number } };
export type TgUpdate = { update_id: number; message?: TgMessage; callback_query?: { id: string; from: TgUser; message?: TgMessage; data?: string } };

export const HOW_TO_LINK = "👋 Hi! I'm the ContentBee bot. To get your posts here, open ContentBee → Telegram, tap “Link Telegram” and send me the code you see there (it looks like BEE-AB12CD).";
const BAD_CODE = "That code didn't work. Codes last 10 minutes and work once. Get a new one in ContentBee → Telegram.";
const TOO_MANY = "Too many codes that didn't work. Wait 10 minutes, then get a new code in the app.";
const HELP = "Tap the buttons under a post to approve, reject or change it. To change the last post, just type, e.g. “make it shorter”, “add the price” or “post it at 9 pm”.";

/* ---------- wrong codes: 5 per Telegram user per 10 minutes (one API instance; B12 moves it to Redis) ---------- */
const MAX_WRONG_CODES = 5;
const tries = new Map<number, { n: number; until: number }>();
const tooManyTries = (userId: number, now: number) => {
  const t = tries.get(userId);
  return !!t && t.until >= now && t.n >= MAX_WRONG_CODES;
};
function wrongCode(userId: number, now: number) {
  const t = tries.get(userId);
  if (!t || t.until < now) tries.set(userId, { n: 1, until: now + 10 * 60_000 });
  else t.n++;
}
export const resetLinkTries = () => tries.clear();

/** The webhook's entry point; never throws for a person's mistake (they get a message instead). */
export async function handleUpdate(deps: ServiceDeps, bot: Bot, u: TgUpdate, req: FastifyRequest): Promise<void> {
  if (u.callback_query) return handleTap(deps, bot, u.callback_query, req);
  const m = u.message;
  if (!m?.from || m.from.is_bot || typeof m.text !== "string") return;
  if (m.chat.type !== "private") {
    await bot.d.client.send({ chatId: m.chat.id, text: "I only work in a private chat. Open a chat with me and send your code there." }).catch(() => {});
    return;
  }
  const text = m.text.trim();
  const code = normalizeLinkCode(text);
  if (code) return linkChat(deps, bot, m.from, m.chat.id, code, req);
  const links = await withSystem(deps.db, (s) => systemRepo.telegramLinksForUser(s, m.from!.id));
  const here = links.filter((l) => l.chatId === m.chat.id);
  if (!here.length) {
    await bot.d.client.send({ chatId: m.chat.id, text: /^\/start\s+\S/i.test(text) ? BAD_CODE : HOW_TO_LINK }).catch(() => {});
    return;
  }
  if (/^\/(start|help)\b/i.test(text)) {
    const names = here.map((l) => l.workspaceName).join(", ");
    await bot.d.client.send({ chatId: m.chat.id, text: `You're linked to ${names}. ${HELP}` }).catch(() => {});
    return;
  }
  return typed(deps, bot, here, m.chat.id, m.from.id, text, req, m.reply_to_message?.message_id ?? null);
}

/* ---------- linking ---------- */

async function linkChat(deps: ServiceDeps, bot: Bot, from: TgUser, chatId: number, code: string, req: FastifyRequest) {
  const now = deps.clock.now();
  const say = (text: string) => bot.d.client.send({ chatId, text }).catch(() => {});
  if (tooManyTries(from.id, now.getTime())) return void (await say(TOO_MANY));
  const workspaceId = await withSystem(deps.db, (s) => systemRepo.telegramCodeWorkspace(s, hashCode(code)));
  const out = workspaceId
    ? await withWorkspace(deps.db, workspaceId, async (s): Promise<Outgoing[] | null> => {
        const used = await telegramRepo.useCode(s, hashCode(code), now);
        const member = used ? await membersRepo.get(s, used.memberId) : null;
        if (!member || member.status !== "active") return null;
        const link = await telegramRepo.link(s, member.id, from.id, chatId, now);
        const ctx = asCtx(workspaceId, member, req);
        await audit(s, ctx, "member.telegram_linked", `Linked Telegram${from.username ? ` (@${from.username})` : ""}`, { type: "member", id: member.id }, "telegram");
        const p = await place(s, deps.clock);
        const chat: Chat = { linkId: link.id, memberId: member.id, role: member.role, chatId };
        const res = [await bot.say(p, chat, { kind: "system", text: `✅ Linked to ${p.name} as ${ctx.member.label} (${roleLabel(member.role as Role)}). Posts that need you will arrive here. ${HELP}` })];
        if (mayUse(member.role, "approve")) {
          const waiting = (await postsRepo.list(s, { statuses: ["review"] })).filter((x) => !x.changesRequested).slice(0, 3);
          for (const w of waiting) {
            const o = await bot.preview(p, chat, w.id);
            if (o) res.push(o);
          }
        }
        return res;
      })
    : null;
  if (!out) {
    wrongCode(from.id, now.getTime());
    return void (await say(BAD_CODE));
  }
  await bot.deliver(out);
}

/* ---------- the member as the services see them ---------- */

export function asCtx(workspaceId: string, m: membersRepo.MemberRow, req: FastifyRequest): WorkspaceCtx {
  return { user: { id: m.userId ?? "", name: m.name, email: m.email, emailVerified: true }, req, workspaceId, member: { id: m.id, role: m.role as Role, label: m.name || m.email } };
}

/** The chat's member, read fresh: null when the link or the membership has ended. */
async function memberOf(s: ScopedTx, chatId: number, tgUserId: number): Promise<{ member: membersRepo.MemberRow; chat: Chat } | null> {
  const links = await telegramRepo.activeLinks(s);
  const l = links.find((x) => x.tgChatId === chatId && x.tgUserId === tgUserId);
  if (!l) return null;
  const member = await membersRepo.get(s, l.memberId);
  if (!member || member.status !== "active") return null;
  return { member, chat: { linkId: l.id, memberId: member.id, role: member.role, chatId } };
}

const fail = (e: unknown) => (e instanceof HttpError ? e.message : null);

/* ---------- button taps ---------- */

type Tap = NonNullable<TgUpdate["callback_query"]>;

async function handleTap(deps: ServiceDeps, bot: Bot, q: Tap, req: FastifyRequest) {
  const answer = (text?: string) => bot.d.client.answer(q.id, text).catch(() => {});
  const ref = parseCallback(q.data);
  const chatId = q.message?.chat.id;
  const where = ref ? await withSystem(deps.db, (s) => systemRepo.telegramMessageRef(s, ref.messageId)) : null;
  if (!ref || !where || chatId === undefined || where.chatId !== chatId) return void (await answer("That button no longer works."));
  const { workspaceId } = where;

  // Who is tapping, the stored message and the button; then the claim (one answer per message).
  type Ready = { kind: "ready"; member: membersRepo.MemberRow; chat: Chat; row: telegramRepo.MessageRow; b: TelegramButton } | { kind: "stop"; text: string };
  const ready = await withWorkspace(deps.db, workspaceId, async (s): Promise<Ready> => {
    const who = await memberOf(s, chatId, q.from.id);
    if (!who) return { kind: "stop", text: "This chat isn't linked any more. Link it again in the app." };
    const row = await telegramRepo.getMessage(s, ref.messageId);
    const b = (row?.buttons as TelegramButton[] | null)?.[ref.index];
    if (!row || !b) return { kind: "stop", text: "That button no longer works." };
    if (!mayUse(who.member.role, b.action)) return { kind: "stop", text: `As ${roleLabel(who.member.role as Role).toLowerCase()} you can't do that. Ask the owner.` };
    const claimed = await telegramRepo.claim(s, row.id, { tone: "info", text: "…", at: deps.clock.now().toISOString() });
    if (!claimed) return { kind: "stop", text: "That was already answered." };
    return { kind: "ready", ...who, row, b };
  });
  if (ready.kind === "stop") return void (await answer(ready.text));

  const { member, chat, row, b } = ready;
  const ctx = asCtx(workspaceId, member, req);
  const clear = () => (row.tgMessageId ? bot.d.client.clearButtons(chatId, row.tgMessageId).catch(() => {}) : Promise.resolve());
  try {
    const r = await act(deps, bot, ctx, chat, row, b);
    await withWorkspace(deps.db, workspaceId, (s) => telegramRepo.setDone(s, row.id, { tone: r.tone, text: r.done, at: deps.clock.now().toISOString() }));
    await clear();
    await answer(r.toast ?? r.done);
    await bot.deliver(r.out);
    if (r.after) await r.after();
  } catch (e) {
    const msg = fail(e);
    if (msg) {
      // The app said no (already approved there, a time in the past…): the buttons go, the reason stays.
      await withWorkspace(deps.db, workspaceId, (s) => telegramRepo.setDone(s, row.id, { tone: "no", text: `⚠️ ${msg}`, at: deps.clock.now().toISOString() }));
      await clear();
      await answer(msg);
      return;
    }
    // Something broke on our side: let them tap again.
    await withWorkspace(deps.db, workspaceId, (s) => telegramRepo.setDone(s, row.id, null)).catch(() => {});
    await answer("Something went wrong. Try again in a moment.");
    throw e;
  }
}

export type Acted = { tone: "ok" | "no" | "info"; done: string; toast?: string; out: Outgoing[]; after?: () => Promise<unknown> };

/** Stores bot messages in the workspace and returns them for sending. */
export function inWs<T>(deps: ServiceDeps, workspaceId: string, fn: (p: Place) => Promise<T>) {
  return withWorkspace(deps.db, workspaceId, async (s) => fn(await place(s, deps.clock)));
}

async function act(deps: ServiceDeps, bot: Bot, ctx: WorkspaceCtx, chat: Chat, row: telegramRepo.MessageRow, b: TelegramButton): Promise<Acted> {
  const ws = ctx.workspaceId;
  const postId = row.postId;
  const needPost = () => {
    if (!postId) throw new HttpError("not_found", "That post no longer exists.");
    return postId;
  };
  switch (b.action) {
    case "approve": {
      const item = await posts.approve(deps, ctx, needPost(), "telegram");
      const others = await closeOtherPreviews(deps, bot, ws, item.id, row.id, "✅ Approved");
      const out = await inWs(deps, ws, async (p) => [await bot.say(p, chat, { text: `👍 Done. “${item.title}” will publish ${inSentence(p.fmt.when(item.scheduledAt))} on ${platformNames(item.platforms)}.` })]);
      return { tone: "ok", done: "✅ Approved by you", out, after: others };
    }
    case "reject": {
      const id = needPost();
      const out = await inWs(deps, ws, async (p) => [await bot.say(p, chat, { text: "What was wrong? Your answer teaches the AI for next time.", postId: id, buttons: REASON_BUTTONS })]);
      return { tone: "info", done: "❌ Rejecting… tell me why", toast: "Tell me why", out };
    }
    case "reason": {
      const item = await posts.reject(deps, ctx, needPost(), b.value ?? "", "telegram");
      const others = await closeOtherPreviews(deps, bot, ws, item.id, row.id, "❌ Rejected");
      const out = await inWs(deps, ws, async (p) => [await bot.say(p, chat, { text: `Got it. “${item.title}” went back with your reason (${b.value}). The new version will come here.` })]);
      return { tone: "no", done: `❌ Rejected: ${b.value}`, out, after: others };
    }
    case "edit":
    case "edit_again": {
      const item = await posts.get(deps, ctx, needPost());
      const out = await inWs(deps, ws, async (p) => [await bot.say(p, chat, { text: `Tell me what to change in “${item.title}”. For example “make it shorter” or “add the price”.`, postId: item.id })]);
      return { tone: "info", done: "✏️ Waiting for your change", toast: "Type your change", out };
    }
    case "new_image": {
      const id = needPost();
      const seed = await posts.newImage(deps, ctx, id);
      const out = await inWs(deps, ws, async (p) => {
        const post = await postsRepo.get(p.s, id);
        const o = await bot.preview(p, chat, id, `New image · same product, new background · Quality ${post?.score ?? "–"}/100`, seed);
        return o ? [o] : [];
      });
      return { tone: "info", done: "🖼 New image made", out };
    }
    case "new_video": {
      const id = needPost();
      const out = await inWs(deps, ws, async (p) => [await bot.say(p, chat, { text: "Videos are edited in the app.", link: { href: `/app/studio/${id}/video`, label: "Open the video studio" } })]);
      return { tone: "info", done: "🎬 Opening the video studio", out };
    }
    case "change_time": {
      const item = await posts.get(deps, ctx, needPost());
      if (["publishing", "published"].includes(item.status)) throw new HttpError("conflict", "It's already out, so the time can't change.");
      const out = await inWs(deps, ws, async (p) => {
        const options = timeOptions(p.nowWall, item.scheduledAt, (t) => p.fmt.when(t));
        return [await bot.say(p, chat, options.length ? { text: "When should it go out?", postId: item.id, buttons: options } : { text: "Pick a time in the app: there are no good times left today or tomorrow.", link: { href: `/app/studio/${item.id}`, label: "Open in the app" } })];
      });
      return { tone: "info", done: "🕒 Picking a time", out };
    }
    case "time": {
      const item = await posts.reschedule(deps, ctx, needPost(), b.value as WallTime, "telegram");
      const label = await inWs(deps, ws, async (p) => p.fmt.when(item.scheduledAt));
      return { tone: "ok", done: `🕒 ${label}`, out: [] };
    }
    case "undo": {
      const before = row.undo as Record<string, string> | null;
      if (!before) throw new HttpError("conflict", "There's nothing to undo.");
      await saveCaptions(deps, ctx, needPost(), () => before);
      return { tone: "info", done: "↩️ Back to the earlier version", out: [] };
    }
    case "retry": {
      const id = needPost();
      const failed = (await pub.jobs(deps, ctx)).filter((j) => j.postId === id && j.state === "failed");
      if (!failed.length) throw new HttpError("conflict", "Nothing failed on this post any more.");
      for (const j of failed) await pub.retry(deps, ctx, j.id, false);
      const out = await inWs(deps, ws, async (p) => [await bot.say(p, chat, { text: "🔁 Trying again now. I'll tell you how it went.", link: { href: "/app/queue", label: "Open the queue" } })]);
      return { tone: "ok", done: "🔁 Retrying…", out };
    }
    case "reconnect": {
      const out = await inWs(deps, ws, async (p) => [await bot.say(p, chat, { text: "Here is a secure link. It opens the official login page. We never see your password.", link: { href: "/app/accounts", label: "Open secure link" } })]);
      return { tone: "info", done: "🔗 Link sent", out };
    }
    case "remind_later":
      await withWorkspace(deps.db, ws, (s) => audit(s, ctx, "telegram.snoozed", "Snoozed a reconnect reminder", undefined, "telegram"));
      return { tone: "info", done: "⏰ Reminder snoozed", out: [] };
    case "open":
      return { tone: "info", done: "", out: [] };
    // (A6) A chat action the member confirms: parsed again, the role checked again, then the same services.
    case "confirm":
      return confirmTap(deps, bot, ctx, chat, b.value);
    case "cancel":
      return cancelTap();
  }
}

/** Other people's open previews of the same post: their buttons go, with what happened. Runs after the reply. */
async function closeOtherPreviews(deps: ServiceDeps, bot: Bot, workspaceId: string, postId: string, exceptId: string, text: string) {
  const rows = await withWorkspace(deps.db, workspaceId, async (s) => {
    const open = (await telegramRepo.openPreviews(s, postId)).filter((r) => r.id !== exceptId);
    for (const r of open) await telegramRepo.setDone(s, r.id, { tone: text.startsWith("✅") ? "ok" : "no", text, at: deps.clock.now().toISOString() });
    return open;
  });
  return async () => {
    for (const r of rows) if (r.chatId && r.tgMessageId) await bot.d.client.clearButtons(r.chatId, r.tgMessageId).catch(() => {});
  };
}

/** Saves new captions on every platform version (the studio's save, so the same checks apply). */
export async function saveCaptions(deps: ServiceDeps, ctx: WorkspaceCtx, postId: string, next: (current: Record<string, string>) => Record<string, string>): Promise<ContentItem> {
  const item = await posts.get(deps, ctx, postId);
  const versions = Object.fromEntries(
    item.platforms.map((pf) => {
      const v = item.versions?.[pf] ?? { captions: item.captions, hashtags: [], ratio: "" };
      return [pf, { ...v, captions: next(v.captions) }];
    }),
  ) as Partial<Record<PlatformId, NonNullable<ContentItem["versions"]>[PlatformId]>>;
  return posts.save(deps, ctx, postId, { title: item.title, platforms: item.platforms, versions: versions as posts.Draft["versions"], scheduledAt: item.scheduledAt });
}

/** (A3) The same quality gate as the app after a change from Telegram: the rules, the fact rules and the AI reviewer.
 *  Answers the line for the reply (the score, or why a person must look). A failed check never fails the change. */
export async function recheck(deps: ServiceDeps, ctx: WorkspaceCtx, postId: string): Promise<string> {
  const it = await posts.review(deps, ctx, postId).catch(() => null);
  if (!it) return "";
  const person = needsPersonText(it.review);
  return person ? `\n\n⚠️ ${person}` : `\n\nQuality ${it.score ?? "–"}/100`;
}

/* ---------- typed messages ---------- */

async function typed(deps: ServiceDeps, bot: Bot, links: systemRepo.TelegramLinkHit[], chatId: number, fromId: number, text: string, req: FastifyRequest, replyTo: number | null = null) {
  // (A6) A reply to one of the bot's post messages is about that post; otherwise the newest post message in the chat.
  const replied = replyTo ? await withSystem(deps.db, (s) => systemRepo.telegramRepliedPost(s, chatId, replyTo)) : null;
  const latest = replied && links.some((l) => l.workspaceId === replied.workspaceId) ? replied : await withSystem(deps.db, (s) => systemRepo.telegramLatestPostMessage(s, chatId));
  const target = latest && links.some((l) => l.workspaceId === latest.workspaceId) ? latest : null;
  const workspaceId = target?.workspaceId ?? links[0].workspaceId;
  const sayHere = async (who: { chat: Chat }, m: Parameters<Bot["say"]>[2]) => bot.deliver(await inWs(deps, workspaceId, async (p) => [await bot.say(p, who.chat, m)]));

  const who = await withWorkspace(deps.db, workspaceId, async (s) => {
    const w = await memberOf(s, chatId, fromId);
    if (w) await bot.heard(await place(s, deps.clock), w.chat, text, target?.postId ?? null);
    return w;
  });
  if (!who) return void (await bot.d.client.send({ chatId, text: HOW_TO_LINK }).catch(() => {}));
  // (A6) The chat agent first, with the tools the member's role allows; the rule-based reading below when the AI is
  // off, over budget or failing.
  if (await chatTyped(deps, bot, workspaceId, who, target?.postId ?? null, text, req)) return;
  if (!target) return sayHere(who, { text: "Nothing is waiting for you right now. I'll message you when there is. 🎉" });
  if (!mayUse(who.member.role, "edit")) return sayHere(who, { text: `As ${roleLabel(who.member.role as Role).toLowerCase()} you can approve or reject, but not change posts. Ask an editor or the owner.` });

  const ctx = asCtx(workspaceId, who.member, req);
  try {
    const item = await posts.get(deps, ctx, target.postId);
    const facts = await withWorkspace(deps.db, workspaceId, async (s) => {
      const p = await place(s, deps.clock);
      const prod = item.productId ? await productsRepo.get(s, item.productId) : null;
      return { p, price: prod && prod.priceKnown && prod.price !== null ? formatMoney(Number(prod.price), p.fmt.region) : null };
    });
    const { p, price } = facts;
    const ins = parseInstruction(text, { scheduledAt: item.scheduledAt, nowWall: p.nowWall, defaultLanguage: p.defaultLanguage, captionLanguages: p.captionLanguages });
    await withWorkspace(deps.db, workspaceId, (s) => audit(s, ctx, "telegram.asked", `Asked for a change on “${item.title}”: “${text.slice(0, 200)}”`, { type: "post", id: item.id }, "telegram"));
    if (ins.kind === "past") return sayHere(who, { text: "That time has already passed today. Pick a later time." });
    if (ins.kind === "time") {
      const was = item.scheduledAt;
      const moved = await posts.reschedule(deps, ctx, item.id, ins.at, "telegram");
      return sayHere(who, { text: `🕒 Moved “${moved.title}” to ${p.fmt.when(moved.scheduledAt)}.`, postId: item.id, buttons: [{ label: `↩️ Keep ${p.fmt.time(was)}`, action: "time", value: was }] });
    }
    const region = p.fmt.region;
    const before = { ...item.captions };
    const base = item.captions[p.defaultLanguage] ?? "";
    if (ins.kind === "translate") {
      const lang = languages.get(ins.lang);
      if (!ins.known) return sayHere(who, { text: `${lang.native} isn't one of your caption languages yet. Add it in the app (Business brain → Brand kit), then I can write it.` });
      // A2: the text engine translates; the rule-based stand-in when the AI is off, over budget or down.
      const cap = item.captions[ins.lang] || (await textEdit(deps, ctx, { kind: "translate", text: "", source: base, lang: ins.lang, productId: item.productId, platforms: item.platforms })) || rewrite(base, "translate", { price, region, source: base });
      await saveCaptions(deps, ctx, item.id, (c) => ({ ...c, [ins.lang]: cap }));
      return sayHere(who, { text: `✏️ Here it is in ${lang.native}:\n“${cap}”${await recheck(deps, ctx, item.id)}`, postId: item.id, buttons: AFTER_CHANGE_BUTTONS, undo: before });
    }
    // A2: the typed change goes to the text engine as the person wrote it; parseInstruction's rules are the fallback.
    // A3 fix: "more professional" drops the emoji by code too (the model sometimes kept them).
    const calmerAsked = ins.kind === "rewrite" && ins.steps.includes("pro");
    const byAi = await textEdit(deps, ctx, { kind: "instruction", text: base, instruction: text, lang: p.defaultLanguage, productId: item.productId, platforms: item.platforms, calmer: calmerAsked });
    const cap = byAi ?? (ins.kind === "append" ? appendSentence(base, ins.text) : ins.steps.reduce((t, k) => rewrite(t, k, { price, region }), base));
    await saveCaptions(deps, ctx, item.id, (c) => ({ ...c, [p.defaultLanguage]: cap }));
    return sayHere(who, { text: `${ins.kind === "append" ? changeIntro([], false) : changeIntro(ins.steps, !!price)}\n“${cap}”${await recheck(deps, ctx, item.id)}`, postId: item.id, buttons: AFTER_CHANGE_BUTTONS, undo: before });
  } catch (e) {
    const msg = fail(e);
    if (!msg) throw e;
    return sayHere(who, { text: `⚠️ ${msg}` });
  }
}

