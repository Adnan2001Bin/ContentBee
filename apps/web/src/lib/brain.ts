/* The business brain card outside onboarding (owner 2026-12-24): what is filled, how far along it is, and where each
   missing thing is added. The Business brain page and the reminder on Home use the same rules, so they always agree. */
import { businessKind } from "@contentbee/shared/rules/business-kind";
import type { Action } from "@contentbee/shared/rules/roles";
import type { Member, Product, SocialAccount, Workspace } from "@contentbee/shared/types";

export type BrainRowId = "tone" | "products" | "accounts" | "telegram";
export type BrainRow = {
  id: BrainRowId;
  label: string;
  /** Where it is added and edited. */
  href: string;
  /** The Business brain page's own tab: on that page the link switches the tab in place. */
  tab?: "kit" | "products";
  /** What adding it is called (the link on Home, and the Add link's name on the Business brain page). */
  add: string;
  /** What someone must be allowed to do to change it (the server checks the same). */
  needs: Action;
};

/** The card's rows, in the order of the setup steps. */
export const BRAIN_ROWS: BrainRow[] = [
  { id: "tone", label: "Tone and voice", href: "/app/brand?tab=kit", tab: "kit", add: "Add your tone of voice", needs: "manage" },
  { id: "products", label: "Products", href: "/app/brand?tab=products", tab: "products", add: "Add products", needs: "edit" },
  { id: "accounts", label: "Accounts", href: "/app/accounts", add: "Add an account", needs: "manage" },
  // each person links their own Telegram; it is only useful to someone who approves
  { id: "telegram", label: "Approvals", href: "/app/settings?tab=telegram", add: "Add Telegram", needs: "approve" },
];

/** The rows in the words of what the business sells (BT1): a software business has plans and features. */
export function brainRows(businessType?: string): BrainRow[] {
  const { words } = businessKind(businessType);
  return BRAIN_ROWS.map((r) => (r.id === "products" ? { ...r, label: words.name, add: `Add ${words.many}` } : r));
}

/** Share of the filled parts, in whole percent. */
export function percentOf(filled: Record<string, boolean>): number {
  const parts = Object.values(filled);
  return Math.round((parts.filter(Boolean).length / parts.length) * 100);
}

/** The saved workspace's progress. It counts what the card shows (the business and its four rows), so 100% always means
 *  nothing is left to add. The setup also counts its last two steps, the posting mode and the first plan: a workspace
 *  always has a mode, and a plan isn't something the AI knows about the business. */
export function workspaceBrain(ws: Pick<Workspace, "name" | "brand"> & Partial<Pick<Workspace, "category">>, products: Product[], accounts: SocialAccount[], members: Member[]) {
  const filled = {
    business: !!ws.name.trim(),
    tone: !!ws.brand.tone.trim(),
    products: products.length > 0,
    accounts: accounts.length > 0,
    telegram: members.some((m) => m.telegramLinked),
  };
  return { filled, pct: percentOf(filled), missing: brainRows(ws.category).filter((r) => !filled[r.id]) };
}
