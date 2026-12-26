"use client";
/* (AD1) The admin frame at /admin: its own sidebar and nav (only the pages the staff role allows), separate from the
   customer app. Before anything shows, the staff gate: not staff → the same plain 404 as any unknown page (signed-out
   visitors go to log in first); two-step login not set up → the setup; not passed for this session → the code. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Building2, CreditCard, HeartPulse, LayoutDashboard, LogOut, ScrollText, Settings2, ShieldCheck, Sparkles, Tags, Users } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/ui/misc";
import { ErrorState } from "@/components/ui/states";
import { api, ApiError } from "@/lib/api";
import type { AdminMe } from "@/lib/api/admin-types";
import { ADMIN_PAGES, missingPermissionText, type AdminPermission } from "@contentbee/shared/rules/admin-permissions";
import { TwoFactorSetupScreen, TwoFactorVerifyScreen } from "./two-step";
import { aqk, useAdminMe } from "./use-admin";

const ICONS: Record<string, typeof Users> = {
  overview: LayoutDashboard, users: Users, workspaces: Building2, billing: CreditCard, plans: Tags, ai: Sparkles, system: HeartPulse, settings: Settings2, staff: ShieldCheck, audit: ScrollText,
};

/** The admin pages this staff member may open, in nav order. */
export const pagesFor = (me: Pick<AdminMe, "permissions">) => ADMIN_PAGES.filter((p) => me.permissions.includes(p.permission));

const activePage = (href: string, pathname: string) => (href === "/admin" ? pathname === "/admin" : pathname === href || pathname.startsWith(`${href}/`));

/** The same words as any unknown page: the admin area doesn't tell customers it exists. */
export function AdminNotFound() {
  return (
    <main id="main" className="grid min-h-dvh place-items-center px-6 text-center">
      <div>
        <h1 className="font-display text-5xl font-bold">404</h1>
        <p className="mt-2 text-sm text-muted-foreground">This page could not be found.</p>
        <Button asChild variant="ghost" size="sm" className="mt-5">
          <Link href="/">Go to the home page</Link>
        </Button>
      </div>
    </main>
  );
}

function useLogOut() {
  const router = useRouter();
  const qc = useQueryClient();
  return async () => {
    try {
      await api.auth.logOut();
    } finally {
      qc.clear();
      router.push("/login");
    }
  };
}

export function AdminShell({ children }: { children: ReactNode }) {
  const me = useAdminMe();
  const qc = useQueryClient();
  const router = useRouter();
  const pathname = usePathname();
  const notStaff = me.error instanceof ApiError && me.error.code === "not_found";
  // signed out? then log in first (and come back); signed in but not staff: the plain 404
  const session = useQuery({ queryKey: ["admin", "session-check"], queryFn: api.session.me, enabled: notStaff, retry: false });
  const signedOut = session.error instanceof ApiError && session.error.code === "unauthenticated";
  useEffect(() => {
    if (signedOut) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
  }, [signedOut, router, pathname]);
  // a two-step check that ran out while browsing (403 with fields.twoFactor): ask for the code again
  useEffect(
    () =>
      qc.getQueryCache().subscribe((e) => {
        if (e.type !== "updated" || e.action.type !== "error") return;
        const err = e.action.error;
        if (err instanceof ApiError && err.fields?.twoFactor && e.query.queryKey[1] !== "me") void qc.invalidateQueries({ queryKey: aqk.me });
      }),
    [qc],
  );
  if (me.isPending || (notStaff && (session.isPending || signedOut)))
    return (
      <div className="grid min-h-dvh place-items-center" aria-busy="true">
        <span className="size-6 animate-spin rounded-full border-2 border-ink border-x-transparent" aria-label="Loading" />
      </div>
    );
  if (notStaff) return <AdminNotFound />;
  if (me.isError) return <ErrorState className="min-h-dvh justify-center" body={me.error.message} onRetry={() => me.refetch()} />;
  const m = me.data;
  if (!m.twoFactor.enabled) return <TwoFactorSetupScreen me={m} />;
  if (!m.twoFactor.verified) return <TwoFactorVerifyScreen />;
  return <AdminFrame me={m}>{children}</AdminFrame>;
}

function AdminFrame({ me, children }: { me: AdminMe; children: ReactNode }) {
  const pathname = usePathname();
  const logOut = useLogOut();
  const pages = pagesFor(me);
  const nav = (mobile: boolean) =>
    pages.map((p) => {
      const Icon = ICONS[p.id] ?? LayoutDashboard;
      const active = activePage(p.href, pathname);
      return (
        <Link
          key={p.id}
          href={p.href}
          aria-current={active ? "page" : undefined}
          className={cn(
            "flex items-center gap-2.5 rounded-sm text-sm font-medium text-ink-2 transition-colors hover:bg-sunken hover:text-ink",
            mobile ? "h-9 shrink-0 px-3" : "h-[34px] px-2.5",
            active && "bg-surface font-semibold text-ink shadow-[var(--sh-xs),inset_0_0_0_1px_var(--line)]",
          )}
        >
          <Icon className="size-[17px] shrink-0" strokeWidth={1.75} aria-hidden />
          {p.label}
        </Link>
      );
    });
  return (
    <div className="grid min-h-dvh md:grid-cols-[232px_1fr]" data-testid="admin-shell">
      <a href="#main" className="sr-only z-50 rounded-sm bg-surface px-3 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Skip to content
      </a>
      <aside aria-label="Admin" className="sticky top-0 hidden h-dvh flex-col gap-1 overflow-y-auto border-r border-line bg-paper p-3 md:flex">
        <div className="flex items-center gap-2 px-1.5 pt-1 pb-3">
          <Logo className="h-7" />
          <Badge tone="slate">Admin</Badge>
        </div>
        <nav aria-label="Admin pages" className="flex flex-col gap-0.5">
          {nav(false)}
        </nav>
        <div className="mt-auto flex flex-col gap-1 border-t border-line pt-3">
          <div className="px-1.5 pb-1">
            <div className="truncate text-[13px] font-semibold">{me.user.name || me.user.email}</div>
            <div className="type-micro text-muted-foreground">{me.role.name}</div>
          </div>
          <Link href="/app" className="flex h-8 items-center gap-2 rounded-sm px-2.5 text-[13px] text-ink-2 hover:bg-sunken hover:text-ink">
            <ArrowLeft className="size-4" aria-hidden />
            Back to the app
          </Link>
          <button type="button" onClick={logOut} className="flex h-8 items-center gap-2 rounded-sm px-2.5 text-left text-[13px] text-ink-2 hover:bg-sunken hover:text-ink">
            <LogOut className="size-4" aria-hidden />
            Log out
          </button>
        </div>
      </aside>
      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 border-b border-line bg-paper/95 backdrop-blur md:hidden">
          <div className="flex items-center gap-2 px-4 pt-3">
            <Logo className="h-7" />
            <Badge tone="slate">Admin</Badge>
            <span className="flex-1" />
            <span className="truncate text-xs text-muted-foreground">{me.role.name}</span>
            <Button variant="quiet" size="icon-sm" aria-label="Log out" onClick={logOut}>
              <LogOut aria-hidden />
            </Button>
          </div>
          <nav aria-label="Admin pages" className="flex gap-1 overflow-x-auto px-3 py-2 [scrollbar-width:none]">
            {nav(true)}
          </nav>
        </header>
        <main id="main" className="mx-auto w-full max-w-[1280px] flex-1 px-4 pt-5 pb-16 md:px-6 md:pt-6 xl:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}

/** A page the role may not open (the nav hides it; a typed address lands here). */
export function NoAccess({ permission }: { permission: AdminPermission }) {
  return (
    <div role="alert" className="mx-auto mt-10 max-w-md rounded-lg border border-line bg-surface p-6 text-center">
      <ShieldCheck className="mx-auto size-8 text-muted-foreground" aria-hidden />
      <h1 className="mt-2 type-section-title">You don&apos;t have access to this page</h1>
      <p className="mt-1 text-sm text-muted-foreground">{missingPermissionText(permission)}</p>
    </div>
  );
}

/** Renders the page only when the staff role includes its permission. */
export function Allowed({ permission, children }: { permission: AdminPermission; children: ReactNode }) {
  const me = useAdminMe().data;
  if (!me) return null;
  return me.permissions.includes(permission) ? <>{children}</> : <NoAccess permission={permission} />;
}
