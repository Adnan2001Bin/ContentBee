/* What the bot does with an update (api.md §2.9, security.md §3). A chat is trusted only through an active link of an
   active member; the member's role is read again on every update and every action calls the same service as the
   web app (approve, reject, reschedule, save, new image, retry), so the rules, the audit (via "telegram") and the
   post's state are one. A button is answered once: the first tap claims the message (`telegramRepo.claim`), and a
   repeated or simultaneous tap is told it was already answered. Unlinked chats only get the linking instructions. */
import type { FastifyRequest } from "fastify";
import { membersRepo, postsRepo, productsRepo, systemRepo, telegramRepo, withSystem, withWorkspace, type ScopedTx } from "@contentbee/db";
import { BRAND } from "@contentbee/shared/brand";
import { captionPrice } from "@contentbee/shared/rules/business-kind";
import { inSentence } from "@contentbee/shared/rules/region";
import { roleLabel } from "@contentbee/shared/rules/roles";
import { editWords } from "@contentbee/shared/rules/captions";
import { rewrite } from "@contentbee/shared/rules/studio";
import { textGroups, undoneTexts, undoTexts, versionTexts, type TextGroup } from "@contentbee/shared/rules/writing";
import { textEdit } from "../services/ai";
import { needsPersonText } from "@contentbee/shared/rules/review";
import {
  AFTER_CHANGE_BUTTONS, appendSentence, changeIntro, keepWhen, normalizeLinkCode, parseInstruction, reasonButtons, timeOptions, videoReplyButtons,
} from "@contentbee/shared/rules/telegram";
import { languages } from "@contentbee/shared/markets/languages";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import type { BillingPeriod, ContentItem, Role, TelegramButton, WallTime } from "@contentbee/shared/types";
import { keyboard, mayUse, parseCallback, place, platformNames, textWithLink, type Bot, type Chat, type Outgoing, type Place } from "@contentbee/telegram";
import { HttpError } from "../errors";
import type { WorkspaceCtx } from "../plugins/contract";
import { audit, type ServiceDeps } from "../services/common";
import * as automation from "../services/automation";
import * as comments from "../services/comments";
import { commentTexts, fillText } from "@contentbee/shared/rules/comments";
import * as posts from "../services/posts";
import * as pub from "../services/publishing";
import { hashCode } from "../services/telegram";
import { cancelTap, chatTyped, confirmTap } from "./chat";
import { beforeActing, currentRun } from "./run";
import { chatTexts } from "@contentbee/shared/rules/telegram-chat";
import { uiLanguage } from "@contentbee/ai";

/* ---------- Telegram's update (only the fields we read) ---------- */
export type TgUser = { id: number; is_bot?: boolean; first_name?: string; username?: string };
export type TgMessage = { message_id: number; chat: { id: number; type: string }; from?: TgUser; text?: string; reply_to_message?: { message_id: number } };
export type TgUpdate = { update_id: number; message?: TgMessage; callback_query?: { id: string; from: TgUser; message?: TgMessage; data?: string } };

/** (A6 fix) Every bot string comes from the texts per interface language (shared/rules/telegram-chat.ts; English is
 *  the only interface language today). */
const T = () => chatTexts(uiLanguage());
export const HOW_TO_LINK = chatTexts("en").howToLink;
/** (V1) Said when an old "New video" button is tapped: ContentBee doesn't make videos any more. */
export const NO_VIDEO_MAKER = `${BRAND.name} doesn't make videos. Upload your own video in the editor and it goes out as it is.`;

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
    await bot.d.client.send({ chatId: m.chat.id, text: T().privateOnly }).catch(() => {});
    return;
  }
  const text = m.text.trim();
  const code = normalizeLinkCode(text);
  if (code) return linkChat(deps, bot, m.from, m.chat.id, code, req);
  const links = await withSystem(deps.db, (s) => systemRepo.telegramLinksForUser(s, m.from!.id));
  const here = links.filter((l) => l.chatId === m.chat.id);
  if (!here.length) {
    await bot.d.client.send({ chatId: m.chat.id, text: /^\/start\s+\S/i.test(text) ? T().badCode : T().howToLink }).catch(() => {});
    return;
  }
  if (/^\/(start|help)\b/i.test(text)) {
    const names = here.map((l) => l.workspaceName.trim() || T().unnamedWorkspace).join(", ");
    await bot.d.client.send({ chatId: m.chat.id, text: T().linkedTo(names) }).catch(() => {});
    return;
  }
  return typed(deps, bot, here, m.chat.id, m.from.id, text, req, m.reply_to_message?.message_id ?? null);
}

/* ---------- linking ---------- */

async function linkChat(deps: ServiceDeps, bot: Bot, from: TgUser, chatId: number, code: string, req: FastifyRequest) {
  const now = deps.clock.now();
  const say = (text: string) => bot.d.client.send({ chatId, text }).catch(() => {});
  if (tooManyTries(from.id, now.getTime())) return void (await say(T().tooManyCodes));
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
        const res = [await bot.say(p, chat, { kind: "system", text: T().linked(p.name, ctx.member.label, roleLabel(member.role as Role)) })];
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
    return void (await say(T().badCode));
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
  if (!ref || !where || chatId === undefined || where.chatId !== chatId) return void (await answer(T().buttonGone));
  const { workspaceId } = where;

  // Who is tapping, the stored message and the button; then the claim (one answer per message).
  type Ready = { kind: "ready"; member: membersRepo.MemberRow; chat: Chat; row: telegramRepo.MessageRow; b: TelegramButton } | { kind: "stop"; text: string };
  const ready = await withWorkspace(deps.db, workspaceId, async (s): Promise<Ready> => {
    const who = await memberOf(s, chatId, q.from.id);
    if (!who) return { kind: "stop", text: T().notLinked };
    const row = await telegramRepo.getMessage(s, ref.messageId);
    const b = (row?.buttons as TelegramButton[] | null)?.[ref.index];
    if (!row || !b) return { kind: "stop", text: T().buttonGone };
    if (!mayUse(who.member.role, b.action)) return { kind: "stop", text: T().roleCant(roleLabel(who.member.role as Role)) };
    const claimed = await telegramRepo.claim(s, row.id, { tone: "info", text: "…", at: deps.clock.now().toISOString() });
    if (!claimed) return { kind: "stop", text: T().alreadyAnswered };
    return { kind: "ready", ...who, row, b };
  });
  if (ready.kind === "stop") return void (await answer(ready.text));

  const { member, chat, row, b } = ready;
  const ctx = asCtx(workspaceId, member, req);
  // (A6 real-bot test) A tapped text message keeps what happened in the chat ("Undone…", "Kept 18:00", "Cancelled…"):
  // its words get the result line and its buttons go (a link button stays). A preview (often a photo) only loses its
  // buttons; what happened follows as the next message.
  const clear = async (done?: string) => {
    if (!row.tgMessageId) return;
    const cleared = () => bot.d.client.clearButtons(chatId, row.tgMessageId!).catch(() => {});
    // a message with a photo or video has a caption, not text (Telegram refuses editMessageText there): buttons only
    if (row.kind === "preview" || row.imageMediaId || !done) return cleared();
    const link = (row.link as { href: string; label: string } | null) ?? null;
    await bot.d.client.editText(chatId, row.tgMessageId, `${textWithLink(row.text, link, bot.d.appOrigin)}\n\n${done}`, keyboard(row.id, [], chat.role, link, bot.d.appOrigin)).catch(cleared);
  };
  try {
    const r = await act(deps, bot, ctx, chat, row, b);
    await withWorkspace(deps.db, workspaceId, (s) => telegramRepo.setDone(s, row.id, { tone: r.tone, text: r.done, at: deps.clock.now().toISOString() }));
    await clear(r.done);
    await answer(r.toast ?? r.done);
    await bot.deliver(r.out);
    if (r.after) await r.after();
  } catch (e) {
    const msg = fail(e);
    if (msg) {
      // The app said no (already approved there, a time in the past…): the buttons go, the reason stays.
      await withWorkspace(deps.db, workspaceId, (s) => telegramRepo.setDone(s, row.id, { tone: "no", text: `⚠️ ${msg}`, at: deps.clock.now().toISOString() }));
      await clear(`⚠️ ${msg}`);
      await answer(msg);
      return;
    }
    // Something broke on our side: let them tap again.
    await withWorkspace(deps.db, workspaceId, (s) => telegramRepo.setDone(s, row.id, null)).catch(() => {});
    await answer(T().somethingWrong);
    throw e;
  }
}

export type Acted = { tone: "ok" | "no" | "info"; done: string; toast?: string; out: Outgoing[]; after?: () => Promise<unknown> };

/** Stores bot messages in the workspace and returns them for sending. */
export function inWs<T>(deps: ServiceDeps, workspaceId: string, fn: (p: Place) => Promise<T>) {
  return withWorkspace(deps.db, workspaceId, async (s) => fn(await place(s, deps.clock)));
}

/** (I1) An old card's "New image" tapped while the image engine is off. */
const NO_IMAGE_ENGINE = `${BRAND.name} doesn't make images: your posts use your own photos, exactly as you upload them. Add or change the photo in the app.`;

async function act(deps: ServiceDeps, bot: Bot, ctx: WorkspaceCtx, chat: Chat, row: telegramRepo.MessageRow, b: TelegramButton): Promise<Acted> {
  const ws = ctx.workspaceId;
  const t = T();
  const postId = row.postId;
  const needPost = () => {
    if (!postId) throw new HttpError("not_found", "That post no longer exists.");
    return postId;
  };
  // (A8) The video maker's buttons, only with VIDEO_MAKER_ENABLED (the switch below sends them here).
  const videoMakerButton = async (action: TelegramButton["action"]): Promise<Acted> => {
    switch (action) {
      case "new_video": {
        // (A8) The video engine renders on the worker (role checked fresh by the caller); the video comes to this chat.
        const id = needPost();
        const started = await automation.newVideoFromTelegram(deps, ctx, id);
        // (A8 re-test 3) the tap used up the preview's buttons: while the video is made the post can still be decided
        const buttons = videoReplyButtons({ inReview: await inReview(deps, ws, id), newVideo: false });
        if (started) {
          const out = await inWs(deps, ws, async (p) => [await bot.say(p, chat, { text: t.videoMaking, postId: id, buttons, link: { href: `/app/studio/${id}/video`, label: t.videoLink } })]);
          return { tone: "info", done: t.videoMakingDone, out };
        }
        const out = await inWs(deps, ws, async (p) => [await bot.say(p, chat, { text: t.videoInApp, postId: id, buttons, link: { href: `/app/studio/${id}/video`, label: t.videoLink } })]);
        return { tone: "info", done: t.videoDone, out };
      }
      case "use_video": {
        // (A8 re-test) the new video goes on the post (the same as the app's "Use the new video")
        const item = await automation.useVideo(deps, ctx, needPost());
        // (A8 re-test 3) Approve / Reject (and another try) come back with the reply while the post waits
        const out = await inWs(deps, ws, async (p) => [await bot.say(p, chat, { text: t.videoUsed(item.title), postId: item.id, buttons: videoReplyButtons({ inReview: item.status === "review", newVideo: true }) })]);
        return { tone: "ok", done: t.videoUsedDone, out };
      }
      case "keep_video": {
        const item = await automation.keepVideo(deps, ctx, needPost());
        // (A8 re-test 2) the preview's own button was used up: another try is one tap away; (A8 re-test 3) and while the
        // post waits, Approve / Reject too
        const out = await inWs(deps, ws, async (p) => [await bot.say(p, chat, { text: t.videoKept(item.title), postId: item.id, buttons: videoReplyButtons({ inReview: item.status === "review", newVideo: true }) })]);
        return { tone: "info", done: t.videoKeptDone, out };
      }
      default:
        throw new HttpError("invalid", "That button doesn't work any more.");
    }
  };
  switch (b.action) {
    case "approve": {
      const item = await posts.approve(deps, ctx, needPost(), "telegram");
      const others = await closeOtherPreviews(deps, bot, ws, item.id, row.id, "✅ Approved");
      const out = await inWs(deps, ws, async (p) => [await bot.say(p, chat, { text: t.approved(item.title, inSentence(p.fmt.when(item.scheduledAt)), platformNames(item.platforms)) })]);
      return { tone: "ok", done: t.approvedDone, out, after: others };
    }
    case "approve_text": {
      // (I1) approved without the photo: a text post on the platforms that take one (the rest are skipped and said so)
      const item = await posts.approveWithoutMedia(deps, ctx, needPost(), "telegram");
      const others = await closeOtherPreviews(deps, bot, ws, item.id, row.id, "✅ Approved as a text post");
      const out = await inWs(deps, ws, async (p) => [await bot.say(p, chat, { text: `✅ Approved “${item.title}” as a text post. It goes out ${inSentence(p.fmt.when(item.scheduledAt))} on ${platformNames(item.platforms)} only.` })]);
      return { tone: "ok", done: "✅ Approved as a text post", out, after: others };
    }
    case "reject": {
      const id = needPost();
      const out = await inWs(deps, ws, async (p) => [await bot.say(p, chat, { text: t.rejectWhy, postId: id, buttons: reasonButtons(p.category) })]);
      return { tone: "info", done: t.rejecting, toast: t.tellWhy, out };
    }
    case "reason": {
      const item = await posts.reject(deps, ctx, needPost(), b.value ?? "", "telegram");
      const others = await closeOtherPreviews(deps, bot, ws, item.id, row.id, "❌ Rejected");
      const out = await inWs(deps, ws, async (p) => [await bot.say(p, chat, { text: t.rejected(item.title, b.value ?? "") })]);
      return { tone: "no", done: t.rejectedDone(b.value ?? ""), out, after: others };
    }
    case "edit":
    case "edit_again": {
      const item = await posts.get(deps, ctx, needPost());
      const out = await inWs(deps, ws, async (p) => [await bot.say(p, chat, { text: t.editAsk(item.title), postId: item.id })]);
      return { tone: "info", done: t.editWaiting, toast: t.editToast, out };
    }
    case "new_image": {
      // (I1) the image engine is off (the default): an old card's "New image" points to the owner's own photo instead
      if (!deps.imageEngine) {
        const id = needPost();
        const out = await inWs(deps, ws, async (p) => [await bot.say(p, chat, { text: NO_IMAGE_ENGINE, postId: id, link: { href: `/app/studio/${id}`, label: "Add a photo" } })]);
        return { tone: "info", done: "📷 Add your photo in the app", out };
      }
      // (A7) The image engine, the same as the app's "Another image" (role checked fresh by the caller).
      const id = needPost();
      const made = await posts.newImageNow(deps, ctx, id, "telegram");
      const out = await inWs(deps, ws, async (p) => {
        const post = await postsRepo.get(p.s, id);
        const o = await bot.preview(p, chat, id, made.image ? t.newImageMade(made.image, String(post?.score ?? "–")) : t.newImageLine(String(post?.score ?? "–")), made.seed);
        return o ? [o] : [];
      });
      return { tone: "info", done: t.newImageDone, out };
    }
    case "use_video":
    case "keep_video":
    case "new_video":
      // (V1, owner decision 2026-12-20) the video maker is off: a button on an old message points to the upload
      if (!deps.videoMaker) {
        const id = needPost();
        const out = await inWs(deps, ws, async (p) => [await bot.say(p, chat, { text: NO_VIDEO_MAKER, postId: id, buttons: videoReplyButtons({ inReview: await inReview(deps, ws, id), newVideo: false }), link: { href: `/app/studio/${id}`, label: "Open the editor" } })]);
        return { tone: "info", done: "🎬 Upload your video in the editor", out };
      }
      return videoMakerButton(b.action);
    case "change_time": {
      const item = await posts.get(deps, ctx, needPost());
      if (["publishing", "published"].includes(item.status)) throw new HttpError("conflict", "It's already out, so the time can't change.");
      const out = await inWs(deps, ws, async (p) => {
        const options = timeOptions(p.nowWall, item.scheduledAt, (t) => p.fmt.when(t));
        return [await bot.say(p, chat, options.length ? { text: t.whenOut, postId: item.id, buttons: options } : { text: t.pickInApp, link: { href: `/app/studio/${item.id}`, label: t.openInApp } })];
      });
      return { tone: "info", done: t.pickingTime, out };
    }
    case "time": {
      const item = await posts.reschedule(deps, ctx, needPost(), b.value as WallTime, "telegram");
      const label = await inWs(deps, ws, async (p) => p.fmt.when(item.scheduledAt));
      // (A6 real-bot test) "↩️ Keep …" after a move says it was kept; a picked time says where it moved.
      const kept = b.label.startsWith(t.keep("").trim());
      return { tone: "ok", done: kept ? t.kept(label) : t.movedTo(label), out: [] };
    }
    case "undo": {
      const before = row.undo as Record<string, string> | null;
      if (!before) throw new HttpError("conflict", "There's nothing to undo.");
      await saveCaptions(deps, ctx, needPost(), (_, pf) => undoneTexts(before, pf));
      return { tone: "info", done: t.undone, out: [] };
    }
    case "retry": {
      const id = needPost();
      const all = (await pub.jobs(deps, ctx)).filter((j) => j.postId === id && j.state === "failed");
      // (X1 round 9) a browser post we pressed Publish on but couldn't confirm is never posted again from Telegram
      const failed = all.filter((j) => !j.needsCheck);
      if (!failed.length && all.length) throw new HttpError("conflict", `We pressed Publish but couldn't confirm the post. Check your page, then choose “It's there” or “Post again” in ${BRAND.name} (Queue).`);
      if (!failed.length) throw new HttpError("conflict", "Nothing failed on this post any more.");
      for (const j of failed) await pub.retry(deps, ctx, j.id, false);
      const out = await inWs(deps, ws, async (p) => [await bot.say(p, chat, { text: t.retrying, link: { href: "/app/queue", label: t.openQueue } })]);
      return { tone: "ok", done: t.retryingDone, out };
    }
    case "missed_now":
    case "missed_next":
    case "missed_skip": {
      // (R0) the same service as the app's three choices (role checked again: publish)
      const choice = b.action === "missed_now" ? "post_now" : b.action === "missed_next" ? "next_time" : "skip";
      const r = await pub.missed(deps, ctx, needPost(), choice, "telegram");
      const done = await inWs(deps, ws, async (p) => pub.missedDone(p.defaultLanguage, choice, r.post.title, p.fmt.when(r.post.scheduledAt)));
      return { tone: choice === "skip" ? "info" : "ok", done, out: [] };
    }
    case "reconnect": {
      const out = await inWs(deps, ws, async (p) => [await bot.say(p, chat, { text: t.secureLink, link: { href: "/app/accounts", label: t.secureLinkLabel } })]);
      return { tone: "info", done: t.linkSent, out };
    }
    case "remind_later":
      await withWorkspace(deps.db, ws, (s) => audit(s, ctx, "telegram.snoozed", "Snoozed a reconnect reminder", undefined, "telegram"));
      return { tone: "info", done: t.snoozed, out: [] };
    case "open":
      return { tone: "info", done: "", out: [] };
    // (A6) A chat action the member confirms: parsed again, the role checked again, then the same services.
    case "confirm":
      return confirmTap(deps, bot, ctx, chat, b.value);
    case "cancel":
      return cancelTap();
    // (R4) a new comment's reply: the same services as the app (role checked again: approve); never posted otherwise
    case "comment_approve": {
      const { comment } = await comments.approve(deps, ctx, b.value ?? "", {}, "telegram");
      const ct = commentTexts();
      return { tone: "ok", done: fillText(ct.approved, { author: comment.author, platform: platformNames([comment.platform]) }), out: [] };
    }
    case "comment_skip": {
      await comments.skip(deps, ctx, b.value ?? "", "telegram");
      return { tone: "info", done: commentTexts().skipped, out: [] };
    }
    case "comment_edit": {
      const ct = commentTexts();
      const view = (await comments.list(deps, ctx)).comments.find((c) => c.id === b.value);
      if (!view || !["suggested", "flagged", "failed"].includes(view.status)) throw new HttpError("conflict", "This comment was already decided.");
      const out = await inWs(deps, ws, async (p) => [await bot.say(p, chat, { text: `${fillText(ct.editAsk, { author: view.author })}${view.suggestion ? `\n\n${ct.suggestion} “${view.suggestion}”` : ""}`, undo: { comment: view.id } })]);
      return { tone: "info", done: "✏️ Waiting for your reply", out };
    }
  }
}

/** Whether the post still waits for approval (its reply then carries Approve / Reject). */
const inReview = (deps: ServiceDeps, workspaceId: string, postId: string) => withWorkspace(deps.db, workspaceId, async (s) => (await postsRepo.get(s, postId))?.status === "review");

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
export async function saveCaptions(deps: ServiceDeps, ctx: WorkspaceCtx, postId: string, next: (current: Record<string, string>, platform: PlatformId) => Record<string, string>): Promise<ContentItem> {
  const item = await posts.get(deps, ctx, postId);
  const versions = Object.fromEntries(
    item.platforms.map((pf) => {
      const v = item.versions?.[pf] ?? { captions: item.captions, hashtags: [], ratio: "" };
      return [pf, { ...v, captions: next(v.captions, pf) }];
    }),
  ) as Partial<Record<PlatformId, NonNullable<ContentItem["versions"]>[PlatformId]>>;
  return posts.save(deps, ctx, postId, { title: item.title, platforms: item.platforms, versions: versions as posts.Draft["versions"], scheduledAt: item.scheduledAt });
}

/** (LI1) Makes the asked change on each text of the post and saves them: the one the chat shows (the usual platforms
 *  share it, as before) and the own text of a platform with its own way of writing. `edit` answers null when nothing
 *  usable came of the change: that text stays as it was. Returns the text to show (null: nothing was saved) and the
 *  lines with the other texts that changed, for the same reply (the person may approve them right there). */
export async function changeTexts(
  deps: ServiceDeps,
  ctx: WorkspaceCtx,
  item: ContentItem,
  o: { from: string; to: string },
  edit: (g: TextGroup) => Promise<string | null>,
): Promise<{ shown: string | null; others: string }> {
  const made = await Promise.all(textGroups(versionTexts(item), o.from).map(async (g) => ({ ...g, text: await edit(g) })));
  const shown = made[0]?.text ?? null;
  if (shown == null) return { shown, others: "" };
  await saveCaptions(deps, ctx, item.id, (c, p) => {
    const text = made.find((g) => g.platforms.includes(p))?.text;
    return text == null ? c : { ...c, [o.to]: text };
  });
  return { shown, others: made.slice(1).flatMap((g) => (g.text == null ? [] : [`\n\n${T().ownText(platformNames(g.platforms))}\n“${g.text}”`])).join("") };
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

/** (R4) The reply a person typed for a comment (as a reply to the bot's ask): approved as written when the checks pass. */
async function commentTyped(deps: ServiceDeps, bot: Bot, asked: { workspaceId: string; commentId: string }, chatId: number, fromId: number, text: string, req: FastifyRequest) {
  const ws = asked.workspaceId;
  const who = await withWorkspace(deps.db, ws, async (s) => {
    const w = await memberOf(s, chatId, fromId);
    if (w) await bot.heard(await place(s, deps.clock), w.chat, text);
    return w;
  });
  if (!who) return void (await bot.d.client.send({ chatId, text: T().howToLink }).catch(() => {}));
  const sayHere = async (m: Parameters<Bot["say"]>[2]) => bot.deliver(await inWs(deps, ws, async (p) => [await bot.say(p, who.chat, m)]));
  if (!mayUse(who.member.role, "comment_approve")) return sayHere({ text: T().approverOnly(roleLabel(who.member.role as Role)) });
  try {
    const { comment } = await comments.approve(deps, asCtx(ws, who.member, req), asked.commentId, { text }, "telegram");
    return sayHere({ text: fillText(commentTexts().approved, { author: comment.author, platform: platformNames([comment.platform]) }), link: { href: "/app/approvals?tab=comments", label: commentTexts().title } });
  } catch (e) {
    const msg = fail(e);
    if (!msg) throw e;
    return sayHere({ text: `⚠️ ${msg}`, undo: { comment: asked.commentId } });
  }
}

async function typed(deps: ServiceDeps, bot: Bot, links: systemRepo.TelegramLinkHit[], chatId: number, fromId: number, text: string, req: FastifyRequest, replyTo: number | null = null) {
  // (R4) a reply to the bot's "write the reply" ask is the reply to that comment (approved as written, checked first)
  const asked = replyTo ? await withSystem(deps.db, (s) => systemRepo.telegramRepliedComment(s, chatId, replyTo)) : null;
  if (asked && links.some((l) => l.workspaceId === asked.workspaceId)) return commentTyped(deps, bot, asked, chatId, fromId, text, req);
  // (A6) A reply to one of the bot's post messages is about that post; otherwise the newest post message in the chat.
  const replied = replyTo ? await withSystem(deps.db, (s) => systemRepo.telegramRepliedPost(s, chatId, replyTo)) : null;
  const latest = replied && links.some((l) => l.workspaceId === replied.workspaceId) ? replied : await withSystem(deps.db, (s) => systemRepo.telegramLatestPostMessage(s, chatId));
  const target = latest && links.some((l) => l.workspaceId === latest.workspaceId) ? latest : null;
  const workspaceId = target?.workspaceId ?? links[0].workspaceId;
  const sayHere = async (who: { chat: Chat }, m: Parameters<Bot["say"]>[2]) => bot.deliver(await inWs(deps, workspaceId, async (p) => [await bot.say(p, who.chat, m)]));

  // (A6 fix) A retry of a queued update doesn't log the member's message twice.
  const run = currentRun();
  const logIt = !run || !run.stage;
  const who = await withWorkspace(deps.db, workspaceId, async (s) => {
    const w = await memberOf(s, chatId, fromId);
    if (w && logIt) await bot.heard(await place(s, deps.clock), w.chat, text, target?.postId ?? null);
    return w;
  });
  if (who && logIt) await run?.heard();
  if (!who) return void (await bot.d.client.send({ chatId, text: T().howToLink }).catch(() => {}));
  // (A6) The chat agent first, with the tools the member's role allows; the rule-based reading below when the AI is
  // off, over budget or failing.
  if (await chatTyped(deps, bot, workspaceId, who, target?.postId ?? null, text, req)) return;
  const t = T();
  if (!target) return sayHere(who, { text: t.nothingWaiting });
  if (!mayUse(who.member.role, "edit")) return sayHere(who, { text: t.approverOnly(roleLabel(who.member.role as Role)) });

  const ctx = asCtx(workspaceId, who.member, req);
  try {
    const item = await posts.get(deps, ctx, target.postId);
    const facts = await withWorkspace(deps.db, workspaceId, async (s) => {
      const p = await place(s, deps.clock);
      const prod = item.productId ? await productsRepo.get(s, item.productId) : null;
      return { p, price: prod ? captionPrice({ price: prod.price, priceKnown: prod.priceKnown, billingPeriod: prod.billingPeriod as BillingPeriod | null }, p.fmt.region, p.category, p.defaultLanguage) : null };
    });
    const { p, price } = facts;
    const ins = parseInstruction(text, { scheduledAt: item.scheduledAt, nowWall: p.nowWall, defaultLanguage: p.defaultLanguage, captionLanguages: p.captionLanguages });
    await withWorkspace(deps.db, workspaceId, (s) => audit(s, ctx, "telegram.asked", `Asked for a change on “${item.title}”: “${text.slice(0, 200)}”`, { type: "post", id: item.id }, "telegram"));
    if (ins.kind === "past") return sayHere(who, { text: t.pastToday });
    if (ins.kind === "time") {
      const was = item.scheduledAt;
      await beforeActing();
      const moved = await posts.reschedule(deps, ctx, item.id, ins.at, "telegram");
      return sayHere(who, { text: t.moved(moved.title, p.fmt.when(moved.scheduledAt)), postId: item.id, buttons: [{ label: t.keep(keepWhen(was, ins.at, p.fmt)), action: "time", value: was }] });
    }
    const region = p.fmt.region;
    const before = undoTexts(versionTexts(item));
    if (ins.kind === "translate") {
      const lang = languages.get(ins.lang);
      if (!ins.known) return sayHere(who, { text: t.notCaptionLanguage(lang.native) });
      await beforeActing();
      // A2: the text engine translates; the rule-based stand-in when the AI is off, over budget or down.
      const { shown, others } = await changeTexts(deps, ctx, item, { from: p.defaultLanguage, to: ins.lang }, async ({ text: base, platforms }) =>
        (item.versions?.[platforms[0]]?.captions ?? item.captions)[ins.lang] || (await textEdit(deps, ctx, { kind: "translate", text: "", source: base, lang: ins.lang, productId: item.productId, platforms })) || rewrite(base, "translate", { price, region, source: base }),
      );
      return sayHere(who, { text: `${t.inLanguage(lang.native, shown ?? "")}${others}${await recheck(deps, ctx, item.id)}`, postId: item.id, buttons: AFTER_CHANGE_BUTTONS, undo: before });
    }
    // A2: the typed change goes to the text engine as the person wrote it; parseInstruction's rules are the fallback.
    // A3 fix: "more professional" drops the emoji by code too (the model sometimes kept them).
    const calmerAsked = ins.kind === "rewrite" && ins.steps.includes("pro");
    await beforeActing();
    const { shown, others } = await changeTexts(deps, ctx, item, { from: p.defaultLanguage, to: p.defaultLanguage }, async ({ text: base, platforms }) => {
      const byAi = await textEdit(deps, ctx, { kind: "instruction", text: base, instruction: text, lang: p.defaultLanguage, productId: item.productId, platforms, calmer: calmerAsked });
      return byAi ?? editWords(base, p.category, (b) => (ins.kind === "append" ? appendSentence(b, ins.text) : ins.steps.reduce((t, k) => rewrite(t, k, { price, region }), b)));
    });
    return sayHere(who, { text: `${ins.kind === "append" ? changeIntro([], false) : changeIntro(ins.steps, !!price)}\n“${shown ?? ""}”${others}${await recheck(deps, ctx, item.id)}`, postId: item.id, buttons: AFTER_CHANGE_BUTTONS, undo: before });
  } catch (e) {
    const msg = fail(e);
    if (!msg) throw e;
    return sayHere(who, { text: `⚠️ ${msg}` });
  }
}

