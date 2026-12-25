"use client";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Ban, Eye } from "lucide-react";
import { useLiveUpdates, useMe, useWorkspace } from "@/lib/api/hooks";
import { ADMIN_TEXT } from "@contentbee/shared/rules/admin-permissions";
import { ROLES } from "@contentbee/shared/rules/roles";
import { useScenario } from "@/mocks/scenario";
import { BillingBanner } from "@/components/billing/billing-banner";
import { Announcements } from "./announcements";
import { BottomNav, MoreSheet } from "./mobile-nav";
import { Sidebar } from "./sidebar";
import { Topbar } from "./topbar";

/* The app frame: sidebar + top bar + content; phones get the bottom bar and the More sheet. */
export function AppShell({ children }: { children: ReactNode }) {
  const [more, setMore] = useState(false);
  const pathname = usePathname();
  const setForced = useScenario((s) => s.setForced);
  useLiveUpdates();

  // A forced page state (scenario panel) is for one page: going to another page clears it.
  useEffect(() => {
    setForced("default");
  }, [pathname, setForced]);

  return (
    <div className="grid min-h-dvh md:grid-cols-[72px_1fr] lg:grid-cols-[248px_1fr]">
      <a href="#main" className="sr-only z-50 rounded-sm bg-surface px-3 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Skip to content
      </a>
      <Sidebar />
      <div className="flex min-w-0 flex-col">
        <Topbar onMenu={() => setMore(true)} />
        <main id="main" key={pathname} className="mx-auto w-full max-w-[1440px] flex-1 animate-page-in px-4 pt-5 pb-28 md:px-6 md:pt-7 md:pb-14 xl:px-8">
          <Announcements />
          <SuspendedBanner />
          <RoleBanner />
          <BillingBanner />
          {children}
        </main>
      </div>
      <BottomNav onMore={() => setMore(true)} />
      <MoreSheet open={more} onOpenChange={setMore} />
    </div>
  );
}

/** (AD1) A workspace ContentBee staff suspended: said plainly on every page (nothing publishes, changes are off). */
function SuspendedBanner() {
  if (!useWorkspace().data?.suspended) return null;
  return (
    <div role="alert" className="mb-4 flex items-center gap-2.5 rounded-md border border-danger/40 bg-danger-tint px-3.5 py-2.5 text-sm" data-testid="suspended-banner">
      <Ban className="size-4 shrink-0 text-danger-ink" aria-hidden />
      <span className="font-semibold">{ADMIN_TEXT.suspendedWorkspace}</span>
    </div>
  );
}

/** Members who aren't the owner see what their role allows, on every page. */
function RoleBanner() {
  const me = useMe().data;
  if (!me || me.role === "owner") return null;
  const r = ROLES.find((x) => x.id === me.role)!;
  return (
    <div role="status" className="mb-4 flex items-center gap-2.5 rounded-md border border-line bg-sunken px-3.5 py-2.5 text-sm">
      <Eye className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span><b>You&apos;re signed in as {r.label}.</b> <span className="text-muted-foreground">{r.body}</span></span>
    </div>
  );
}

/** Page header: title + optional subtitle and actions. */
export function PageHeader({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0 flex-[1_1_18rem]">
        <h1 className="type-page-title">{title}</h1>
        {sub && <p className="mt-1 text-[15px] text-muted-foreground">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
