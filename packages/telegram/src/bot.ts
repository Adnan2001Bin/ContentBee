/* The bot's outgoing side (B9): who gets a message, writing it to the chat log, and sending it. Messages are stored
   first (inside the workspace's transaction), then sent after it commits; a failed send never undoes the change that
   caused it. A chat that blocked the bot loses its link and the workspace gets an in-app notice (the page then shows
   "not linked"). Used by the engine (published, failed, logins), the API (posts waiting, the webhook's replies) and
   the worker (reports). */
import { BRAND } from "@contentbee/shared/brand";
import { trendPostLine } from "@contentbee/shared/rules/trend-check";
import { auditRepo, automationRepo, commentsRepo, mediaRepo, notificationsRepo, postsRepo, prefsRepo, publishingRepo, telegramRepo, withWorkspace, workspacesRepo, type Db, type ScopedTx } from "@contentbee/db";
import { browserTexts } from "@contentbee/shared/rules/browser-texts";
import { missedButtons, reminderText } from "@contentbee/shared/rules/browser-route";
import { stopNoticeText, trendTexts } from "@contentbee/shared/rules/trends";
import { insightsStopNoticeText } from "@contentbee/shared/rules/insights";
import { commentsStopNoticeText, commentTexts, fillText } from "@contentbee/shared/rules/comments";
import { imageTip, renderFor, type PostImage } from "@contentbee/shared/rules/images";
import type { Clock } from "@contentbee/config";
import type { Notice, Notifier } from "@contentbee/engine";
import { markets } from "@contentbee/shared/markets/registry";
import type { Format, PlatformId } from "@contentbee/shared/platforms/types";
import { registry } from "@contentbee/shared/platforms/registry";
import { instantToWallTime } from "@contentbee/shared/rules/format";
import { mergeNotify } from "@contentbee/shared/rules/notify";
import { regionFmt, weekDates, type RegionFmt } from "@contentbee/shared/rules/region";
import { regionOfStored } from "@contentbee/shared/rules/region-guess";
import { can } from "@contentbee/shared/rules/roles";
import { APPROVE_TEXT_BUTTON, approveButtonsFor, NEW_VIDEO_BUTTONS, videoNote, videoReplyButtons } from "@contentbee/shared/rules/telegram";
import { askText, MEDIA_ASK_ACTION, needAction, needText, ownPhotosOf, photoWarnings, postMediaNeed, textPostNote, textPostPlan, type MediaNeed } from "@contentbee/shared/rules/own-photo";
import { imageEngineOn } from "@contentbee/config";
import { chatTexts } from "@contentbee/shared/rules/telegram-chat";
import { languages } from "@contentbee/shared/markets/languages";
import { plannedText } from "@contentbee/shared/rules/strategy";
import { platformCounts } from "@contentbee/shared/rules/auto-plan";
import { needsPersonText, type PostReview } from "@contentbee/shared/rules/review";
import type { Role, TelegramButton, WallTime } from "@contentbee/shared/types";
import { CAPTION_MAX, TelegramError, TEXT_MAX, type BotClient, type Photo, type Video } from "./client";
import { candidateVideo, TELEGRAM_VIDEO_MAX_BYTES, type VideoUse } from "@contentbee/shared/rules/video";
import { isVideoFormat, WAITING_FOR_VIDEO } from "@contentbee/shared/rules/own-video";
import { platformNames as namesOf } from "@contentbee/shared/rules/registry-text";
import { otherTexts, type VersionTexts } from "@contentbee/shared/rules/writing";
import { keyboard, previewMessage, textWithLink } from "./render";

export type Log = { info: (o: object, msg?: string) => void; warn: (o: object, msg?: string) => void; error: (o: object, msg?: string) => void };

/** Reads stored files (the object store) so a post's photo can go with its preview. */
export type Files = { get(key: string): Promise<Buffer | null> };

export type BotDeps = {
  db: Db;
  clock: Clock;
  client: BotClient;
  /** Links in messages point here ("Open in app"). */
  appOrigin: string;
  files?: Files;
  log?: Log;
  /** (V1) VIDEO_MAKER_ENABLED (default off): only then does a video post get "🎬 New video". */
  videoMaker?: boolean;
};

const quiet: Log = { info: () => {}, warn: () => {}, error: () => {} };

/** (A8) Said under a video too big for the Bot API's 50 MB upload. */
export const TOO_BIG = "The video is too big for Telegram: watch it in the app.";

/** A linked chat: the member, their role and chat. */
export type Chat = { linkId: string; memberId: string; role: string; chatId: number };

/** A stored message waiting to be sent after the transaction commits. */
export type Outgoing = { workspaceId: string; id: string; chat: Chat; text: string; buttons: TelegramButton[] | null; link: { href: string; label: string } | null; silent: boolean; photo?: Photo; video?: Video };

/** The workspace's formatter and the post facts a message needs. */
export type Place = { s: ScopedTx; fmt: RegionFmt; nowWall: WallTime; tz: string; defaultLanguage: string; captionLanguages: string[]; name: string; /** (BT1) the business type: what it sells decides how a price is written */ category: string };

export async function place(s: ScopedTx, clock: Clock): Promise<Place> {
  const w = await workspacesRepo.getCurrent(s);
  if (!w) throw new Error("telegram: the workspace is gone");
  const region = regionOfStored(w, markets.regions());
  const nowWall = instantToWallTime(clock.now(), region.timezone);
  const captions = w.captionLanguages.length ? w.captionLanguages : ["en"];
  return {
    s,
    fmt: regionFmt(region, nowWall),
    nowWall,
    tz: region.timezone,
    defaultLanguage: w.defaultLanguage && captions.includes(w.defaultLanguage) ? w.defaultLanguage : captions[0],
    captionLanguages: captions,
    // (A8 re-test 3) a new workspace has no name until onboarding saves one: never "Linked to  as …"
    name: w.name.trim() || chatTexts(languages.uiLanguages()[0]?.code ?? "").unnamedWorkspace,
    category: w.category,
  };
}

/** Platform names in a sentence, in the bot's language. */
export const platformNames = (ids: string[]) => namesOf(ids, languages.uiLanguages()[0]?.code);

/** "HH:mm" inside [from, to) on a 24-hour clock, across midnight when from > to. */
export function inQuietHours(hhmm: string, q: { on: boolean; from: string; to: string }): boolean {
  if (!q.on || q.from === q.to) return false;
  return q.from < q.to ? hhmm >= q.from && hhmm < q.to : hhmm >= q.from || hhmm < q.to;
}

export class Bot implements Notifier {
  readonly log: Log;
  constructor(readonly d: BotDeps) {
    this.log = d.log ?? quiet;
  }

  /* ---------- writing to the chat log (inside a workspace transaction) ---------- */

  /** Stores one bot message for a chat and returns it for sending. Silent in the member's quiet hours. */
  async say(
    p: Place,
    chat: Chat,
    m: { kind?: "bot" | "preview" | "system"; text: string; postId?: string | null; linkPostId?: string | null; buttons?: TelegramButton[] | null; link?: { href: string; label: string } | null; undo?: Record<string, string> | null; imageSeed?: number | null; imageMediaId?: string | null; send?: string; photo?: Photo; video?: Video },
  ): Promise<Outgoing> {
    const row = await telegramRepo.addMessage(p.s, {
      memberId: chat.memberId,
      chatId: chat.chatId,
      direction: "out",
      kind: m.kind ?? "bot",
      text: m.text,
      postId: m.postId ?? null,
      linkPostId: m.linkPostId ?? null,
      link: m.link ?? null,
      buttons: m.buttons ?? null,
      undo: m.undo ?? null,
      imageSeed: m.imageSeed ?? null,
      imageMediaId: m.imageMediaId ?? null,
      at: this.d.clock.now(),
    });
    const prefs = await prefsRepo.get(p.s, chat.memberId);
    const silent = !!prefs && inQuietHours(p.nowWall.slice(11, 16), { on: prefs.quietOn, from: prefs.quietFrom ?? "23:00", to: prefs.quietTo ?? "08:00" });
    return { workspaceId: p.s.workspaceId, id: row.id, chat, text: m.send ?? m.text, buttons: m.buttons ?? null, link: m.link ?? null, silent, ...(m.photo ? { photo: m.photo } : {}), ...(m.video ? { video: m.video } : {}) };
  }

  /** Stores a message the person sent (the web log shows both sides). */
  async heard(p: Place, chat: Chat, text: string, postId: string | null = null) {
    await telegramRepo.addMessage(p.s, { memberId: chat.memberId, chatId: chat.chatId, direction: "in", kind: "me", text: text.slice(0, 4000), postId, at: this.d.clock.now() });
  }

  /* ---------- sending (after the commit) ---------- */

  /** Sends stored messages in order. A chat that can't get messages any more (blocked, deactivated, or a chat Telegram
   *  doesn't know) is unlinked once and logged at info, and the rest of its messages are skipped; other failures are
   *  logged (the log keeps the row). */
  async deliver(out: Outgoing[]): Promise<void> {
    const gone = new Set<string>();
    for (const o of out) {
      if (gone.has(o.chat.linkId)) continue;
      try {
        const sent = await this.d.client.send({ chatId: o.chat.chatId, text: textWithLink(o.text, o.link, this.d.appOrigin), buttons: keyboard(o.id, o.buttons, o.chat.role, o.link, this.d.appOrigin), silent: o.silent, ...(o.photo ? { photo: o.photo } : {}), ...(o.video ? { video: o.video } : {}) });
        await withWorkspace(this.d.db, o.workspaceId, (s) => telegramRepo.setTgMessageId(s, o.id, sent.messageId));
      } catch (err) {
        if (err instanceof TelegramError && err.gone) {
          gone.add(o.chat.linkId);
          const ended = await this.chatGone(o.workspaceId, o.chat).catch((e) => void this.log.error({ err: e }, "telegram: could not unlink a chat that is gone"));
          if (ended) this.log.info({ workspaceId: o.workspaceId, memberId: o.chat.memberId, reason: err.description }, "telegram: chat can't get messages; link ended");
        } else this.log.warn({ err, workspaceId: o.workspaceId }, "telegram: message not sent");
      }
    }
  }

  /** True when this call ended the link (only then is it logged and the member told in the app). */
  private async chatGone(workspaceId: string, chat: Chat): Promise<boolean> {
    return withWorkspace(this.d.db, workspaceId, async (s) => {
      if (!(await telegramRepo.revoke(s, chat.linkId, this.d.clock.now()))) return false;
      await notificationsRepo.add(s, { kind: "telegram_stopped", memberId: chat.memberId, text: "Telegram stopped: the bot was blocked or the chat was deleted. Link it again on the Telegram page.", link: "/app/telegram", at: this.d.clock.now() });
      return true;
    });
  }

  /* ---------- who gets what ---------- */

  /** Linked chats of active members whose alert `key` is on for Telegram (and, with `access`, whose role allows it). */
  async chatsFor(s: ScopedTx, key: string, access?: "approve" | "edit" | "publish" | "manage"): Promise<Chat[]> {
    const links = await telegramRepo.activeLinks(s);
    const out: Chat[] = [];
    for (const l of links) {
      if (access && !can(l.role as Role, access)) continue;
      const prefs = await prefsRepo.get(s, l.memberId);
      if (!mergeNotify(prefs?.notify as Parameters<typeof mergeNotify>[0])[key]?.telegram) continue;
      out.push({ linkId: l.id, memberId: l.memberId, role: l.role, chatId: l.tgChatId });
    }
    return out;
  }

  /** (A8) A video file for a message: the video itself up to the Bot API's 50 MB, else its cover (`tooBig`). */
  async videoFile(s: ScopedTx, mediaId: string): Promise<{ video?: Video; photo?: Photo; mediaId: string; tooBig: boolean } | null> {
    if (!this.d.files) return null;
    const row = await mediaRepo.get(s, mediaId);
    if (!row || row.status !== "ready" || row.kind !== "video" || row.deletedAt) return null;
    if (row.bytes != null && row.bytes <= TELEGRAM_VIDEO_MAX_BYTES) {
      const bytes = await this.d.files.get(row.storageKey).catch(() => null);
      if (bytes) return { video: { bytes, mime: row.mime || "video/mp4", name: (row.name || "video").replace(/[^\p{L}\p{N} ._()-]/gu, "").slice(0, 80) + ".mp4", ...(row.width ? { width: row.width } : {}), ...(row.height ? { height: row.height } : {}) }, mediaId: row.id, tooBig: false };
    }
    const cover = await mediaRepo.derived(s, row.id, "thumb");
    const bytes = cover ? await this.d.files.get(cover.storageKey).catch(() => null) : null;
    return { ...(bytes && cover ? { photo: { bytes, mime: cover.mime, name: "cover.jpg" } } : {}), mediaId: row.id, tooBig: true };
  }

  /** The post's first image, sent with its preview. (A8) A post whose media is a video sends the video (or its cover
   *  and a link when it is too big for Telegram). */
  async photoOf(s: ScopedTx, postId: string): Promise<{ photo?: Photo; video?: Video; mediaId?: string; tooBig?: boolean }> {
    if (!this.d.files) return {};
    const media = (await postsRepo.media(s, [postId])).get(postId) ?? [];
    const clip = media.find((m) => m.kind === "video" && m.status === "ready");
    if (clip) {
      const f = await this.videoFile(s, clip.id);
      if (f) return f;
    }
    let img = media.find((m) => m.kind !== "video" && m.status === "ready");
    // (I1) the engine's image only while the image engine is on
    if (!img && imageEngineOn()) {
      // (A7) The engine's image: the render for the post's first platform version's ratio.
      const post = await postsRepo.get(s, postId);
      const render = post?.image ? renderFor(post.image as PostImage, post.versions[0]?.ratio || "4:5") : null;
      const row = render ? await mediaRepo.get(s, render.mediaId) : null;
      if (row && row.status === "ready") img = row;
    }
    if (!img) return {};
    const bytes = await this.d.files.get(img.storageKey).catch(() => null);
    return bytes ? { photo: { bytes, mime: img.mime, name: img.name || "post.jpg" }, mediaId: img.id } : { mediaId: img.id };
  }

  /** A post's preview for one chat: title, caption (and (LI1) the text of a platform with its own) and the line with
   *  platforms, time and quality. Texts too long for the message are cut, with a link to the post. */
  async preview(p: Place, chat: Chat, postId: string, line?: string, imageSeed?: number | null): Promise<Outgoing | null> {
    const post = await postsRepo.get(p.s, postId);
    if (!post) return null;
    const when = post.scheduledAt ? p.fmt.when(instantToWallTime(post.scheduledAt, p.tz)) : "no time yet";
    const platforms = post.versions.map((v) => v.platform);
    // A3: the same gate as the app; when a person must look, the preview says why.
    const run = (await postsRepo.latestQuality(p.s, [postId])).get(postId);
    const person = needsPersonText(run?.review as PostReview | null);
    // (R3) the trend check's extra post says so (and that it is the approver's call; reach isn't promised)
    const trend = (post.plan as { trend?: { title: string } | null } | null)?.trend ?? null;
    const text = (line ?? `New post for ${platformNames(platforms)} · ${when} · Quality ${post.score ?? "–"}/100`) + (trend ? `\n📈 ${trendPostLine(trend)}` : "") + (person ? `\n⚠️ ${person}` : "");
    const caption = ((post.versions[0]?.captions ?? {}) as Record<string, string>)[p.defaultLanguage] ?? "";
    const { photo, video, mediaId, tooBig } = await this.photoOf(p.s, postId);
    const big = tooBig ? `\n${TOO_BIG}` : "";
    // (A7.5 browser test) the engine's image sent: its photo tip, one line (never blocking)
    const img = imageEngineOn() ? (post.image as PostImage | null) : null;
    const tip = !video && img && mediaId && img.renders.some((r) => r.mediaId === mediaId) ? imageTip(img) : null;
    const tipLine = tip ? `\n💡 Tip for a better photo: ${tip}` : "";
    // (V1) a video post without the owner's video yet: it waits for the upload (never an empty video post)
    const waitLine = isVideoFormat(post.format) && !video && !tooBig ? `\n🎬 ${WAITING_FOR_VIDEO}` : "";
    // (I1) a photo post without the owner's photo asks for it (or offers the text post); a photo that doesn't fit a
    // platform says which and what it needs (never changed)
    const ask = await this.mediaAsk(p.s, post);
    const needLine = ask.need && ask.need.kind !== "video" ? `\n📷 ${needText(ask.need)}${ask.textOk ? ` ${ask.note}` : ""}` : "";
    const warnLines = ask.warnings.map((w) => `\n⚠️ ${w}`).join("");
    const extra = waitLine + needLine + warnLines + tipLine + big;
    let link = ask.need && ask.need.kind !== "video" ? { href: `/app/studio/${postId}`, label: needAction(ask.need) } : tooBig ? { href: `/app/studio/${postId}`, label: "Watch the video" } : null;
    const t = chatTexts(languages.uiLanguages()[0]?.code ?? "");
    const others = otherTexts(post.versions.map((v): VersionTexts => ({ platform: v.platform as PlatformId, captions: (v.captions ?? {}) as Record<string, string> })), p.defaultLanguage);
    const shown = () => previewMessage({
      title: post.title,
      texts: [{ text: caption }, ...others.map((g) => ({ label: t.ownText(platformNames(g.platforms)), text: g.text.trim() }))],
      lines: text + extra,
      more: t.textsCut,
      // a link that can't be a button goes in the text (local development)
      max: (photo || video ? CAPTION_MAX : TEXT_MAX) - textWithLink("", link, this.d.appOrigin).length,
    });
    if (shown().cut) link ??= { href: `/app/studio/${postId}`, label: t.openInApp };
    return this.say(p, chat, { kind: "preview", text: text + extra, postId, buttons: approveButtonsFor({ format: post.format, hasVideo: !!video || !!tooBig || post.hasVideo, videoMaker: this.d.videoMaker, imageEngine: imageEngineOn(), needsMedia: !!ask.need && ask.need.kind !== "video", textOk: ask.textOk }), imageSeed: imageSeed ?? null, imageMediaId: mediaId ?? null, send: shown().text, ...(link ? { link } : {}), ...(video ? { video } : photo ? { photo } : {}) });
  }

  /** (I1) What the post needs from the owner (with the image engine off), whether approving it as a text post works
   *  (and what that does), and its photos' warnings per platform (from the manifests). */
  async mediaAsk(s: ScopedTx, post: postsRepo.PostWithVersions): Promise<{ need: MediaNeed | null; textOk: boolean; note: string; warnings: string[] }> {
    const media = ((await postsRepo.media(s, [post.id])).get(post.id) ?? []).filter((m) => m.status === "ready");
    const platforms = post.versions.map((v) => v.platform as PlatformId).filter((id) => registry.has(id));
    const need = postMediaNeed({ status: post.status, format: post.format as Format, platforms, media: media.map((m) => ({ kind: m.kind === "video" ? "video" : "image" })), video: post.hasVideo && media.some((m) => m.kind === "video") ? true : null }, imageEngineOn(), (id) => registry.manifest(id));
    const plan = textPostPlan(platforms, (id) => registry.manifest(id));
    const warnings = imageEngineOn() ? [] : photoWarnings(platforms, post.format as Format, ownPhotosOf(media.map((m) => ({ kind: m.kind === "video" ? "video" : "image", ...(m.width ? { width: m.width } : {}), ...(m.height ? { height: m.height } : {}), bytes: m.bytes, mime: m.mime }))), (id) => registry.manifest(id)).map((w) => w.text);
    return { need, textOk: !!need && need.kind !== "video" && plan.keep.length > 0, note: textPostNote(plan, (id) => registry.manifest(id).name), warnings: [...new Set(warnings)] };
  }

  /* ---------- notices (Notifier) ---------- */

  async notify(workspaceId: string, n: Notice): Promise<void> {
    const out = await withWorkspace(this.d.db, workspaceId, async (s): Promise<Outgoing[]> => {
      const p = await place(s, this.d.clock);
      const res: Outgoing[] = [];
      if (n.kind === "approval_waiting") {
        const post = await postsRepo.get(s, n.postId);
        if (!post || post.status !== "review") return [];
        for (const c of await this.chatsFor(s, "approval_waiting", "approve")) {
          const o = await this.preview(p, c, n.postId);
          if (o) res.push(o);
        }
        // (I1) the approval request carried the ask for the photo: the ask isn't sent again for this post and time
        const ask = res.length && post.scheduledAt && !imageEngineOn() ? await this.mediaAsk(s, post) : null;
        if (ask?.need) await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: "telegram", action: MEDIA_ASK_ACTION, targetType: "post", targetId: post.id, detail: { what: `Asked for ${ask.need.kind === "video" ? "a video" : "a photo"} for “${post.title}” with the approval request`, at: post.scheduledAt!.toISOString() } });
      }
      if (n.kind === "media_needed") {
        // (I1) the ask: what the post needs, when it goes out, a link to add it, and (waiting for approval) the text post
        const post = await postsRepo.get(s, n.postId);
        if (!post) return [];
        const ask = await this.mediaAsk(s, post);
        if (!ask.need) return [];
        const when = post.scheduledAt ? p.fmt.when(instantToWallTime(post.scheduledAt, p.tz)) : null;
        const text = `📷 ${askText({ title: post.title, need: ask.need, when, note: ask.textOk ? ask.note : null })}`;
        const buttons: TelegramButton[] = ask.textOk && post.status === "review" ? [APPROVE_TEXT_BUTTON] : [];
        for (const c of await this.chatsFor(s, "media_needed", "approve")) res.push(await this.say(p, c, { text, postId: post.id, ...(buttons.length ? { buttons } : {}), link: { href: `/app/studio/${post.id}`, label: needAction(ask.need) } }));
      }
      if (n.kind === "published") {
        const post = await postsRepo.get(s, n.postId);
        if (!post) return [];
        const names = platformNames(post.versions.map((v) => v.platform));
        for (const c of await this.chatsFor(s, "published")) {
          res.push(await this.say(p, c, { text: `✅ Published on ${names}: “${post.title}”.`, linkPostId: post.id, link: { href: "/app/queue?tab=published", label: "See it in the queue" } }));
        }
      }
      if (n.kind === "publish_failed") {
        const post = await postsRepo.get(s, n.postId);
        if (!post) return [];
        const names = platformNames(post.versions.map((v) => v.platform));
        // (R0) a browser post that missed its time because no browser was online: Post now / next good time / Skip
        const missed = publishingRepo.missedJobs((await publishingRepo.latestPerPlatform(s, post.id)).values());
        const mt = browserTexts(p.defaultLanguage).missed;
        const buttons: TelegramButton[] = missed ? missedButtons(p.defaultLanguage) : [{ label: "🔁 Retry now", action: "retry" }, { label: "✏️ Edit", action: "edit" }];
        const text = missed ? `⚠️ “${post.title}” didn't post on ${platformNames(missed.map((j) => j.platform))}. ${mt.title} ${mt.help}` : `⚠️ “${post.title}” didn't post on ${names}. ${post.failReason ?? ""}`.trim();
        for (const c of await this.chatsFor(s, "publish_failed")) {
          res.push(await this.say(p, c, { text, postId: post.id, buttons, link: { href: "/app/queue?tab=failed", label: "Open the queue" } }));
        }
      }
      if (n.kind === "publish_delayed") {
        const post = await postsRepo.get(s, n.postId);
        if (!post || post.status === "published") return [];
        const at = p.fmt.time(instantToWallTime(n.retryAt, p.tz));
        const text = `⏳ “${post.title}” is delayed on ${platformNames([n.platform])}. ${n.reason} Trying again at ${at}.`;
        for (const c of await this.chatsFor(s, "publish_delayed")) res.push(await this.say(p, c, { text, linkPostId: post.id, link: { href: "/app/queue?tab=publishing", label: "Open the queue" } }));
      }
      if (n.kind === "posts_planned") {
        if (n.count < 1) return [];
        const text = `🗓 ${plannedText(n.by, n.count, n.what)}`;
        for (const c of await this.chatsFor(s, "posts_planned", "edit")) {
          if (c.memberId === n.exceptMemberId) continue;
          res.push(await this.say(p, c, { text, link: { href: n.link, label: "Open the plan" } }));
        }
      }
      if (n.kind === "week_planned") {
        // (AWP) ContentBee planned next week by itself: approvers who keep "New posts were planned" on hear how many
        // posts go to each platform (names from the registry), with a link to that week on the calendar.
        const posts = (await Promise.all(n.postIds.map((id) => postsRepo.get(s, id)))).filter((x): x is NonNullable<typeof x> => !!x);
        if (!posts.length) return [];
        const order = registry.list().map((m) => m.id);
        const platforms = platformCounts(posts.map((x) => ({ platforms: x.versions.map((v) => v.platform) })), order).map((c) => ({ name: registry.has(c.id) ? registry.manifest(c.id).name : c.id, count: c.count }));
        const days = weekDates(n.week, p.fmt.region.weekStart);
        const range = `${p.fmt.date(days[0], { day: "numeric", month: "short" })} – ${p.fmt.date(days[6], { day: "numeric", month: "short" })}`;
        const t = chatTexts(languages.uiLanguages()[0]?.code ?? "");
        const text = t.weekPlanned({ count: posts.length, range, platforms });
        for (const c of await this.chatsFor(s, "posts_planned", "approve")) res.push(await this.say(p, c, { text, link: { href: `/app/calendar?date=${n.week}`, label: t.reviewWeek } }));
      }
      if (n.kind === "reconnect") {
        const name = platformNames([n.platform]);
        const text = n.daysLeft
          ? `🔑 Your ${name} login ends in ${n.daysLeft} day${n.daysLeft === 1 ? "" : "s"}. Reconnect it so posts keep going out. It opens the official login page; we never see your password.`
          : `🔑 ${name} needs a new login. Posts for it wait until you reconnect. It opens the official login page; we never see your password.`;
        for (const c of await this.chatsFor(s, "reconnect")) res.push(await this.say(p, c, { text, link: { href: "/app/accounts", label: "Reconnect" } }));
      }
      if (n.kind === "autopilot_failed") {
        // (A4 fix) People who can edit the post and keep "A post needs my approval" on in Telegram.
        const post = await postsRepo.get(s, n.postId);
        if (!post || post.deletedAt) return [];
        for (const c of await this.chatsFor(s, "approval_waiting", "edit")) {
          res.push(await this.say(p, c, { text: `⚠️ ${n.who ?? "Autopilot"} couldn't write “${post.title}”: ${n.reason}`, link: { href: `/app/studio/${post.id}`, label: "Open the post" } }));
        }
      }
      if (n.kind === "browser_reminder") {
        // (R0) one notice before a browser post when no browser that can post it is online (the engine sends it once)
        const post = await postsRepo.get(s, n.postId);
        if (!post?.scheduledAt || !["approved", "scheduled"].includes(post.status)) return [];
        const list = (xs: string[]) => new Intl.ListFormat(p.fmt.region.locale || "en", { type: "conjunction" }).format(xs);
        const text = `⏰ ${reminderText({ code: n.code, platforms: n.platforms, account: n.account, time: p.fmt.time(instantToWallTime(post.scheduledAt, p.tz)), lang: p.defaultLanguage, list })}`;
        for (const c of await this.chatsFor(s, "publish_failed")) res.push(await this.say(p, c, { text, linkPostId: post.id, link: { href: "/app/accounts", label: browserTexts(p.defaultLanguage).devicesTitle } }));
      }
      if (n.kind === "trends_stopped") {
        // (R1) trend reading stopped on a platform (checkpoint, warning, login page, block): one notice per stop, to
        // people who manage the workspace and keep failures on; the link opens Settings → Trend reading (Resume)
        // (R2) the same stop after reading the own insights says so
        const text = `🛑 ${n.what === "insights" ? insightsStopNoticeText(n.platform, p.defaultLanguage) : n.what === "comments" ? commentsStopNoticeText(n.platform, p.defaultLanguage) : stopNoticeText(n.platform, p.defaultLanguage)}`;
        for (const c of await this.chatsFor(s, "publish_failed", "manage")) res.push(await this.say(p, c, { text, link: { href: "/app/settings?tab=trends", label: trendTexts(p.defaultLanguage).title } }));
      }
      if (n.kind === "comment_new") {
        // (R4) a new comment on an own post: the suggestion (or why a person must answer) with Approve / Edit / Skip,
        // to the people who may approve and keep "A new comment has a suggested reply" on
        const row = await commentsRepo.get(s, n.commentId);
        if (!row || !["suggested", "flagged"].includes(row.status)) return [];
        const t = commentTexts(p.defaultLanguage);
        const post = row.postId ? await postsRepo.get(s, row.postId) : null;
        const pn = registry.has(row.platform) ? registry.manifest(row.platform as never).name : row.platform;
        const head = fillText(t.card, { post: post?.title || pn, platform: pn, author: row.author, text: row.text.slice(0, 300) });
        const body = row.status === "flagged" ? fillText(t.flagged[(row.flag ?? "cant_answer") as "spam"], { platform: pn }) : `${t.suggestion}\n“${row.suggestion}”`;
        const buttons: TelegramButton[] = row.status === "flagged" ? [{ label: t.edit, action: "comment_edit", value: row.id }, { label: t.skip, action: "comment_skip", value: row.id }] : [{ label: t.approve, action: "comment_approve", value: row.id }, { label: t.edit, action: "comment_edit", value: row.id }, { label: t.skip, action: "comment_skip", value: row.id }];
        for (const c of await this.chatsFor(s, "new_comment", "approve")) res.push(await this.say(p, c, { text: `${head}\n\n${body}\n\n${t.never}`, buttons, link: { href: "/app/approvals?tab=comments", label: t.title } }));
      }
      if (n.kind === "comment_reply") {
        const row = await commentsRepo.get(s, n.commentId);
        if (!row) return [];
        const t = commentTexts(p.defaultLanguage);
        const pn = registry.has(row.platform) ? registry.manifest(row.platform as never).name : row.platform;
        const text = n.ok ? fillText(t.replied, { author: row.author, platform: pn }) : fillText(t.failed, { author: row.author, platform: pn, reason: (row.error ?? "").replace(/^needs_check:/, "") });
        for (const c of await this.chatsFor(s, "comment_replied", "approve")) res.push(await this.say(p, c, { text, link: { href: "/app/approvals?tab=comments", label: t.title } }));
      }
      if (n.kind === "rhythm_drop") {
        // (R4) the posting rhythm dropped (the engine sends it at most once a week)
        for (const c of await this.chatsFor(s, "rhythm_drop", "edit")) res.push(await this.say(p, c, { text: `📉 ${n.text}`, link: { href: "/app/calendar", label: "Open the calendar" } }));
      }
      if (n.kind === "video_ready") {
        // (A8) Only the person who asked on Telegram, in their own chat (their role is checked again: edit).
        const post = await postsRepo.get(s, n.postId);
        if (!post || post.deletedAt) return [];
        const chats = (await telegramRepo.activeLinks(s)).filter((l) => l.memberId === n.memberId && can(l.role as Role, "edit"));
        const v = n.ok ? await automationRepo.video(s, n.postId) : null;
        const f = v?.outputMediaId ? await this.videoFile(s, v.outputMediaId) : null;
        // (A8 browser test) what the video is: the render's own label, written by code
        const note = videoNote((v?.info as { output?: { label?: string; seconds?: number } | null } | null)?.output);
        // (A8 re-test) the post already has a video: the new one waits for "Use it" (the post keeps its own until then)
        const media = ((await postsRepo.media(s, [n.postId])).get(n.postId) ?? []).map((m) => m.id);
        const candidate = v ? !!candidateVideo((v.info ?? null) as VideoUse | null, media, v) : false;
        const link = { href: `/app/studio/${post.id}/video`, label: "Open the video studio" };
        // (A8 re-test 3) the 🎬 New video tap used up the preview's buttons: while the post waits they come back here
        const inReview = post.status === "review";
        for (const l of chats) {
          const c: Chat = { linkId: l.id, memberId: l.memberId, role: l.role, chatId: l.tgChatId };
          if (!n.ok || !f) res.push(await this.say(p, c, { text: `⚠️ The video for “${post.title}” couldn't be made. ${n.reason ?? ""}`.trim(), postId: post.id, buttons: videoReplyButtons({ inReview, newVideo: true }), link }));
          else if (candidate && can(l.role as Role, "edit")) res.push(await this.say(p, c, { text: `${chatTexts(languages.uiLanguages()[0]?.code ?? "").videoReady(post.title)}${note ? `\n${note}` : ""}${f.tooBig ? `\n${TOO_BIG}` : ""}`, postId: post.id, buttons: NEW_VIDEO_BUTTONS, imageMediaId: f.mediaId, link, ...(f.video ? { video: f.video } : f.photo ? { photo: f.photo } : {}) }));
          else res.push(await this.say(p, c, { text: `🎬 New video for “${post.title}”. Use it on the post in the video studio.${note ? `\n${note}` : ""}${f.tooBig ? `\n${TOO_BIG}` : ""}`, postId: post.id, buttons: videoReplyButtons({ inReview, newVideo: false }), imageMediaId: f.mediaId, link, ...(f.video ? { video: f.video } : f.photo ? { photo: f.photo } : {}) }));
        }
      }
      if (n.kind === "billing") {
        // (B11a) only people who manage billing (owners)
        for (const c of await this.chatsFor(s, "billing", "manage")) res.push(await this.say(p, c, { text: `💳 ${n.text}`, link: { href: n.link ?? "/app/billing", label: n.label ?? "Open Billing" } }));
      }
      if (n.kind === "ai_budget") {
        // Only people who manage billing hear about the AI budget.
        for (const c of await this.chatsFor(s, "ai_budget", "manage")) res.push(await this.say(p, c, { text: `💡 ${n.text}`, link: { href: "/app/settings?tab=billing", label: "See AI usage" } }));
      }
      return res;
    });
    await this.deliver(out);
  }
}
