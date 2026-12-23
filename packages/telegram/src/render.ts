/* Stored chat messages → Telegram keyboards and the web log. Buttons are stored the way the simulator shows them
   (`TelegramButton[]`); a tap sends back `<message id>:<button index>` (at most 64 bytes, Telegram's limit). Each
   person only sees the buttons their role may use: the webhook checks the role again on every tap. */
import { can, type Action } from "@contentbee/shared/rules/roles";
import type { Role, TelegramAction, TelegramButton } from "@contentbee/shared/types";
import type { InlineButton } from "./client";

/** What a button needs. `member` = anyone linked (a link, snoozing a reminder). */
export const ACTION_ACCESS: Record<TelegramAction, Action | "member"> = {
  approve: "approve",
  // (I1) approve without the photo: a text post where the platforms take one
  approve_text: "approve",
  reject: "approve",
  reason: "approve",
  edit: "edit",
  edit_again: "edit",
  new_image: "edit",
  new_video: "edit",
  // (A8 re-test) a new video's "Use it" / "Keep the current one"
  use_video: "edit",
  keep_video: "edit",
  change_time: "edit",
  time: "edit",
  undo: "edit",
  retry: "publish",
  // (R0) a browser post that missed its time: the same access as the app's route (publish)
  missed_now: "publish",
  missed_next: "publish",
  missed_skip: "publish",
  // (R4) a comment's reply: the same access as the app's Approve (approve)
  comment_approve: "approve",
  comment_edit: "approve",
  comment_skip: "approve",
  reconnect: "member",
  remind_later: "member",
  open: "member",
  // (A6) A chat action the member confirms: the tap re-checks the role for the action itself (CHAT_TOOL_ACCESS).
  confirm: "member",
  cancel: "member",
};

/** (A6) What each chat-agent tool needs (architecture.md §12): changes need "edit"; explaining a post and the report
 *  are for every linked member (a viewer sees the plan and the results). Only these tools are offered to the model. */
export const CHAT_TOOL_ACCESS = {
  edit_post: "edit",
  new_image: "edit",
  create_post: "edit",
  change_time: "edit",
  explain: "member",
  report: "member",
  list_posts: "member",
} as const satisfies Record<string, Action | "member">;
export type ChatToolName = keyof typeof CHAT_TOOL_ACCESS;

export const mayUseTool = (role: Role | string, tool: ChatToolName) => {
  const need = CHAT_TOOL_ACCESS[tool];
  return need === "member" || can(role as Role, need);
};
export const toolsFor = (role: Role | string): ChatToolName[] => (Object.keys(CHAT_TOOL_ACCESS) as ChatToolName[]).filter((t) => mayUseTool(role, t));

export const mayUse = (role: Role | string, action: TelegramAction) => {
  const need = ACTION_ACCESS[action];
  return need === "member" || can(role as Role, need);
};

export const callbackData = (messageId: string, index: number) => `${messageId}:${index}`;

export function parseCallback(data: string | undefined): { messageId: string; index: number } | null {
  const m = /^([0-9a-f-]{36}):(\d{1,2})$/i.exec(data ?? "");
  return m ? { messageId: m[1], index: Number(m[2]) } : null;
}

/** A link Telegram accepts as a button (https only; in local development the link goes in the text instead). */
export function absoluteLink(appOrigin: string, href: string): string {
  return href.startsWith("http") ? href : `${appOrigin.replace(/\/$/, "")}${href.startsWith("/") ? href : `/${href}`}`;
}
export const canButtonLink = (url: string) => url.startsWith("https://");

/** The keyboard for one stored message: the role's buttons (by their stored index), the first approve button on its
 *  own row and the rest in pairs, then the message's link as a URL button when it can be one. */
export function keyboard(
  messageId: string,
  buttons: TelegramButton[] | null | undefined,
  role: Role | string,
  link?: { href: string; label: string } | null,
  appOrigin = "",
): InlineButton[][] {
  const mine = (buttons ?? []).map((b, i) => ({ b, i })).filter(({ b }) => b.action !== "open" && mayUse(role, b.action));
  const rows: InlineButton[][] = [];
  const first = mine[0]?.b.action === "approve" ? mine.shift() : undefined;
  if (first) rows.push([{ text: first.b.label, callback_data: callbackData(messageId, first.i) }]);
  const wide = mine.some(({ b }) => b.label.length > 16);
  for (let k = 0; k < mine.length; k += wide ? 1 : 2) rows.push(mine.slice(k, k + (wide ? 1 : 2)).map(({ b, i }) => ({ text: b.label, callback_data: callbackData(messageId, i) })));
  if (link) {
    const url = absoluteLink(appOrigin, link.href);
    if (canButtonLink(url)) rows.push([{ text: `🔗 ${link.label}`, url }]);
  }
  return rows;
}

/** The text sent to Telegram: a link that can't be a button (http in development) is added as a line. */
export function textWithLink(text: string, link: { href: string; label: string } | null | undefined, appOrigin: string) {
  if (!link) return text;
  const url = absoluteLink(appOrigin, link.href);
  return canButtonLink(url) ? text : `${text}\n\n${link.label}: ${url}`;
}
