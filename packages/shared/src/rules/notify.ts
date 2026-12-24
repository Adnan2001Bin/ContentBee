/* Alert preferences (Settings → Notifications): which events tell a member, on which channel, and quiet hours.
   Shared by the mock and the API so both start from the same defaults. */
export type NotifyChannel = "telegram" | "email" | "inapp";
export type NotifyPrefs = Record<string, Record<NotifyChannel, boolean>>;
export type QuietHours = { on: boolean; from: string; to: string };

/** Events by group; `def` = [telegram, email, in-app] for a new member. */
export const NOTIFY_EVENTS: { group: string; items: { key: string; label: string; def: [boolean, boolean, boolean] }[] }[] = [
  { group: "Planning", items: [{ key: "posts_planned", label: "New posts were planned", def: [true, false, false] }, { key: "rhythm_drop", label: "My posting rhythm dropped", def: [true, false, true] }] },
  { group: "Comments", items: [{ key: "new_comment", label: "A new comment has a suggested reply", def: [true, false, true] }, { key: "comment_replied", label: "A reply went out or failed", def: [true, false, true] }] },
  { group: "Approvals", items: [{ key: "approval_waiting", label: "A post needs my approval", def: [true, false, true] }, { key: "media_needed", label: "A post needs a photo or video from me", def: [true, false, true] }, { key: "changes_requested", label: "Changes were requested on a post", def: [true, false, true] }, { key: "others_decided", label: "Someone else approved or rejected", def: [false, false, true] }] },
  { group: "Publishing", items: [{ key: "post_soon", label: "A post goes out within the hour", def: [true, false, false] }, { key: "published", label: "A post was published", def: [true, false, true] }, { key: "publish_delayed", label: "A post is delayed", def: [true, false, false] }, { key: "publish_failed", label: "A post failed", def: [true, true, true] }, { key: "reconnect", label: "An account needs reconnecting", def: [true, true, true] }] },
  { group: "Learning", items: [{ key: "weekly_report", label: "Weekly report", def: [true, true, false] }, { key: "learned", label: "The AI learned something new", def: [false, false, true] }, { key: "daily_summary", label: "Daily summary", def: [true, false, false] }] },
  { group: "Billing", items: [{ key: "billing", label: "Trial reminders, payments and plan usage", def: [true, true, true] }, { key: "ai_budget", label: "The AI budget is nearly or fully used", def: [true, false, true] }] },
  { group: "Team", items: [{ key: "joined_left", label: "Someone joined or left", def: [false, true, true] }, { key: "role_changed", label: "A role was changed", def: [false, true, true] }] },
];
export const NOTIFY_CHANNELS: NotifyChannel[] = ["telegram", "email", "inapp"];
export const NOTIFY_KEYS = NOTIFY_EVENTS.flatMap((g) => g.items.map((i) => i.key));

/** A new member's preferences. */
export const defaultNotify = (): NotifyPrefs => Object.fromEntries(NOTIFY_EVENTS.flatMap((g) => g.items).map((e) => [e.key, { telegram: e.def[0], email: e.def[1], inapp: e.def[2] }]));
export const DEFAULT_QUIET: QuietHours = { on: true, from: "23:00", to: "08:00" };

/** Stored preferences on top of the defaults (an event added later starts at its default). */
export function mergeNotify(stored: Partial<Record<string, Partial<Record<NotifyChannel, boolean>>>> | null | undefined): NotifyPrefs {
  const out = defaultNotify();
  for (const k of NOTIFY_KEYS) if (stored?.[k]) out[k] = { ...out[k], ...stored[k] };
  return out;
}

/** "HH:mm", 24-hour. */
export const isClock = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
