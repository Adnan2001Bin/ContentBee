/* Why nothing goes out of a workspace right now, in the words the screens use: its plan ended (read-only), it has no card
   yet, or ContentBee staff suspended it. The server decides and refuses the changes; this only says it. */
import { ADMIN_TEXT } from "./admin-permissions";
import { CHECKOUT_TEXT, READ_ONLY_TEXT } from "./billing";

export type Stopped = "suspended" | "checkout" | "read_only";
type StateOf = { suspended?: boolean; access?: { state: string; readOnly: boolean } };

/** Null: the workspace works as usual (also while a payment is late: posts keep going out in the grace period). */
export function stoppedOf(ws: StateOf | null | undefined): Stopped | null {
  if (ws?.suspended) return "suspended";
  if (!ws?.access?.readOnly) return null;
  return ws.access.state === "checkout" ? "checkout" : "read_only";
}

/** Why a change is refused: the server's own sentence. */
export const STOPPED_TEXT: Record<Stopped, string> = {
  suspended: ADMIN_TEXT.suspendedWorkspace,
  checkout: CHECKOUT_TEXT,
  read_only: READ_ONLY_TEXT,
};

/** One or two words, for the mode chip. */
export const STOPPED_LABEL: Record<Stopped, string> = { suspended: "Suspended", checkout: "Not started", read_only: "Read-only" };

/** Home's first line instead of "everything is on track". `owner`: this person can fix it (the others can't). */
export function stoppedHomeText(s: Stopped, owner: boolean): string {
  if (s === "suspended") return STOPPED_TEXT.suspended;
  if (s === "checkout") return `Nothing is planned, written or published yet. ${owner ? "Add a card to start your free trial." : "The owner still has to start the plan."}`;
  return owner
    ? "Your plan has ended. Nothing is planned, written or published until you resubscribe."
    : "The plan has ended. Nothing is planned, written or published until the owner resubscribes.";
}

/** The short version next to a list of posts: no post keeps its promised time. */
export function stoppedPostsText(s: Stopped, owner: boolean): string {
  if (s === "suspended") return "Nothing goes out while this workspace is suspended.";
  if (s === "checkout") return `Nothing goes out until ${owner ? "you start your plan" : "the owner starts the plan"}.`;
  return `Nothing goes out until ${owner ? "you resubscribe" : "the owner resubscribes"}.`;
}
