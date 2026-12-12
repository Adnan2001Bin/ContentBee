/* Who can do what. The same table drives the UI (disabled buttons, the role banner) and the mock API (it refuses). */
import type { Role } from "@/mocks/types";

export type Action = "edit" | "approve" | "publish" | "manage";

const CAN: Record<Role, Action[]> = {
  owner: ["edit", "approve", "publish", "manage"],
  approver: ["approve"],
  editor: ["edit"],
  viewer: [],
};

export const can = (role: Role | undefined, action: Action) => !!role && CAN[role].includes(action);

export const ROLES: { id: Role; label: string; body: string }[] = [
  { id: "owner", label: "Owner", body: "Everything, including billing, the team and connected accounts." },
  { id: "approver", label: "Approver", body: "Approves or rejects posts in the app and on Telegram." },
  { id: "editor", label: "Editor", body: "Writes and edits posts. Can't approve or publish." },
  { id: "viewer", label: "Viewer", body: "Sees the plan and results. Good for a business partner." },
];
export const roleLabel = (r: Role) => ROLES.find((x) => x.id === r)?.label ?? r;

const VERB: Record<Action, string> = { edit: "create or edit content", approve: "approve or reject posts", publish: "publish or change posting", manage: "change settings, the team, accounts or billing" };
export const forbiddenText = (role: Role, action: Action) => `As ${/^[aeiou]/i.test(roleLabel(role)) ? "an" : "a"} ${roleLabel(role)} you can't ${VERB[action]}. Ask the owner.`;
