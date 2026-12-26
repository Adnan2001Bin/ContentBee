"use client";
import { CalendarDays, Ellipsis, House, Inbox, Plus } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "cn";
import { useWriteGuard } from "@/components/billing/write-guard";
import { Count } from "@/components/ui/badge";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { usePostCounts } from "@/lib/api/hooks";
import { ALL_NAV, isActive } from "./nav";
import { BRAND } from "@contentbee/shared/brand";

/* Phone navigation (under 761 px): bottom bar with Home, Calendar, a centre Create button, Approvals and More. */
export function BottomNav({ onMore }: { onMore: () => void }) {
  const pathname = usePathname();
  const counts = usePostCounts();
  const waiting = counts.data?.waiting ?? 0;
  const { block, tell } = useWriteGuard();
  const plus = (
    <span className={cn("-mt-[22px] grid size-[52px] place-items-center rounded-2xl bg-brand text-brand-on shadow-[var(--sh-md),0_0_0_4px_var(--paper)]", block && "opacity-50")}>
      <Plus className="size-6" aria-hidden />
    </span>
  );
  const tab = (href: string, label: string, Icon: typeof House, badge?: number) => {
    const active = href === "/app" ? pathname === "/app" : pathname.startsWith(href);
    return (
      <Link
        href={href}
        aria-current={active ? "page" : undefined}
        className={cn("relative flex flex-1 flex-col items-center justify-center gap-[3px] text-[11px] font-semibold text-muted-foreground", active && "text-ink [&_svg]:text-brand-strong")}
      >
        <Icon className="size-[22px]" strokeWidth={1.75} aria-hidden />
        {label}
        {badge ? <Count className="absolute top-1.5 left-[calc(50%+6px)] h-[18px] min-w-[18px] text-[10px]">{badge}</Count> : null}
      </Link>
    );
  };
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-30 flex h-16 items-stretch border-t border-line bg-[color-mix(in_srgb,var(--surface)_94%,transparent)] pb-[env(safe-area-inset-bottom)] backdrop-blur-[16px] md:hidden"
    >
      {tab("/app", "Home", House)}
      {tab("/app/calendar", "Calendar", CalendarDays)}
      {block ? (
        <button type="button" aria-label="Create" aria-disabled="true" onClick={tell} className="flex flex-1 cursor-not-allowed items-center justify-center">{plus}</button>
      ) : (
        <Link href="/app/studio/new" aria-label="Create" className="flex flex-1 items-center justify-center">{plus}</Link>
      )}
      {tab("/app/approvals", "Approvals", Inbox, waiting)}
      <button type="button" onClick={onMore} className="flex flex-1 flex-col items-center justify-center gap-[3px] text-[11px] font-semibold text-muted-foreground">
        <Ellipsis className="size-[22px]" strokeWidth={1.75} aria-hidden />
        More
      </button>
    </nav>
  );
}

export function MoreSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const pathname = usePathname();
  const counts = usePostCounts();
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="gap-0">
        <SheetHeader>
          <SheetTitle className="type-section-title">All pages</SheetTitle>
          <SheetDescription className="sr-only">Every page in {BRAND.name}</SheetDescription>
        </SheetHeader>
        <ul className="grid grid-cols-2 gap-2 overflow-y-auto px-4 pb-6">
          {ALL_NAV.map((item) => {
            const Icon = item.icon;
            const n = item.count ? counts.data?.[item.count] : 0;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  onClick={() => onOpenChange(false)}
                  aria-current={isActive(item, pathname) ? "page" : undefined}
                  className="flex h-12 items-center gap-2.5 rounded-md border border-line bg-surface px-3 text-sm font-medium aria-[current=page]:border-brand"
                >
                  <Icon className="size-[18px] text-ink-2" aria-hidden />
                  <span className="flex-1 truncate">{item.label}</span>
                  {n ? <Count danger={item.count === "failed"}>{n}</Count> : null}
                </Link>
              </li>
            );
          })}
        </ul>
      </SheetContent>
    </Sheet>
  );
}
