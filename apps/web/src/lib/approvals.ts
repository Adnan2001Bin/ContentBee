/* The approvals inbox's rules (A3 re-test fix): which posts stay in the inbox after their time, and when a row says
   "Time passed". A post that still needs a person (waiting for approval, or sent back with changes asked) stays in its
   tab even when its date is in the past, so it never disappears from every tab; other past posts are history. */
import { waitingForApproval } from "@contentbee/shared/rules/posts";
import type { ContentItem, WallTime } from "@contentbee/shared/types";

type Row = Pick<ContentItem, "status" | "changesRequested" | "scheduledAt">;

/** Still needs a person: waiting for approval, or changes were asked and nobody has sent it again yet. */
export const needsPerson = (p: Row) => waitingForApproval(p) || (!!p.changesRequested && (p.status === "review" || p.status === "draft"));

/** The posts the inbox shows: today and later, plus past ones that still need a person. */
export const inInbox = (p: Row, today: string) => p.scheduledAt >= today || needsPerson(p);

/** A post that still needs a person but whose time has passed: it can't go out as planned, a person picks a new time. */
export const timePassed = (p: Row, nowWall: WallTime) => needsPerson(p) && p.scheduledAt < nowWall;

/** The editor's "Send for approval" button (A3 re-test fix): a post already approved or scheduled (by a person or by
 *  Autopilot) says so and can't be sent again until it is changed; one in review without changes waits. */
export function sendButton(p: Pick<ContentItem, "status" | "changesRequested">, dirty: boolean): { label: string; short: string; disabled: boolean; scheduled: boolean } {
  if (!dirty && (p.status === "scheduled" || p.status === "approved")) return { label: "Scheduled", short: "Scheduled", disabled: true, scheduled: true };
  if (!dirty && p.status === "review" && !p.changesRequested) return { label: "Waiting for approval", short: "Waiting", disabled: true, scheduled: false };
  return { label: "Send for approval", short: "Send for approval", disabled: false, scheduled: false };
}
