/* Telegram with the AI (A6, specs/ai/architecture.md §12 and §20). A normal message goes to the chat agent with the
   tools the member's role allows; code checks its one call (Zod, the post and product ids it was given, days and
   times, the role read fresh) and runs it through the same services as the buttons (via "telegram"). Approve and
   reject stay buttons; automation questions get a link to the app. When the target post isn't the one the member is
   looking at (or isn't clear), code asks with buttons and acts only on a tap, which checks the role again. With the
   AI off, over budget or failing, the caller falls back to the rule-based reading (`parseInstruction`). */
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { AiError, chatTurn, loadBrain, uiLanguage, type ChatAction, type ChatDecision, type ChatFacts, type ChatPost, type ChatTool } from "@contentbee/ai";
import { postsRepo, productsRepo, withWorkspace, type membersRepo } from "@contentbee/db";
import { BRAND } from "@contentbee/shared/brand";
import { languages } from "@contentbee/shared/markets/languages";
import { instantToWallTime } from "@contentbee/shared/rules/format";
import { captionPrice } from "@contentbee/shared/rules/business-kind";
import { needsPersonText } from "@contentbee/shared/rules/review";
import { forbiddenText, roleLabel } from "@contentbee/shared/rules/roles";
import { rewrite } from "@contentbee/shared/rules/studio";
import { editProblem, editWords, lengthIntent } from "@contentbee/shared/rules/captions";
import { AFTER_CHANGE_BUTTONS, appendSentence, changeIntro, keepWhen, parseInstruction } from "@contentbee/shared/rules/telegram";
import { approvalTarget, CHAT_LIMITS, chatAllowed, chatTexts, matchPosts, type SearchPost } from "@contentbee/shared/rules/telegram-chat";
import { waitingForApproval } from "@contentbee/shared/rules/posts";
import { undoTexts, versionTexts } from "@contentbee/shared/rules/writing";
import type { BillingPeriod, Role, TelegramButton, WallTime } from "@contentbee/shared/types";
import { dailyText, mayUse, mayUseTool, place, platformNames, toolsFor, weeklyText, type Bot, type Chat, type Outgoing, type Place } from "@contentbee/telegram";
import { HttpError } from "../errors";
import type { WorkspaceCtx } from "../plugins/contract";
import { aiOn, textEdit } from "../services/ai";
import { audit, type ServiceDeps } from "../services/common";
import * as posts from "../services/posts";
import { asCtx, changeTexts, inWs, recheck, type Acted } from "./handle";
import { beforeActing, runKey } from "./run";


/** A quick call: the member waits for the answer, so the AI gets 20 s before the rule-based reading answers. */
const CHAT_TIMEOUT_MS = 20_000;
/** How many posts the agent sees: the one the member looks at, then (A6 real-bot test) the ones code found by the
 *  message's words among every post the member can see, then the coming ones. */
const MAX_POSTS = 8;
/** At most this many found posts go to the agent (the best matches). */
const MAX_MATCHES = 4;
/** A code-written list of posts shows at most this many lines (then "the next 8 of 12" and the calendar link). */
const LIST_MAX = 8;
const LIST_DAYS = 14;
const MAX_PRODUCTS = 20;
const LIVE = ["idea", "draft", "review", "approved", "scheduled", "failed"];

/* ---------- the per-chat limit (in memory, one API process; B12 moves it to Redis) ---------- */
const recent = new Map<number, number[]>();
export const resetChatLimits = () => recent.clear();
function allowed(chatId: number, now: number, limits = CHAT_LIMITS) {
  const times = recent.get(chatId) ?? [];
  recent.set(chatId, times);
  return chatAllowed(times, now, limits);
}

type Who = { member: membersRepo.MemberRow; chat: Chat };

const STATUS: Record<string, string> = { idea: "idea (no caption yet)", draft: "draft", review: "waiting for approval", approved: "approved", scheduled: "scheduled", publishing: "publishing", published: "published", failed: "failed" };

const uiOf = () => uiLanguage();

/** The words a post may be named by, for code's search (the region's weekday and month names). */
function searchable(p: Place, r: postsRepo.PostWithVersions, productName: (id: string | null) => string | null): SearchPost {
  const wall = r.scheduledAt ? instantToWallTime(r.scheduledAt, p.tz) : null;
  return {
    id: r.id,
    title: r.title,
    product: productName(r.productId),
    pillar: r.pillar,
    step: r.step,
    weekdays: wall ? [p.fmt.weekday(wall, "long"), p.fmt.weekday(wall, "short")] : [],
    months: wall ? [p.fmt.date(wall, { month: "long" }), p.fmt.date(wall, { month: "short" })] : [],
    dayOfMonth: wall ? p.fmt.dayNumber(wall) : null,
  };
}

/** Words that never name a post: the interface language's command words and the registry's common words of the
 *  interface and caption languages. */
const ignoredWords = (p: Place) => [...chatTexts(uiOf()).searchIgnore, ...[uiOf(), ...p.captionLanguages].flatMap((c) => (languages.has(c) ? (languages.facts(c)?.common ?? []) : []))];

/** Everything the agent may know for this message, read inside the workspace: posts the member can see (P1 = the
 *  one they look at), products that may be promoted, the brain block. */
async function loadChat(deps: ServiceDeps, workspaceId: string, who: Who, focusId: string | null, message: string): Promise<{ facts: ChatFacts; brain: string; states: Map<string, string>; hits: string[] }> {
  return withWorkspace(deps.db, workspaceId, async (s) => {
    const p = await place(s, deps.clock);
    const now = deps.clock.now();
    const dayStart = new Date(now.getTime() - 864e5);
    const upcoming = (await postsRepo.list(s, { statuses: LIVE, from: dayStart, to: new Date(now.getTime() + 21 * 864e5) })).filter((x) => x.id !== focusId);
    const focus = focusId ? await postsRepo.get(s, focusId) : null;
    // (A6 real-bot test) Code searches every post the member can see (not only the nearest), so "the thank-you post"
    // two weeks out reaches the agent; the prompt stays small (the best few matches).
    const allProducts = await productsRepo.list(s);
    const productName = (id: string | null) => (id ? (allProducts.find((x) => x.id === id)?.name ?? null) : null);
    const visible = await postsRepo.list(s, { statuses: LIVE });
    const found = matchPosts(message, visible.map((r) => searchable(p, r, productName)), ignoredWords(p));
    const matchedIds = new Set(found.hits.slice(0, MAX_MATCHES).map((x) => x.id));
    const matched = found.hits.slice(0, MAX_MATCHES).map((x) => visible.find((r) => r.id === x.id)!).filter((r) => r.id !== focusId);
    const rows = [...(focus ? [focus] : []), ...matched, ...upcoming.filter((r) => !matchedIds.has(r.id))].slice(0, MAX_POSTS);
    const list: ChatPost[] = rows.map((r, i) => {
      const wall = r.scheduledAt ? instantToWallTime(r.scheduledAt, p.tz) : null;
      const caption = ((r.versions[0]?.captions ?? {}) as Record<string, string>)[p.defaultLanguage] ?? "";
      return {
        ref: `P${i + 1}`,
        id: r.id,
        title: r.title,
        when: wall ? `${p.fmt.when(wall)} (${wall.replace("T", " ")})` : "no time yet",
        day: wall ? wall.slice(0, 10) : null,
        status: STATUS[r.status] ?? r.status,
        platforms: platformNames(r.versions.map((v) => v.platform)),
        focus: !!focus && r.id === focus.id,
        ...(matchedIds.has(r.id) ? { match: true } : {}),
        ...(focus && r.id === focus.id ? { caption } : {}),
      };
    });
    const products = allProducts.filter((x) => x.promote !== false && x.stock !== 0).slice(0, MAX_PRODUCTS).map((x, i) => ({ ref: `R${i + 1}`, id: x.id, name: x.name }));
    const today = p.nowWall.slice(0, 10);
    const calendar = Array.from({ length: 14 }, (_, i) => {
      const d = new Date(Date.parse(`${today}T00:00:00Z`) + i * 864e5).toISOString().slice(0, 10);
      return `${d} ${p.fmt.weekday(d, "long")}${i === 0 ? " (today)" : i === 1 ? " (tomorrow)" : ""}`;
    });
    const brain = await loadBrain(s);
    return {
      brain: brain.text,
      states: new Map(rows.map((r) => [r.id, r.status])),
      // (A8 browser test) the posts the message names by code, best first (the approve/reject reply targets them)
      hits: found.hits.slice(0, MAX_MATCHES).map((x) => x.id),
      facts: {
        uiLanguage: uiOf(),
        role: roleLabel(who.member.role as Role),
        // (I1) "new image" only while the image engine is on
        tools: toolsFor(who.member.role).filter((x) => x !== "new_image" || deps.imageEngine) as ChatTool[],
        now: `${p.fmt.when(p.nowWall)} (${p.nowWall.replace("T", " ")})`,
        today,
        nowWall: p.nowWall,
        calendar,
        captionLanguages: p.captionLanguages.map((code) => ({ code, default: code === p.defaultLanguage })),
        posts: list,
        products,
        message,
        search: { words: found.words, matched: found.hits.length, total: visible.length },
      },
    };
  });
}

/** The chat agent's turn. False: the AI is off, over budget or failing (the caller uses the rule-based reading). */
export async function chatTyped(deps: ServiceDeps, bot: Bot, workspaceId: string, who: Who, focusId: string | null, text: string, req: FastifyRequest): Promise<boolean> {
  if (!aiOn(deps)) return false;
  const t = chatTexts(uiOf());
  const say = async (m: Parameters<Bot["say"]>[2]) => bot.deliver(await inWs(deps, workspaceId, async (p) => [await bot.say(p, who.chat, m)]));
  if (!allowed(who.chat.chatId, deps.clock.now().getTime())) {
    await say({ text: t.slowDown });
    return true;
  }
  const ctx = asCtx(workspaceId, who.member, req);
  const { facts, brain, states, hits } = await loadChat(deps, workspaceId, who, focusId, text);
  let decision;
  try {
    decision = (await chatTurn(deps.ai, { workspaceId, memberId: who.member.id, requestId: String(req.id) }, facts, brain, { signal: AbortSignal.timeout(CHAT_TIMEOUT_MS) })).decision;
  } catch (e) {
    if (e instanceof AiError) return false;
    throw e;
  }
  await withWorkspace(deps.db, workspaceId, (s) => audit(s, ctx, "telegram.asked", `Asked ${BRAND.name}: “${text.slice(0, 200)}”`, focusId ? { type: "post", id: focusId } : undefined, "telegram"));
  const role = who.member.role as Role;
  try {
    switch (decision.kind) {
      case "refused":
        // A tool the role doesn't allow (the model was never offered it): nothing happens.
        await say({ text: forbiddenText(role, "edit") });
        return true;
      case "reply":
        await reply(deps, bot, workspaceId, who, focusId, decision, facts, states, hits);
        return true;
      case "ask_post": {
        const buttons: TelegramButton[] = decision.candidates.map((id) => {
          const x = facts.posts.find((p) => p.id === id)!;
          return { label: `${x.title.slice(0, 40)} · ${x.when.replace(/ \(.*\)$/, "")}`, action: "confirm", value: JSON.stringify({ ...decision.action, tool: decision.tool, postId: id }) };
        });
        // (A6 real-bot test) No post has the message's words: say so, never "it isn't in your plan".
        await say({ text: decision.noMatch ? t.noMatch : t.askPost, buttons: [...buttons, { label: t.no, action: "cancel" }], ...(decision.noMatch ? { link: { href: "/app/calendar", label: t.calendarLink } } : {}) });
        return true;
      }
      case "act": {
        const a = decision.action;
        if (!mayUseTool(role, a.tool)) {
          await say({ text: forbiddenText(role, "edit") });
          return true;
        }
        if (!decision.focus && "postId" in a && a.tool !== "explain") {
          const x = facts.posts.find((p) => p.id === a.postId)!;
          const when = a.tool === "change_time" ? await inWs(deps, workspaceId, async (p) => p.fmt.when(`${a.day ?? x.day ?? p.nowWall.slice(0, 10)}T${a.time}`)) : undefined;
          await say({ text: t.confirm(x.title, x.when.replace(/ \(.*\)$/, ""), t.what[a.tool]({ change: a.tool === "edit_post" ? a.change : undefined, when })), postId: a.postId, buttons: [{ label: t.yes, action: "confirm", value: JSON.stringify(a) }, { label: t.no, action: "cancel" }] });
          return true;
        }
        await bot.deliver(await runAction(deps, bot, ctx, who.chat, a));
        return true;
      }
    }
  } catch (e) {
    const msg = e instanceof HttpError ? e.message : null;
    if (!msg) throw e;
    await say({ text: `⚠️ ${msg}` });
    return true;
  }
}

/** One post as code writes it in a reply or a list: “Title” · time · status. */
const postLine = (t: ReturnType<typeof chatTexts>, x: Pick<ChatPost, "title" | "when">, state: string | undefined) => [`“${x.title}”`, x.when.replace(/ \(.*\)$/, ""), state ? (t.status[state] ?? state) : null].filter(Boolean).join(" · ");

/** Answers without an action: code's texts, the model's checked sentence only for "clarify", "not possible", "other",
 *  and (A6 fix) the posts it is about written by code (title, time and status, never the model's ids). */
async function reply(deps: ServiceDeps, bot: Bot, workspaceId: string, who: Who, focusId: string | null, d: Extract<ChatDecision, { kind: "reply" }>, facts: ChatFacts, states: Map<string, string>, hits: string[] = []) {
  const t = chatTexts(uiOf());
  const role = who.member.role as Role;
  const { reason, text } = d;
  const about = (d.posts ?? []).map((id) => facts.posts.find((p) => p.id === id)!).filter(Boolean);
  const out = await inWs(deps, workspaceId, async (p) => {
    // (A6 real-bot test) The model said a post isn't there, but it saw only some posts: code answers with the closest
    // (the matching ones, else the next ones) and the calendar; "none mentions" only when code searched them all.
    if (d.noMatch) {
      const search = facts.search;
      const matched = facts.posts.filter((x) => x.match);
      const closest = (matched.length ? matched : facts.posts.filter((x) => !x.focus)).slice(0, 3);
      const head = search && search.words.length && !search.matched ? t.noneMatches(search.words.join(" "), search.total) : t.noMatch;
      const lines = closest.length ? `\n${closest.map((x) => `• ${postLine(t, x, states.get(x.id))}`).join("\n")}` : "";
      return [await bot.say(p, who.chat, { text: `${head}${lines}`, link: { href: "/app/calendar", label: t.calendarLink } })];
    }
    if (reason === "automation") return [await bot.say(p, who.chat, { text: t.automation, link: { href: "/app/automation", label: t.automationLink } })];
    if (reason === "approve_or_reject") {
      if (!mayUse(role, "approve")) return [await bot.say(p, who.chat, { text: forbiddenText(role, "approve") })];
      // (A8 browser test) the post the message names wins over the one the chat was looking at
      const waiting = (await postsRepo.list(p.s, { statuses: ["review"] })).filter((x) => !x.changesRequested).map((x) => x.id);
      const pick = approvalTarget({ named: about.map((x) => x.id), matches: hits, focus: focusId, waiting });
      if (!pick) return [await bot.say(p, who.chat, { text: t.nothingToApprove })];
      if (!pick.waiting) {
        const x = await postsRepo.get(p.s, pick.id);
        if (x) return [await bot.say(p, who.chat, { text: t.notWaiting(x.title, x.changesRequested ? t.sentBack : (t.status[x.status] ?? x.status)), linkPostId: x.id })];
      }
      const intro = await bot.say(p, who.chat, { text: t.approveButtons });
      const preview = await bot.preview(p, who.chat, pick.id);
      return preview ? [intro, preview] : [intro];
    }
    // Something the member's role can't do (most often a change asked by an approver or viewer): the role's own text.
    if (reason === "not_possible" && !mayUse(role, "edit")) return [await bot.say(p, who.chat, { text: `${forbiddenText(role, "edit")} ${t.roleCan(role)}` })];
    const own = text.trim();
    const base = reason === "not_possible" ? t.notPossible : t.clarify;
    const choices = about.length ? `\n\n${t.postChoices(about.map((x) => postLine(t, x, states.get(x.id))))}` : "";
    return [await bot.say(p, who.chat, { text: own ? `${own}${choices}\n\n${t.help}` : `${base}${choices}\n\n${t.help}`, ...(about.length === 1 ? { linkPostId: about[0].id } : {}) })];
  });
  await bot.deliver(out);
}

/* ---------- running one checked action ---------- */

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const Id = z.string().uuid();
/** A confirmed action as stored on the button (code wrote it; parsed again on the tap). */
export const ChatActionSchema = z.discriminatedUnion("tool", [
  z.object({ tool: z.literal("edit_post"), postId: Id, change: z.string().min(1).max(300), language: z.string().max(8).nullable() }),
  z.object({ tool: z.literal("new_image"), postId: Id }),
  z.object({ tool: z.literal("create_post"), topic: z.string().min(1).max(120), productId: Id.nullable(), day: Day.nullable(), time: Time.nullable() }),
  z.object({ tool: z.literal("change_time"), postId: Id, day: Day.nullable(), time: Time }),
  z.object({ tool: z.literal("explain"), postId: Id }),
  z.object({ tool: z.literal("report"), period: z.enum(["today", "week"]) }),
  z.object({ tool: z.literal("list_posts"), which: z.enum(["coming", "waiting"]) }),
]);

/** The tap on a chat confirmation: the action is read again and the member's role (read fresh) checked again. */
export async function confirmTap(deps: ServiceDeps, bot: Bot, ctx: WorkspaceCtx, chat: Chat, value: string | undefined): Promise<Acted> {
  let a: ChatAction;
  try {
    a = ChatActionSchema.parse(JSON.parse(value ?? ""));
  } catch {
    throw new HttpError("invalid", "That button no longer works.");
  }
  if (!mayUseTool(ctx.member.role, a.tool)) throw new HttpError("permission_denied", forbiddenText(ctx.member.role, "edit"));
  const out = await runAction(deps, bot, ctx, chat, a);
  return { tone: "ok", done: chatTexts(uiOf()).confirmed, out };
}

export const cancelTap = (): Acted => ({ tone: "info", done: chatTexts(uiOf()).cancelled, out: [] });

/** Runs a checked action through the same services as the buttons and returns the bot's answer (stored, not sent). */
export async function runAction(deps: ServiceDeps, bot: Bot, ctx: WorkspaceCtx, chat: Chat, a: ChatAction): Promise<Outgoing[]> {
  const t = chatTexts(uiOf());
  const ws = ctx.workspaceId;
  const say = (m: Parameters<Bot["say"]>[2]) => inWs(deps, ws, async (p) => [await bot.say(p, chat, m)]);
  switch (a.tool) {
    case "edit_post":
      // (A6 fix) From here on a retry of this update never acts again (telegram/queue.ts).
      await beforeActing();
      return editPost(deps, bot, ctx, chat, a.postId, a.change, a.language);
    case "new_image": {
      // (I1) never offered while the image engine is off; a stray one points to the owner's own photo
      if (!deps.imageEngine) return say({ text: `${BRAND.name} doesn't make images: your posts use your own photos, exactly as you upload them. Add or change the photo in the app.`, postId: a.postId, link: { href: `/app/studio/${a.postId}`, label: "Add a photo" } });
      // (A7) The image engine, through the same service as the app and the button; the preview carries the new image.
      await beforeActing();
      const made = await posts.newImageNow(deps, ctx, a.postId, "telegram");
      const out = await inWs(deps, ws, async (p) => {
        const post = await postsRepo.get(p.s, a.postId);
        const line = made.image ? t.newImageMade(made.image, String(post?.score ?? "–")) : t.newImageLine(String(post?.score ?? "–"));
        const o = await bot.preview(p, chat, a.postId, line, made.seed);
        return o ? [o] : [];
      });
      return out;
    }
    case "create_post": {
      await beforeActing();
      // The update id is the new post's idempotency key: a second try of the same message finds the first post.
      const made = await posts.create(deps, ctx, { start: "ai", brief: a.topic, ...(a.productId ? { productId: a.productId } : {}), ...(a.day ? { date: a.day } : {}) }, runKey(), "telegram");
      let item = made;
      const target = a.day || a.time ? `${a.day ?? made.scheduledAt.slice(0, 10)}T${a.time ?? made.scheduledAt.slice(11, 16)}` : null;
      const nowWall = await inWs(deps, ws, async (p) => p.nowWall);
      if (target && target !== made.scheduledAt && target > nowWall) item = await posts.reschedule(deps, ctx, made.id, target as WallTime, "telegram");
      const job = await posts.generate(deps, ctx, item.id, a.topic).catch(() => null);
      const when = await inWs(deps, ws, async (p) => p.fmt.when(item.scheduledAt));
      return say({ text: t.created(item.title, when, !!job && job.status !== "done"), linkPostId: item.id, link: { href: `/app/studio/${item.id}`, label: t.openPost } });
    }
    case "change_time": {
      const item = await posts.get(deps, ctx, a.postId);
      if (["publishing", "published"].includes(item.status)) throw new HttpError("conflict", "It's already out, so the time can't change.");
      const nowWall = await inWs(deps, ws, async (p) => p.nowWall);
      const at = `${a.day ?? item.scheduledAt?.slice(0, 10) ?? nowWall.slice(0, 10)}T${a.time}` as WallTime;
      if (at <= nowWall) return say({ text: t.past });
      await beforeActing();
      const was = item.scheduledAt;
      const moved = await posts.reschedule(deps, ctx, item.id, at, "telegram");
      return inWs(deps, ws, async (p) => [await bot.say(p, chat, { text: t.moved(moved.title, p.fmt.when(moved.scheduledAt)), postId: item.id, buttons: was ? [{ label: t.keep(moved.scheduledAt ? keepWhen(was, moved.scheduledAt, p.fmt) : p.fmt.when(was)), action: "time", value: was }] : [] })]);
    }
    case "explain": {
      const item = await posts.get(deps, ctx, a.postId);
      const person = needsPersonText(item.review);
      return inWs(deps, ws, async (p) => [
        await bot.say(p, chat, { text: t.explain({ title: item.title, when: item.scheduledAt ? p.fmt.when(item.scheduledAt) : "no time yet", plan: item.plan ?? null, quality: person ? `⚠️ ${person}` : item.score != null ? `Quality ${item.score}/100` : "" }), linkPostId: item.id, link: { href: `/app/studio/${item.id}`, label: t.openPost } }),
      ]);
    }
    case "report":
      return inWs(deps, ws, async (p) => [await bot.say(p, chat, { text: a.period === "today" ? await dailyText(p) : await weeklyText(p), link: { href: "/app/analytics", label: t.fullReport } })]);
    case "list_posts":
      // (A6 real-bot test) Code writes the list (title · time · status) and says how many there are.
      return inWs(deps, ws, async (p) => {
        const now = deps.clock.now();
        const rows =
          a.which === "waiting"
            ? (await postsRepo.list(p.s, { statuses: ["review"] })).filter((x) => waitingForApproval({ status: "review", changesRequested: x.changesRequested }))
            : await postsRepo.list(p.s, { statuses: LIVE, from: now, to: new Date(now.getTime() + LIST_DAYS * 864e5) });
        if (!rows.length) return [await bot.say(p, chat, { text: t.listEmpty(a.which), link: { href: "/app/calendar", label: t.calendarLink } })];
        const shown = rows.slice(0, LIST_MAX);
        const lines = shown.map((r) => `• ${postLine(t, { title: r.title, when: r.scheduledAt ? p.fmt.when(instantToWallTime(r.scheduledAt, p.tz)) : "no time yet" }, r.status)}`);
        return [await bot.say(p, chat, { text: `${t.listHead(a.which, shown.length, rows.length)}\n${lines.join("\n")}`, link: a.which === "waiting" ? { href: "/app/approvals", label: t.openInApp } : { href: "/app/calendar", label: t.calendarLink } })];
      });
  }
}

/** The caption change the agent asked for: the text engine (or a translation), checked by the same gate as the app;
 *  the rule-based rewrite when the AI can't. A post with no caption yet is written by the text engine instead. */
async function editPost(deps: ServiceDeps, bot: Bot, ctx: WorkspaceCtx, chat: Chat, postId: string, change: string, language: string | null): Promise<Outgoing[]> {
  const t = chatTexts(uiOf());
  const ws = ctx.workspaceId;
  const item = await posts.get(deps, ctx, postId);
  const { p, price } = await withWorkspace(deps.db, ws, async (s) => {
    const p = await place(s, deps.clock);
    const prod = item.productId ? await productsRepo.get(s, item.productId) : null;
    return { p: { defaultLanguage: p.defaultLanguage, captionLanguages: p.captionLanguages, nowWall: p.nowWall, region: p.fmt.region, category: p.category }, price: prod ? captionPrice({ price: prod.price, priceKnown: prod.priceKnown, billingPeriod: prod.billingPeriod as BillingPeriod | null }, p.fmt.region, p.category, p.defaultLanguage) : null };
  });
  const say = (m: Parameters<Bot["say"]>[2]) => inWs(deps, ws, async (pl: Place) => [await bot.say(pl, chat, m)]);
  const before = undoTexts(versionTexts(item));
  if (!item.captions[p.defaultLanguage]?.trim()) {
    await posts.generate(deps, ctx, item.id, change);
    return say({ text: t.writingCaption(item.title), linkPostId: item.id, link: { href: `/app/studio/${item.id}`, label: t.openPost } });
  }
  if (language && language !== p.defaultLanguage) {
    const name = languages.has(language) ? languages.get(language).native : language;
    if (!p.captionLanguages.includes(language)) return say({ text: t.notCaptionLanguage(name) });
    const { shown, others } = await changeTexts(deps, ctx, item, { from: p.defaultLanguage, to: language }, async ({ text: base, platforms }) =>
      (await textEdit(deps, ctx, { kind: "translate", text: "", source: base, lang: language, productId: item.productId, platforms })) || rewrite(base, "translate", { price, region: p.region, source: base }),
    );
    return say({ text: `${t.inLanguage(name, shown ?? "")}${others}${await recheck(deps, ctx, item.id)}`, postId: item.id, buttons: AFTER_CHANGE_BUTTONS, undo: before });
  }
  const ins = parseInstruction(change, { scheduledAt: item.scheduledAt, nowWall: p.nowWall, defaultLanguage: p.defaultLanguage, captionLanguages: p.captionLanguages });
  const calmerAsked = ins.kind === "rewrite" && ins.steps.includes("pro");
  // One known change ("shorter", "add the price"…) uses the same text-engine edit as the app's chips; anything else
  // goes as the member's instruction.
  const one = ins.kind === "rewrite" && ins.steps.length === 1 && ins.steps[0] !== "translate" ? ins.steps[0] : null;
  // (A8 re-test, an A6 regression) a typed change about the length ("a bit longer") is never added to the caption as a
  // sentence: the rule-based edit can only shorten, so a longer text the AI couldn't write is "nothing changed"
  const intent = ins.kind === "rewrite" ? null : lengthIntent(change);
  const ruled = (base: string) => editWords(base, p.category, (b) => (ins.kind === "rewrite" ? ins.steps.reduce((x, k) => rewrite(x, k, { price, region: p.region }), b) : intent === "shorter" ? rewrite(b, "shorter", { price, region: p.region }) : intent ? b : appendSentence(b, change)));
  // (A6 @live) Never say "here is a shorter version" of the same text: the rule-based rewrite when the AI's equals it;
  // nothing saved when that does too. (A8 re-test) Code checks the length moved the asked way and no call to action
  // was added, for the AI's text and the rule's alike.
  const kindOf = one ?? "instruction";
  const { shown, others } = await changeTexts(deps, ctx, item, { from: p.defaultLanguage, to: p.defaultLanguage }, async ({ text: base, platforms }) => {
    const byAi = await textEdit(deps, ctx, one ? { kind: one, text: base, lang: p.defaultLanguage, productId: item.productId, platforms } : { kind: "instruction", text: base, instruction: change, lang: p.defaultLanguage, productId: item.productId, platforms, calmer: calmerAsked });
    const fits = (x: string | null): x is string => !!x && x.trim() !== base.trim() && !editProblem(kindOf, base, x, change);
    if (fits(byAi)) return byAi;
    const cap = ruled(base);
    return fits(cap) ? cap : null;
  });
  if (shown == null) return say({ text: t.noChange, postId: item.id });
  const intro = ins.kind === "rewrite" ? changeIntro(ins.steps, !!price) : changeIntro([], false);
  return say({ text: `${intro}\n“${shown}”${others}${await recheck(deps, ctx, item.id)}`, postId: item.id, buttons: AFTER_CHANGE_BUTTONS, undo: before });
}

