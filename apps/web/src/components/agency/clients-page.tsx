"use client";
/* All clients (wireframe 20): every client workspace with what needs attention; a row opens that workspace. */
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, Clock, Inbox, Plus, Users } from "lucide-react";
import { cn } from "cn";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/layout/app-shell";
import { Badge, Count } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Meter, WorkspaceLogo } from "@/components/ui/misc";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { useCan, useGate, useRegionFmt, useSwitchWorkspace, useWorkspace } from "@/lib/api/hooks";
import { PlanLock } from "@/components/billing/plan-lock";
import { workspaceLabel } from "@contentbee/shared/rules/initials";
import { inSentence } from "@contentbee/shared/rules/region";
import type { ClientWorkspace } from "@contentbee/shared/types";
import { NewClientDialog } from "./new-client-dialog";

type Filter = "all" | "attention" | "healthy";
const HEALTH = { ok: { label: "Healthy", tone: "ok" }, warn: { label: "Needs a look", tone: "warn" }, danger: { label: "Problems", tone: "danger" } } as const;

export function ClientsPage() {
  const router = useRouter();
  const fmt = useRegionFmt();
  const ws = useWorkspace();
  const canManage = useCan("manage");
  // (B11a) client workspaces and the all-clients view are Agency's
  const gate = useGate("clients");
  const q = useQuery({ queryKey: ["agency-overview"], queryFn: api.clients.overview, enabled: gate });
  const switcher = useSwitchWorkspace();
  const [filter, setFilter] = useState<Filter>("all");
  const [adding, setAdding] = useState(false);

  const open = (c: ClientWorkspace) => {
    if (c.id === ws.data?.id) return router.push("/app");
    switcher.mutate(c.id, {
      onSuccess: (w) => { toast.success(`Now working in ${workspaceLabel(w.name, { fallback: "your workspace" })}`); router.push("/app"); },
      onError: (e) => toast.error(e.message),
    });
  };
  const add = <Button onClick={() => setAdding(true)} disabled={!canManage}><Plus aria-hidden />New workspace</Button>;
  const head = <PageHeader title="All clients" sub="Every client workspace, and what needs you." actions={add} />;
  const dialog = <NewClientDialog open={adding} onOpenChange={setAdding} />;

  if (!gate) return <><PageHeader title="All clients" sub="Every client workspace, and what needs you." /><PlanLock gate="clients" body="Run a workspace for each client and see them all here. Upgrade to add client workspaces." /></>;
  if (q.isError) return <>{head}<Card pad="lg"><ErrorState title="We couldn't load your clients" body="Client posts keep publishing on time." onRetry={() => q.refetch()} /></Card>{dialog}</>;
  if (!q.data || !fmt || !ws.data) return <>{head}<div role="status" aria-busy="true" aria-label="Loading clients" className="flex flex-col gap-4"><div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24" />)}</div><Skeleton className="h-72" /></div></>;
  const { clients, limit } = q.data;
  if (!clients.length) return (
    <>{head}
      <Card pad="lg" className="berry-bg flex flex-col items-start gap-3">
        <h2 className="font-heading text-2xl font-semibold">Add your first client</h2>
        <p className="max-w-[420px] text-muted-foreground">Each client gets their own workspace. Nothing mixes.</p>
        {add}
      </Card>{dialog}
    </>
  );

  const current = clients.find((c) => c.id === ws.data.id);
  const rows = clients.filter((c) => filter === "all" || (filter === "healthy" ? c.health === "ok" : c.health !== "ok"));
  const waiting = clients.reduce((n, c) => n + c.waiting, 0);
  const failed = clients.reduce((n, c) => n + c.failed, 0);
  const next = clients.filter((c) => c.nextPostAt).sort((a, b) => a.nextPostAt!.localeCompare(b.nextPostAt!))[0];
  const attention = clients.filter((c) => c.health !== "ok").length;

  return (
    <>
      {head}
      <div className="flex flex-col gap-5">
        {current && (
          <div className="flex flex-wrap items-center gap-3 overflow-hidden rounded-lg border border-line bg-surface p-3.5" style={{ boxShadow: `inset 4px 0 0 ${current.color}` }}>
            <WorkspaceLogo initials={current.initials} color={current.color} />
            <span className="min-w-[12rem] flex-1 text-sm text-muted-foreground">You&apos;re working in <b className="text-ink">{workspaceLabel(current.name, { fallback: "your workspace" })}</b></span>
            <Badge tone="brand">Agency plan · {clients.length} of {limit} workspaces</Badge>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" role="list" aria-label="Summary">
          <Tile icon={<Users />} label="Clients" value={String(clients.length)} />
          <Tile icon={<Inbox />} label="Waiting for approval" value={String(waiting)} />
          <Tile icon={<AlertTriangle />} label="Failed posts" value={String(failed)} danger={failed > 0} />
          <Tile icon={<Clock />} label="Next post" value={next ? fmt.when(next.nextPostAt!) : "None"} sub={next ? workspaceLabel(next.name) : "Nothing scheduled"} />
        </div>
        <Card pad="none" className="relative overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4">
            <h2 className="text-[17px] font-semibold">Clients</h2>
            <Segmented label="Show clients" size="sm" value={filter} onChange={setFilter} options={[{ value: "all", label: `All ${clients.length}` }, { value: "attention", label: `Needs attention ${attention}` }, { value: "healthy", label: `Healthy ${clients.length - attention}` }]} />
          </div>
          {rows.length ? (
            <table className="w-full text-sm">
              <caption className="sr-only">Client workspaces</caption>
              <thead className="border-b border-line bg-sunken text-left text-xs text-muted-foreground max-md:hidden">
                <tr><th scope="col" className="px-4 py-2.5 font-semibold">Client</th><th scope="col" className="px-3 py-2.5 font-semibold">Waiting</th><th scope="col" className="px-3 py-2.5 font-semibold">Next post</th><th scope="col" className="px-3 py-2.5 font-semibold">Failed</th><th scope="col" className="px-3 py-2.5 font-semibold">Health</th><th scope="col" className="w-40 px-3 py-2.5 font-semibold">Plan usage</th><th className="w-10"><span className="sr-only">Open</span></th></tr>
              </thead>
              <tbody>
                {rows.map((c) => {
                  const h = HEALTH[c.health];
                  const name = workspaceLabel(c.name);
                  const isCurrent = c.id === ws.data.id;
                  return (
                    <tr key={c.id} className={cn("border-b border-line last:border-0 hover:bg-sunken/60 max-md:grid max-md:grid-cols-[1fr_auto] max-md:gap-x-3 max-md:gap-y-1.5 max-md:p-4", isCurrent && "bg-brand-tint/40")}>
                      <th scope="row" className="px-4 py-3 text-left font-normal max-md:col-start-1 max-md:row-start-1 max-md:p-0">
                        <button type="button" onClick={() => open(c)} className="flex items-center gap-3 rounded-sm text-left outline-none focus-visible:shadow-focus" aria-label={`Open ${name}`}>
                          <WorkspaceLogo initials={c.initials} color={c.color} size="sm" />
                          <span className="min-w-0"><b className="block truncate">{name}{isCurrent && <span className="ml-1.5 text-xs font-normal text-muted-foreground">(current)</span>}</b><span className="text-xs text-muted-foreground">{c.country} · {c.currency}</span></span>
                        </button>
                      </th>
                      <td className="px-3 py-3 max-md:col-start-2 max-md:row-start-1 max-md:p-0 max-md:text-right">{c.waiting ? <Count title="Waiting for approval">{c.waiting}</Count> : <span className="text-muted-foreground max-md:hidden">0</span>}<span className="sr-only md:hidden"> waiting</span></td>
                      <td className="px-3 py-3 text-ink-2 max-md:col-span-2 max-md:p-0 max-md:text-xs">{c.paused ? <Badge tone="warn">Paused</Badge> : c.nextPostAt ? <><span className="md:hidden">Next post </span>{inSentence(fmt.when(c.nextPostAt))}</> : <span className="text-muted-foreground">None</span>}</td>
                      <td className="px-3 py-3 max-md:hidden">{c.failed ? <Count danger title="Failed">{c.failed}</Count> : <span className="text-muted-foreground">0</span>}</td>
                      <td className="px-3 py-3 max-md:p-0"><Badge tone={h.tone} dot>{h.label}</Badge>{c.failed > 0 && <span className="ml-2 text-xs text-danger-ink md:hidden">{c.failed} failed</span>}</td>
                      <td className="px-3 py-3 max-md:col-span-2 max-md:p-0"><div className="flex items-center gap-2"><Meter value={c.usagePercent} tone={c.usagePercent >= 70 ? "warn" : "brand"} label={`${name} plan usage`} className="flex-1" /><span className="w-9 text-right text-xs tabular-nums text-muted-foreground">{c.usagePercent}%</span></div></td>
                      <td className="pr-3 max-md:hidden"><Button size="icon-sm" variant="quiet" aria-label={`Open ${name}`} onClick={() => open(c)} tabIndex={-1}><ArrowRight aria-hidden /></Button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div className="p-8 text-center"><b>No clients match</b><p className="text-sm text-muted-foreground">Try another filter.</p><Button size="sm" variant="ghost" className="mt-3" onClick={() => setFilter("all")}>Show all</Button></div>
          )}
        </Card>
      </div>
      {dialog}
    </>
  );
}

function Tile({ icon, label, value, sub, danger }: { icon: ReactNode; label: string; value: string; sub?: string; danger?: boolean }) {
  return (
    <Card pad="md" role="listitem" className="flex flex-col gap-1">
      <span className={cn("flex items-center gap-1.5 text-sm text-muted-foreground [&_svg]:size-4", danger && "text-danger-ink")}>{icon}{label}</span>
      <b className={cn("truncate font-heading text-xl tabular-nums sm:text-2xl", danger && "text-danger-ink")}>{value}</b>
      {sub && <span className="text-xs text-muted-foreground">{sub}</span>}
    </Card>
  );
}
