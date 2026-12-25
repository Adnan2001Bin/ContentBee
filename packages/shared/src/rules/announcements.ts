/* (AD2) Announcement banners: a short plain text staff show at the top of the customer app, to everyone, to one plan or
   to one workspace, between two moments. Pure: who sees which banner, in what order, and what an edit may contain. */

export const ANNOUNCEMENT_LEVELS = ["info", "warning", "critical"] as const;
export type AnnouncementLevel = (typeof ANNOUNCEMENT_LEVELS)[number];
export const ANNOUNCEMENT_LEVEL_LABELS: Record<AnnouncementLevel, string> = { info: "Info", warning: "Warning", critical: "Urgent" };

export const ANNOUNCEMENT_AUDIENCES = ["all", "plan", "workspace"] as const;
export type AnnouncementAudience = (typeof ANNOUNCEMENT_AUDIENCES)[number];

export const ANNOUNCEMENT_TEXT = { min: 3, max: 280 } as const;
/** At most this many banners at once (the most urgent and newest win). */
export const ANNOUNCEMENTS_SHOWN = 3;

export type AnnouncementRule = {
  id: string;
  text: string;
  level: AnnouncementLevel;
  audience: AnnouncementAudience;
  /** The plan's or the workspace's id (null for everyone). */
  audienceId: string | null;
  /** ISO instants. No end: until staff end it. */
  startsAt: string;
  endsAt: string | null;
};

export type AnnouncementState = "scheduled" | "live" | "ended";
export function announcementState(a: Pick<AnnouncementRule, "startsAt" | "endsAt">, now: Date): AnnouncementState {
  if (a.endsAt && new Date(a.endsAt).getTime() <= now.getTime()) return "ended";
  return new Date(a.startsAt).getTime() <= now.getTime() ? "live" : "scheduled";
}

export type AnnouncementViewer = { workspaceId: string; planId: string };

/** Is this banner meant for this workspace, now? */
export function announcementFor(a: Pick<AnnouncementRule, "audience" | "audienceId" | "startsAt" | "endsAt">, who: AnnouncementViewer, now: Date): boolean {
  if (announcementState(a, now) !== "live") return false;
  if (a.audience === "all") return true;
  return a.audienceId === (a.audience === "plan" ? who.planId : who.workspaceId);
}

/** The banners a workspace sees now: the most urgent first, then the newest; at most ANNOUNCEMENTS_SHOWN. */
export function announcementsFor<A extends AnnouncementRule>(list: readonly A[], who: AnnouncementViewer, now: Date): A[] {
  const rank = (a: A) => ANNOUNCEMENT_LEVELS.indexOf(a.level);
  return list
    .filter((a) => announcementFor(a, who, now))
    .sort((a, b) => rank(b) - rank(a) || b.startsAt.localeCompare(a.startsAt) || b.id.localeCompare(a.id))
    .slice(0, ANNOUNCEMENTS_SHOWN);
}

/** A short fingerprint of a text (to tell two texts apart, nothing more). */
const print = (s: string) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.codePointAt(0)!) >>> 0, 7).toString(36);
/** What the browser keeps when someone closes a banner: what it said. A banner whose text or level changed shows again. */
export const announcementKey = (a: Pick<AnnouncementRule, "id" | "level" | "text">) => `${a.id}:${print(`${a.level}|${a.text}`)}`;

export type AnnouncementEdit = Pick<AnnouncementRule, "text" | "level" | "audience" | "audienceId" | "startsAt" | "endsAt">;

/** What is wrong with a banner, by field (empty: nothing). Whether the plan or workspace exists is checked where they live. */
export function announcementProblems(a: AnnouncementEdit): Partial<Record<keyof AnnouncementEdit, string>> {
  const out: Partial<Record<keyof AnnouncementEdit, string>> = {};
  const text = a.text.trim();
  if (text.length < ANNOUNCEMENT_TEXT.min || text.length > ANNOUNCEMENT_TEXT.max) out.text = `${ANNOUNCEMENT_TEXT.min} to ${ANNOUNCEMENT_TEXT.max} characters.`;
  if (a.audience !== "all" && !a.audienceId) out.audienceId = a.audience === "plan" ? "Pick a plan." : "Pick a workspace.";
  const start = new Date(a.startsAt).getTime();
  const end = a.endsAt === null ? null : new Date(a.endsAt).getTime();
  if (!Number.isFinite(start)) out.startsAt = "Pick a start.";
  if (end !== null && !Number.isFinite(end)) out.endsAt = "Pick an end, or leave it empty.";
  else if (end !== null && Number.isFinite(start) && end <= start) out.endsAt = "The end must be after the start.";
  return out;
}
