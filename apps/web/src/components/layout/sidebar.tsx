"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "cn";
import { Count } from "@/components/ui/badge";
import { Avatar } from "@/components/ui/misc";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useMe, usePostCounts } from "@/lib/api/hooks";
import { roleLabel } from "@contentbee/shared/rules/roles";
import { FOOT_NAV, NAV, isActive, type NavItem } from "./nav";
import { WorkspaceSwitcher } from "./workspace-switcher";

/* Sidebar: 248 px; icons only (72 px) under 1100 px; hidden under 761 px (bottom bar instead). */
export function Sidebar() {
  const pathname = usePathname();
  const counts = usePostCounts();
  const me = useMe().data;

  return (
    <aside
      aria-label="Main"
      className="sticky top-0 hidden h-dvh flex-col gap-1 overflow-y-auto border-r border-line bg-paper p-3 [scrollbar-width:thin] md:flex"
    >
      <WorkspaceSwitcher />
      <nav aria-label="Pages" className="flex flex-col">
        {NAV.map((g) => (
          <div key={g.label ?? "home"} className="mt-2.5">
            {g.label && <div className="px-2.5 pb-1.5 text-[11px] font-semibold tracking-[.06em] text-muted-foreground uppercase max-lg:hidden">{g.label}</div>}
            {g.items.map((item) => (
              <NavLink key={item.href} item={item} active={isActive(item, pathname)} count={item.count ? counts.data?.[item.count] : undefined} />
            ))}
          </div>
        ))}
      </nav>
      <div className="mt-auto flex flex-col gap-1 pt-4">
        {FOOT_NAV.map((item) => (
          <NavLink key={item.href} item={item} active={isActive(item, pathname)} />
        ))}
        {me && (
          <div className="mt-2 flex items-center gap-2 border-t border-line px-1.5 pt-2.5 pb-0.5 max-lg:justify-center">
            <Avatar name={me.name} initials={me.initials} color={me.color} />
            <span className="min-w-0 flex-1 max-lg:hidden">
              <span className="block truncate text-[13px] font-semibold">{me.name}</span>
              <span className="type-micro text-muted-foreground">{roleLabel(me.role)}</span>
            </span>
          </div>
        )}
      </div>
    </aside>
  );
}

function NavLink({ item, active, count }: { item: NavItem; active: boolean; count?: number }) {
  const Icon = item.icon;
  const danger = item.count === "failed";
  const link = (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex h-[34px] items-center gap-2.5 rounded-sm px-2.5 text-sm font-medium text-ink-2 transition-colors duration-(--d-fast) hover:bg-sunken hover:text-ink max-lg:justify-center max-lg:px-0",
        active && "bg-surface font-semibold text-ink shadow-[var(--sh-xs),inset_0_0_0_1px_var(--line)] [&>svg]:text-brand-600 dark:[&>svg]:text-brand-400"
      )}
    >
      <Icon className="size-[18px] shrink-0" strokeWidth={1.75} aria-hidden />
      <span className="truncate max-lg:sr-only">{item.label}</span>
      {count ? (
        <Count danger={danger} className="ml-auto max-lg:hidden" aria-label={`${count} ${danger ? "need attention" : "waiting"}`}>
          {count}
        </Count>
      ) : null}
    </Link>
  );
  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right" className="lg:hidden">
        {item.label}
        {count ? ` · ${count}` : ""}
      </TooltipContent>
    </Tooltip>
  );
}
