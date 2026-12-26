/* The Telegram bot's rules, shared by the mock simulator and the real bot (B9): the buttons under a post, the reject
   reasons, the times "Change time" offers, link codes, and the rule-based reading of a typed instruction (AI in
   Phase 4, behind the same function). */
import { BRAND } from "../brand";
import { businessKinds } from "../fixtures/business-kinds";
import { languages } from "../markets/languages";
import type { LanguageCode } from "../markets/types";
import type { TelegramButton, WallTime } from "../types";
import { businessKind } from "./business-kind";
import type { RewriteKind } from "./studio";

const COMMON_REASONS = ["Tone", "Image", "Timing", "Price or offer", "Other"];
/** Why a person sends a post back, by what the business sells ((BT1) a software business: the wrong plan or feature). */
export const rejectReasons = (businessType?: string | null): string[] => [businessKind(businessType).words.post.wrong, ...COMMON_REASONS];
/** Every reason any business may have used (a workspace can change its type; its earlier reasons still teach). */
export const REJECT_REASONS = [...new Set([...Object.values(businessKinds).map((k) => k.words.post.wrong), ...COMMON_REASONS])];

export const APPROVE_BUTTONS: TelegramButton[] = [
  { label: "✅ Approve", action: "approve" },
  { label: "✏️ Edit", action: "edit" },
  { label: "❌ Reject", action: "reject" },
  { label: "🖼 New image", action: "new_image" },
  { label: "🕒 Change time", action: "change_time" },
];

/** (A8) Under a video post (a reel, or a post whose media is a video): "New video" instead of "New image". */
export const APPROVE_VIDEO_BUTTONS: TelegramButton[] = APPROVE_BUTTONS.map((b) => (b.action === "new_image" ? { label: "🎬 New video", action: "new_video" } : b));
/** (A8 re-test) Under a new video when the post already has one: use it, or keep the current one. */
export const NEW_VIDEO_BUTTONS: TelegramButton[] = [
  { label: "✅ Use the new video", action: "use_video" },
  { label: "↩️ Keep the current one", action: "keep_video" },
];
/** (V1, owner decision 2026-12-20) Under a post with the owner's own video (or a video post waiting for it): no
 *  "New image" and no "New video" (ContentBee doesn't make videos), just Approve, Edit, Reject and Change time. */
export const OWN_VIDEO_BUTTONS: TelegramButton[] = APPROVE_BUTTONS.filter((b) => b.action !== "new_image");
/** The buttons under a post. A video post gets OWN_VIDEO_BUTTONS; only with the video maker switched on (off by
 *  default, VIDEO_MAKER_ENABLED) does it get "🎬 New video". */
/** (I1) The button that approves a post that needs a photo without one (it goes as a text post where allowed). */
export const APPROVE_TEXT_BUTTON: TelegramButton = { label: "✅ Approve as text post", action: "approve_text" };
/** (I1) `imageEngine: false` (IMAGE_ENGINE_ENABLED off, the default): no "🖼 New image". `needsMedia`: the post needs
 *  the owner's photo or video, so plain Approve can't work: with `textOk` (a platform of the post takes text-only
 *  posts) "✅ Approve as text post" takes its place, otherwise there is no approve button (the card links to the app). */
export const approveButtonsFor = (o: { format?: string | null; hasVideo?: boolean; videoMaker?: boolean; imageEngine?: boolean; needsMedia?: boolean; textOk?: boolean }): TelegramButton[] => {
  const base = o.format === "reel" || o.format === "video" || o.hasVideo ? (o.videoMaker ? APPROVE_VIDEO_BUTTONS : OWN_VIDEO_BUTTONS) : APPROVE_BUTTONS;
  const noImage = o.imageEngine === false ? base.filter((b) => b.action !== "new_image") : base;
  if (!o.needsMedia) return noImage;
  return noImage.flatMap((b) => (b.action !== "approve" ? [b] : o.textOk ? [APPROVE_TEXT_BUTTON] : []));
};

/** (A8 re-test 3) Under the bot's replies about a new video ("making it", used, kept, couldn't be made): tapping
 *  🎬 New video used up the preview's buttons, so while the post still waits for approval its reply carries
 *  Approve / Reject (like the reply after a typed change), and another 🎬 New video once no render is running. */
export function videoReplyButtons(o: { inReview: boolean; newVideo: boolean }): TelegramButton[] {
  const decide = o.inReview ? APPROVE_VIDEO_BUTTONS.filter((b) => b.action === "approve" || b.action === "reject") : [];
  return [...decide, ...(o.newVideo ? APPROVE_VIDEO_BUTTONS.filter((b) => b.action === "new_video") : [])];
}

/** (A8 browser test) What a new video is, for its Telegram message: the code-written label cut at a sentence (the
 *  message stays short), and its length. Written by code from the render, never by the AI. */
export function videoNote(o: { label?: string | null; seconds?: number | null } | null | undefined, max = 280): string {
  if (!o?.label?.trim()) return "";
  const parts = o.label.trim().split(/(?<=[.!?])\s+/);
  let text = "";
  for (const p of parts) {
    if (text && (text + " " + p).length > max) break;
    text = text ? `${text} ${p}` : p;
  }
  if (text.length > max) text = `${text.slice(0, max - 1).replace(/\s+\S*$/, "")}…`;
  const secs = o.seconds && o.seconds > 0 ? ` (${Math.round(o.seconds)} s)` : "";
  return `${text}${secs}`;
}

/** Under a caption the bot just changed. */
export const AFTER_CHANGE_BUTTONS: TelegramButton[] = [
  { label: "✅ Approve", action: "approve" },
  { label: "↩️ Undo", action: "undo" },
  { label: "✏️ Edit again", action: "edit_again" },
];

export const reasonButtons = (businessType?: string | null): TelegramButton[] => rejectReasons(businessType).map((r) => ({ label: `• ${r}`, action: "reason" as const, value: r }));

const pad = (n: number) => String(n).padStart(2, "0");
const nextDay = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);

/** What the "↩️ Keep …" button under a move names: the old time alone when the move kept the day, else the old day and
 *  time (a move from Wed 20:00 to Thu 20:00 must not read "Keep 20:00"). */
export function keepWhen(was: WallTime, to: WallTime, f: { time: (t: WallTime) => string; when: (t: WallTime) => string }): string {
  return was.slice(0, 10) === to.slice(0, 10) ? f.time(was) : f.when(was);
}

/** Times "Change time" offers: this evening and tomorrow (still ahead, not the current time), the first marked best.
 *  `label` formats a wall time in the workspace's style. */
export function timeOptions(nowWall: WallTime, scheduledAt: WallTime | null, label: (t: WallTime) => string): TelegramButton[] {
  const today = nowWall.slice(0, 10);
  const tomorrow = nextDay(today);
  const opts = [`${today}T20:00`, `${today}T21:30`, `${tomorrow}T13:00`, `${tomorrow}T20:30`];
  return opts
    .filter((t) => t > nowWall && t !== scheduledAt)
    .slice(0, 4)
    .map((t, i) => ({ label: `${i === 0 ? "⭐ " : ""}${label(t)}${i === 0 ? " (best)" : ""}`, action: "time" as const, value: t }));
}

/* ---------- link codes ---------- */

/** No 0/O, 1/I/L: easy to read out and type. */
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const LINK_CODE_MINUTES = 10;

/** The brand's two letters, a dash and 6 characters ("TB-AB23CD"; 31^6 ≈ 900 million; single use, 10 minutes, tries are
 *  limited). `random` gives bytes. */
export function newLinkCode(random: (n: number) => Uint8Array): string {
  const bytes = random(6);
  return `${BRAND.code}-${[...bytes].map((b) => CODE_CHARS[b % CODE_CHARS.length]).join("")}`;
}

/** What a person typed or sent with /start, as the stored code is written; null if it can't be a code. Every chat message
 *  passes here, so without the dash only the characters codes are made of count ("tbc today" is a message, not a code). */
export function normalizeLinkCode(text: string): string | null {
  // "/start TB-…" is what the deep link (t.me/<bot>?start=TB-…) sends; "/start@<bot> TB-…" too in some clients
  const t = text.trim().toUpperCase().replace(/^\/START(?:@[A-Z0-9_]+)?\s*/, "").replace(/[\s_]/g, "");
  const code = new RegExp(`^${BRAND.code}(?:-[A-Z0-9]{6}|[${CODE_CHARS}]{6})$`).test(t) ? t.slice(-6) : null;
  return code && `${BRAND.code}-${code}`;
}

/* ---------- typed instructions ---------- */

export type Instruction =
  | { kind: "time"; at: WallTime }
  | { kind: "past" }
  | { kind: "translate"; lang: LanguageCode; known: boolean }
  | { kind: "rewrite"; steps: RewriteKind[] }
  | { kind: "append"; text: string };

/** Reads a typed change for one post. "post it at 9 pm" → a new time on the post's day; "write it in Spanish" → that
 *  caption language (`known` = the workspace has it); "shorter", "add the price", "more emoji", "more professional" →
 *  rewrites; anything else is added to the caption. */
export function parseInstruction(text: string, ctx: { scheduledAt: WallTime | null; nowWall: WallTime; defaultLanguage: string; captionLanguages: string[] }): Instruction {
  const q = text.trim();
  const t = q.toLowerCase();
  const time = t.match(/\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|\bat\s+(\d{1,2})(?::(\d{2}))?\b/);
  if (time) {
    let h = Number(time[1] ?? time[4]);
    const min = time[2] ?? time[5] ?? "00";
    if (time[3] === "pm" && h < 12) h += 12;
    if (time[3] === "am" && h === 12) h = 0;
    if (h < 24 && Number(min) < 60) {
      const day = (ctx.scheduledAt ?? ctx.nowWall).slice(0, 10);
      const at = `${day}T${pad(h)}:${min}`;
      return at <= ctx.nowWall ? { kind: "past" } : { kind: "time", at };
    }
  }
  const lang = languages.captionLanguages().find((l) => t.includes(l.name.toLowerCase()) || t.includes(l.native.toLowerCase()));
  if (lang && lang.code !== ctx.defaultLanguage) return { kind: "translate", lang: lang.code, known: ctx.captionLanguages.includes(lang.code) };
  const short = /short/.test(t);
  const price = /price|cost/.test(t);
  if (short && price) return { kind: "rewrite", steps: ["shorter", "price"] };
  if (short) return { kind: "rewrite", steps: ["shorter"] };
  if (price) return { kind: "rewrite", steps: ["price"] };
  if (/emoji/.test(t)) return { kind: "rewrite", steps: ["emoji"] };
  if (/professional|formal/.test(t)) return { kind: "rewrite", steps: ["pro"] };
  return { kind: "append", text: q };
}

/** The bot's line before a changed caption. */
export function changeIntro(steps: RewriteKind[], hasPrice: boolean): string {
  if (steps.includes("price")) return hasPrice ? "✏️ Price added and checked against your product list:" : "✏️ This post has no product, so there's no price to add:";
  if (steps[0] === "shorter") return "✏️ Here is a shorter version:";
  if (steps[0] === "emoji") return "✏️ A bit more fun:";
  if (steps[0] === "pro") return "✏️ A calmer version:";
  return "✏️ Done. New version:";
}

/** "Append": the typed words added to the caption as a sentence. */
export const appendSentence = (caption: string, q: string) => `${caption.replace(/\.\s*$/, "")}. ${q.trim().replace(/^./, (c) => c.toUpperCase())}.`;
