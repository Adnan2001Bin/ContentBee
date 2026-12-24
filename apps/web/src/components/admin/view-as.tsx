"use client";
/* (AD1) View as customer: a workspace's home, calendar and approvals exactly as its team sees them, read-only, inside the
   admin area, with a banner that says so. Started from the workspace page with a reason (logged), it lasts
   VIEW_AS_MINUTES. The customer pages run on a query cache of their own; every call goes to the viewed workspace with
   X-View-As (lib/view-as.ts) and the server refuses every change and anything outside these screens. Links into the app
   are held here (this is not the customer's app). */
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Eye, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, useEffect, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { ApprovalsPage } from "@/components/approve/approvals-page";
import { HomePage } from "@/components/home/home-page";
import { CalendarPage } from "@/components/planning/calendar-page";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { api, ApiError } from "@/lib/api";
import { modeForArea, readApiModeEnv } from "@/lib/api/real/mode";
import { viewAs } from "@/lib/view-as";
import { ADMIN_TEXT, VIEW_AS_MINUTES } from "@contentbee/shared/rules/admin-permissions";
import { Allowed } from "./admin-shell";
import { fmtDateTime } from "./ui";
import { aqk, useAdminMe } from "./use-admin";

type Screen = "home" | "calendar" | "approvals";
const SCREENS: { value: Screen; label: string }[] = [
  { value: "home", label: "Home" },
  { value: "calendar", label: "Calendar" },
  { value: "approvals", label: "Approvals" },
];

export function AdminViewAs({ id }: { id: string }) {
  return (
    <Allowed permission="workspaces.view_as">
      <ViewAsFrame id={id} />
    </Allowed>
  );
}

function Ended({ id, text }: { id: string; text: string }) {
  return (
    <div role="status" className="mx-auto mt-10 max-w-md rounded-lg border border-line bg-surface p-6 text-center">
      <Eye className="mx-auto size-8 text-muted-foreground" aria-hidden />
      <h1 className="mt-2 type-section-title">Not viewing this workspace</h1>
      <p className="mt-1 text-sm text-muted-foreground">{text}</p>
      <Button asChild variant="ghost" size="sm" className="mt-4">
        <Link href={`/admin/workspaces/${encodeURIComponent(id)}`}>Back to the workspace</Link>
      </Button>
    </div>
  );
}

function ViewAsFrame({ id }: { id: string }) {
  const me = useAdminMe();
  const qc = useQueryClient();
  const router = useRouter();
  const grant = me.data?.viewAs && me.data.viewAs.workspaceId === id ? me.data.viewAs : null;
  const [ended, setEnded] = useState(false);
  // the customer screens render once every call goes to the viewed workspace
  const ready = useSyncExternalStore(viewAs.subscribe, viewAs.get, () => null) === id;
  const [screen, setScreen] = useState<Screen>("home");
  // a cache of its own: nothing the staff member's own app read shows here, nothing read here stays after
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: 30_000 } } }));

  // every call goes to the viewed workspace while this frame is open (keyed on "on", not on each fresh copy of the grant)
  const on = !!grant;
  useEffect(() => {
    if (!on) return;
    viewAs.start(id);
    return () => viewAs.end();
  }, [on, id]);

  // it ends by itself after VIEW_AS_MINUTES: the server's clock decides, so ask it now and then
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => void qc.invalidateQueries({ queryKey: aqk.me }), 30_000);
    return () => clearInterval(t);
  }, [on, qc]);

  // the server says it ended while a screen was loading
  useEffect(
    () =>
      client.getQueryCache().subscribe((e) => {
        if (e.type !== "updated" || e.action.type !== "error") return;
        const err = e.action.error;
        if (err instanceof ApiError && err.fields?.viewAs === "ended") setEnded(true);
      }),
    [client],
  );

  const end = async () => {
    viewAs.end();
    try {
      await api.admin.endViewAs();
    } finally {
      void qc.invalidateQueries({ queryKey: aqk.me });
      router.push(`/admin/workspaces/${encodeURIComponent(id)}`);
    }
  };

  if (me.isPending) return null;
  if (ended) return <Ended id={id} text={ADMIN_TEXT.viewAsEnded} />;
  if (!grant) return <Ended id={id} text={`View as customer isn't on for this workspace (it ends after ${VIEW_AS_MINUTES} minutes). Start it from the workspace page, with a reason.`} />;

  // links into the customer app are held: this is a read-only look, not their app
  const hold = (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest("a");
    if (!a || a.closest("[data-view-as-bar]")) return;
    const href = a.getAttribute("href") ?? "";
    if (href.startsWith("#")) return;
    e.preventDefault();
    e.stopPropagation();
    toast(ADMIN_TEXT.viewAsNotShown, { id: "view-as-link" });
  };

  return (
    <div className="-mx-4 -mt-5 md:-mx-6 md:-mt-6 xl:-mx-8">
      <div data-view-as-bar role="status" className="z-30 flex md:sticky md:top-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-warn/40 bg-warn-tint px-4 py-2.5 text-sm md:px-6 xl:px-8">
        <Eye className="size-4 shrink-0 text-warn-ink" aria-hidden />
        <span className="min-w-0 flex-1">
          <b>Viewing {grant.name} as the customer.</b>{" "}
          <span className="text-ink-2">Read-only: nothing can be changed. Ends {fmtDateTime(grant.until)}.</span>
          {modeForArea("admin", readApiModeEnv()) === "mock" && <span className="text-ink-2"> (Demo: the demo workspace&apos;s screens.)</span>}
        </span>
        <Button variant="ghost" size="sm" onClick={end}>
          <X aria-hidden />
          End view
        </Button>
      </div>
      <div className="px-4 pt-4 md:px-6 xl:px-8">
        <div className="mb-4 flex flex-wrap items-center gap-3" data-view-as-bar>
          <Link href={`/admin/workspaces/${encodeURIComponent(id)}`} className="inline-flex items-center gap-1 text-[13px] text-muted-foreground hover:text-ink">
            <ArrowLeft className="size-3.5" aria-hidden />
            Workspace
          </Link>
          <Segmented label="Screen" value={screen} onChange={setScreen} options={SCREENS} size="sm" />
        </div>
        {ready && (
          <QueryClientProvider client={client}>
            <div onClickCapture={hold} data-testid="view-as-screen">
              <Screen which={screen} />
            </div>
          </QueryClientProvider>
        )}
      </div>
    </div>
  );
}

function Screen({ which }: { which: Screen }): ReactNode {
  if (which === "calendar") return <CalendarPage />;
  if (which === "approvals")
    return (
      <Suspense>
        <ApprovalsPage />
      </Suspense>
    );
  return <HomePage />;
}
