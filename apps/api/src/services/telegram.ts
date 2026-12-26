/* Telegram for the web app (api.md §2.9, B9): the caller's link status, a one-time link code, their chat log and a
   test message. Taps and typed messages arrive at the webhook (../telegram/webhook.ts). */
import { createHash, randomBytes } from "node:crypto";
import { postsRepo, telegramRepo, withWorkspace, type ScopedTx } from "@contentbee/db";
import { BRAND } from "@contentbee/shared/brand";
import { instantToWallTime } from "@contentbee/shared/rules/format";
import { LINK_CODE_MINUTES, newLinkCode } from "@contentbee/shared/rules/telegram";
import type { TelegramMessage, WallTime } from "@contentbee/shared/types";
import type { Notice } from "@contentbee/engine";
import { place, type Chat } from "@contentbee/telegram";
import { HttpError } from "../errors";
import type { WorkspaceCtx } from "../plugins/contract";
import { type ServiceDeps } from "./common";
import { view } from "./workspace";

export const hashCode = (code: string) => createHash("sha256").update(`tg-link:${code}`).digest("hex");
export const botLink = (username: string, code?: string) => `https://t.me/${username}${code ? `?start=${code}` : ""}`;

/** Hands a notice to the bot after the change is committed; never fails the request. */
export function tell(deps: ServiceDeps, workspaceId: string, notice: Notice) {
  if (!deps.bot) return;
  void deps.bot.notify(workspaceId, notice).catch(() => {});
}

const NOT_SET_UP = "Telegram isn't set up on this server yet.";

export function status(deps: ServiceDeps, ctx: WorkspaceCtx): Promise<{ linked: boolean; bot: string | null }> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => ({ linked: !!(await telegramRepo.linkOf(s, ctx.member.id)), bot: deps.telegram?.username ?? null }));
}

/** A new code for the caller (10 minutes); they send it to the bot (the link opens the chat with it filled in). */
export function linkCode(deps: ServiceDeps, ctx: WorkspaceCtx): Promise<{ code: string; expiresAt: WallTime; bot: string; url: string }> {
  const bot = deps.telegram?.username;
  if (!bot || !deps.bot) throw new HttpError("invalid", NOT_SET_UP);
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const now = deps.clock.now();
    const code = newLinkCode((n) => randomBytes(n));
    const expires = new Date(now.getTime() + LINK_CODE_MINUTES * 60_000);
    await telegramRepo.addCode(s, ctx.member.id, hashCode(code), expires, now);
    const ws = await view(s, now);
    return { code, expiresAt: instantToWallTime(expires, ws.region.timezone), bot, url: botLink(bot, code) };
  });
}

const APPROVED = new Set(["scheduled", "approved", "publishing", "published"]);

/** Stored rows → the simulator's messages. An open preview shows what happened to its post in the app since. */
export async function toMessages(s: ScopedTx, rows: telegramRepo.MessageRow[], tz: string): Promise<TelegramMessage[]> {
  const ids = [...new Set(rows.filter((r) => r.kind === "preview" && !r.done && r.postId).map((r) => r.postId!))];
  const posts = new Map((ids.length ? await postsRepo.list(s, {}) : []).filter((p) => ids.includes(p.id)).map((p) => [p.id, p]));
  const wall = (d: Date | string) => instantToWallTime(new Date(d), tz);
  return rows.map((r): TelegramMessage => {
    const stored = r.done as telegramRepo.Done | null;
    let done = stored ? { tone: stored.tone, text: stored.text, at: wall(stored.at) } : undefined;
    const p = !done && r.kind === "preview" && r.postId ? posts.get(r.postId) : undefined;
    if (p && APPROVED.has(p.status)) done = { tone: "ok", text: "✅ Approved", at: wall(r.at) };
    else if (p && p.status === "draft" && p.changesRequested) done = { tone: "no", text: "❌ Sent back", at: wall(r.at) };
    return {
      id: r.id,
      kind: r.kind as TelegramMessage["kind"],
      at: wall(r.at),
      text: r.text,
      ...(r.postId ? { postId: r.postId } : {}),
      ...(r.linkPostId ? { linkPostId: r.linkPostId } : {}),
      ...(r.link ? { link: r.link as { href: string; label: string } } : {}),
      ...(r.buttons ? { buttons: r.buttons as TelegramMessage["buttons"] } : {}),
      ...(done ? { done } : {}),
      ...(r.undo ? { undo: r.undo as Record<string, string> } : {}),
      ...(r.imageSeed !== null ? { imageSeed: r.imageSeed } : {}),
    };
  });
}

/** The caller's chat log (empty when Telegram isn't linked, which the page shows as "link it"). */
export function messages(deps: ServiceDeps, ctx: WorkspaceCtx): Promise<TelegramMessage[]> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    if (!(await telegramRepo.linkOf(s, ctx.member.id))) return [];
    const ws = await view(s, deps.clock.now());
    return toMessages(s, await telegramRepo.messages(s, ctx.member.id), ws.region.timezone);
  });
}

/** "Send me a test message". */
export async function test(deps: ServiceDeps, ctx: WorkspaceCtx): Promise<{ sent: boolean }> {
  const bot = deps.bot;
  if (!bot) throw new HttpError("invalid", NOT_SET_UP);
  const out = await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const link = await telegramRepo.linkOf(s, ctx.member.id);
    if (!link) throw new HttpError("invalid", "Link Telegram first: open the bot and send your code.");
    const chat: Chat = { linkId: link.id, memberId: ctx.member.id, role: ctx.member.role, chatId: link.tgChatId };
    const p = await place(s, deps.clock);
    return bot.say(p, chat, { text: `👋 Hi ${ctx.member.label}! This is a test from ${BRAND.name} (${p.name}). Posts that need you will arrive here.` });
  });
  await bot.deliver([out]);
  return { sent: true };
}
