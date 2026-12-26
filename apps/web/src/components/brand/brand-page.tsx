"use client";
/* Business brain (pages.md #6, wireframe 06): Profile, Brand kit, Products. Profile and kit save as you type. The summary
   card "What the AI knows about you" sits beside the tabs (above them on smaller screens). Read-only: you can look, every
   field and button is off. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CloudOff, LoaderCircle, Lock, Palette, RotateCw, Store, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { GuardedFields, useWriteGuard } from "@/components/billing/write-guard";
import { PageHeader } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api } from "@/lib/api";
import { qk, useProducts, useWorkspace } from "@/lib/api/hooks";
import { KIND_ICON, kindOf } from "@/lib/kind";
import { BRAND } from "@contentbee/shared/brand";
import { workspaceLabel } from "@contentbee/shared/rules/initials";
import type { Workspace } from "@contentbee/shared/types";
import { KitTab } from "./kit-tab";
import { ProductsTab } from "./products-tab";
import { ProfileTab } from "./profile-tab";
import { WorkspaceBrain } from "./workspace-brain";

const TABS = ["profile", "kit", "products"] as const;
type Tab = (typeof TABS)[number];
/** Changes are batched and saved 600 ms after the last one; `now` saves at once (e.g. an uploaded logo). */
export type SaveFn = (patch: Partial<Omit<Workspace, "id">>, opts?: { now?: boolean }) => void;
type SaveState = "idle" | "saving" | "saved" | "error";

/** Collects changes and saves them together after a short pause; saves what is left when the page closes. */
function useWorkspaceSaver() {
  const qc = useQueryClient();
  const pending = useRef<Partial<Workspace>>({});
  const timer = useRef<number | undefined>(undefined);
  const [state, setState] = useState<SaveState>("idle");
  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    const patch = pending.current;
    pending.current = {};
    if (!Object.keys(patch).length) return;
    try {
      const ws = await api.workspace.update(patch);
      qc.setQueryData(qk.workspace, ws);
      setState("saved");
    } catch (e) {
      setState("error");
      toast.error(e instanceof Error ? e.message : "We couldn't save that change.");
    }
  }, [qc]);
  const save = useCallback<SaveFn>(
    (patch, opts) => {
      pending.current = { ...pending.current, ...patch };
      setState("saving");
      window.clearTimeout(timer.current);
      if (opts?.now) void flush();
      else timer.current = window.setTimeout(() => void flush(), 600);
    },
    [flush]
  );
  useEffect(() => () => void flush(), [flush]);
  return { save, state, retry: flush };
}

export function BrandPage() {
  const ws = useWorkspace();
  const products = useProducts();
  const { id: kindId, words } = kindOf(ws.data?.category);
  const KindIcon = KIND_ICON[kindId];
  // starters give the business types (same list as onboarding)
  const types = useQuery({ queryKey: ["onboarding"], queryFn: api.onboarding.get, staleTime: Infinity });
  const { save, state, retry } = useWorkspaceSaver();
  const { block } = useWriteGuard();
  const [tab, setTabState] = useState<Tab>("profile");
  // the tab lives in the URL (?tab=kit) so links can open it
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab") as Tab;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the URL once after hydration
    if (TABS.includes(t)) setTabState(t);
  }, []);
  const setTab = (t: string) => {
    setTabState(t as Tab);
    const u = new URL(window.location.href);
    if (t === "profile") u.searchParams.delete("tab");
    else u.searchParams.set("tab", t);
    window.history.replaceState(null, "", u);
  };
  // from the summary card: the tab opens, gets the focus, and is scrolled to when it is out of sight
  const tabs = useRef<HTMLDivElement>(null);
  const openTab = (t: Tab) => {
    setTab(t);
    const root = tabs.current;
    if (!root) return;
    root.querySelector<HTMLElement>(`[data-tab="${t}"]`)?.focus({ preventScroll: true });
    const top = root.getBoundingClientRect().top;
    if (top < 0 || top > window.innerHeight / 2) root.scrollIntoView({ block: "start" });
  };

  return (
    <div className="animate-[page-in_var(--d-base)_var(--ease-enter)]">
      <div className="type-eyebrow mb-1">Business brain</div>
      <PageHeader
        title={ws.data ? `Everything ${BRAND.name} knows about ${workspaceLabel(ws.data.name, { fallback: "your business" })}` : "Business brain"}
        sub="The AI reads this before writing any post."
        actions={block
          ? <span className="flex items-center gap-1.5 text-sm text-muted-foreground" role="status" title={block}><Lock className="size-4" aria-hidden />Changes are off</span>
          : <SaveStatus state={state} onRetry={() => void retry()} />}
      />
      <div className="flex flex-col gap-6 xl:flex-row xl:items-start">
        <WorkspaceBrain openTab={openTab} className="xl:order-last xl:w-[320px] xl:shrink-0" />
        <Tabs ref={tabs} value={tab} onValueChange={setTab} className="min-w-0 scroll-mt-(--topbar-h) gap-6 xl:flex-1">
          <TabsList className="sticky top-(--topbar-h) z-20 bg-[color-mix(in_srgb,var(--paper)_90%,transparent)] backdrop-blur-[12px]">
            <TabsTrigger value="profile" data-tab="profile"><Store aria-hidden />Profile</TabsTrigger>
            <TabsTrigger value="kit" data-tab="kit"><Palette aria-hidden />Brand kit</TabsTrigger>
            <TabsTrigger value="products" data-tab="products">
              <KindIcon aria-hidden />
              {words.name}
              {products.data && <span className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-sunken px-1 text-[10.5px] font-bold text-ink-2 tabular-nums group-data-[state=active]:bg-brand group-data-[state=active]:text-brand-on">{products.data.length}</span>}
            </TabsTrigger>
          </TabsList>
          {/* the tabs lay themselves out by their own width (@4xl), not the screen's: the card takes part of it */}
          {TABS.map((t) => (
            <TabsContent key={t} value={t} className="@container animate-[page-in_var(--d-base)_var(--ease-enter)]">
              {ws.isError ? (
                <LoadError onRetry={() => void ws.refetch()} />
              ) : !ws.data ? (
                <div className="grid gap-4 @4xl:grid-cols-12" aria-busy="true"><Skeleton className="h-80 @4xl:col-span-7" /><Skeleton className="h-80 @4xl:col-span-5" /></div>
              ) : t === "profile" ? (
                <GuardedFields><ProfileTab key={ws.data.id} ws={ws.data} types={types.data?.starters.map((s) => ({ id: s.id, label: s.label })) ?? []} save={save} /></GuardedFields>
              ) : t === "kit" ? (
                <GuardedFields><KitTab key={ws.data.id} ws={ws.data} save={save} /></GuardedFields>
              ) : (
                <ProductsTab ws={ws.data} />
              )}
            </TabsContent>
          ))}
        </Tabs>
      </div>
    </div>
  );
}

function SaveStatus({ state, onRetry }: { state: SaveState; onRetry: () => void }) {
  if (state === "saving")
    return <span className="flex items-center gap-1.5 text-sm text-muted-foreground" role="status"><LoaderCircle className="size-4 animate-spin" aria-hidden />Saving…</span>;
  if (state === "error")
    return (
      <span className="flex items-center gap-2 text-sm text-danger-ink" role="alert">
        <TriangleAlert className="size-4" aria-hidden />Not saved
        <Button size="sm" variant="ghost" onClick={onRetry}>Try again</Button>
      </span>
    );
  return (
    <span className="flex items-center gap-1.5 text-sm text-muted-foreground" role="status">
      <CheckCircle2 className="size-4 text-ok" aria-hidden />
      {state === "saved" ? "Saved just now" : "All changes saved"}
    </span>
  );
}

export function LoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <Card className="flex flex-col items-center gap-2 px-6 py-12 text-center" role="alert">
      <span className="grid size-12 place-items-center rounded-[14px] bg-sunken text-muted-foreground"><CloudOff aria-hidden /></span>
      <h2 className="type-section-title">We couldn&apos;t load your business brain</h2>
      <p className="max-w-[440px] text-sm text-muted-foreground">Nothing is lost. Your posts keep using the last saved version until this loads again.</p>
      <Button variant="ink" className="mt-2" onClick={onRetry}><RotateCw aria-hidden />Try again</Button>
    </Card>
  );
}
