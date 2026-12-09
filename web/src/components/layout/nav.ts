import {
  Brain, CalendarDays, ChartColumn, Clapperboard, CreditCard, House, Inbox, LayoutGrid, LinkHorizontal, ListChecks, Megaphone,
  PenLine, Send, Settings, Telescope, Workflow, type LucideIcon,
} from "lucide-react";

/* App navigation (design-system §7, sidebar groups Home · Plan · Create · Approve · Publish · Learn).
   Routes follow specs/frontend/pages.md. `chunk` = the roadmap chunk that builds the page. */
export type NavItem = { href: string; label: string; icon: LucideIcon; chunk: string; count?: "waiting" | "failed"; match?: string };
export type NavGroup = { label: string | null; items: NavItem[] };

export const NAV: NavGroup[] = [
  { label: null, items: [{ href: "/app", label: "Home", icon: House, chunk: "F5" }] },
  {
    label: "Plan",
    items: [
      { href: "/app/research", label: "Research", icon: Telescope, chunk: "F7" },
      { href: "/app/calendar", label: "Calendar", icon: CalendarDays, chunk: "F7" },
      { href: "/app/campaigns", label: "Campaigns", icon: Megaphone, chunk: "F7" },
    ],
  },
  {
    label: "Create",
    items: [
      { href: "/app/studio/new", label: "Post editor", icon: PenLine, chunk: "F8", match: "/app/studio/[^/]+$" },
      { href: "/app/studio/new/video", label: "Video studio", icon: Clapperboard, chunk: "F8", match: "/app/studio/[^/]+/video$" },
    ],
  },
  {
    label: "Approve",
    items: [
      { href: "/app/approvals", label: "Approvals", icon: Inbox, chunk: "F9", count: "waiting" },
      { href: "/app/telegram", label: "Telegram", icon: Send, chunk: "F9" },
    ],
  },
  {
    label: "Publish",
    items: [
      { href: "/app/queue", label: "Queue", icon: ListChecks, chunk: "F10", count: "failed" },
      { href: "/app/accounts", label: "Accounts", icon: LinkHorizontal, chunk: "F10" },
      { href: "/app/automation", label: "Automation", icon: Workflow, chunk: "F9" },
    ],
  },
  { label: "Learn", items: [{ href: "/app/analytics", label: "Analytics", icon: ChartColumn, chunk: "F11" }] },
];

export const FOOT_NAV: NavItem[] = [
  { href: "/app/brand", label: "Business brain", icon: Brain, chunk: "F6" },
  { href: "/app/settings", label: "Settings", icon: Settings, chunk: "F12" },
  { href: "/app/billing", label: "Billing", icon: CreditCard, chunk: "F12" },
];

export const CLIENTS_NAV: NavItem = { href: "/app/clients", label: "All clients", icon: LayoutGrid, chunk: "F12" };

export const ALL_NAV: NavItem[] = [...NAV.flatMap((g) => g.items), ...FOOT_NAV, CLIENTS_NAV];

export function isActive(item: NavItem, pathname: string): boolean {
  if (item.match) return new RegExp(`^${item.match}`).test(pathname);
  if (item.href === "/app") return pathname === "/app";
  return pathname === item.href || pathname.startsWith(item.href + "/");
}

export function findNav(pathname: string): NavItem | undefined {
  return ALL_NAV.find((i) => isActive(i, pathname));
}
