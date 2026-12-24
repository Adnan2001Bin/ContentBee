"use client";
import { Check, ChevronRight, ChevronsUpDown, LayoutGrid, LogOut, Plus, Search } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { NewClientDialog } from "@/components/agency/new-client-dialog";
import { useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { Count } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { WorkspaceLogo } from "@/components/ui/misc";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { useClients, useSwitchWorkspace, useWorkspace } from "@/lib/api/hooks";
import { workspaceLabel } from "@contentbee/shared/rules/initials";

/* Workspace switcher (design-system §7): search, All clients row, clients with waiting / failed counts and a health dot. */
export function WorkspaceSwitcher() {
  const ws = useWorkspace();
  const clients = useClients();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const switcher = useSwitchWorkspace();
  const qc = useQueryClient();
  const router = useRouter();
  const pathname = usePathname();

  if (!ws.data) return <Skeleton className="h-[52px] w-full rounded-md" />;
  const name = workspaceLabel(ws.data.name);
  const list = (clients.data ?? []).filter((c) => workspaceLabel(c.name).toLowerCase().includes(q.toLowerCase()));
  const totals = (clients.data ?? []).reduce((t, c) => ({ waiting: t.waiting + c.waiting, failed: t.failed + c.failed }), { waiting: 0, failed: 0 });
  const planName = ws.data.plan.charAt(0).toUpperCase() + ws.data.plan.slice(1);

  return (
    <>
    <NewClientDialog open={adding} onOpenChange={setAdding} />
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Workspace: ${name}. Switch workspace`}
          className="flex w-full items-center gap-2.5 rounded-md border border-line bg-surface p-2 text-left shadow-xs transition-colors hover:border-line-strong max-lg:justify-center max-lg:border-transparent max-lg:bg-transparent max-lg:shadow-none"
        >
          <WorkspaceLogo initials={ws.data.initials} color={ws.data.color} />
          <span className="min-w-0 flex-1 max-lg:hidden">
            <span className="block truncate type-card-title">{name}</span>
            <span className="block truncate type-micro text-muted-foreground">{[planName, ws.data.city].filter(Boolean).join(" · ")}</span>
          </span>
          <ChevronsUpDown className="size-4 text-muted-foreground max-lg:hidden" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[300px] gap-1">
        <div className="relative m-1 mb-2">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a client" aria-label="Find a client" className="h-9 pl-9" />
        </div>
        <Link
          href="/app/clients"
          onClick={() => setOpen(false)}
          className="flex items-center gap-2.5 rounded-sm bg-sunken px-2.5 py-2 text-sm text-ink-2 hover:text-ink"
        >
          <LayoutGrid className="size-[18px]" aria-hidden />
          <span className="flex-1">
            <b className="text-ink">All clients</b>
            <br />
            <span className="type-micro text-muted-foreground">
              {clients.data?.length ?? 0} workspaces · {totals.waiting} waiting · {totals.failed} failed
            </span>
          </span>
          <ChevronRight className="size-4" aria-hidden />
        </Link>
        <div className="px-2.5 pt-2.5 pb-1 text-[11px] font-semibold tracking-[.06em] text-muted-foreground uppercase">Workspaces</div>
        <ul className="flex flex-col">
          {list.map((c) => {
            const current = c.id === ws.data.id;
            return (
              <li key={c.id}>
                <button
                  type="button"
                  aria-current={current || undefined}
                  onClick={() => {
                    setOpen(false);
                    if (current) return;
                    switcher.mutate(c.id, {
                      onSuccess: (w) => {
                        toast.success(`Now working in ${workspaceLabel(w.name, { fallback: "your workspace" })}`);
                        if (/^\/app\/(studio|campaigns)\/[^/]+/.test(pathname)) router.push("/app");
                      },
                      onError: (e) => toast.error(e.message),
                    });
                  }}
                  className="flex w-full items-center gap-2.5 rounded-sm px-2.5 py-2 text-left text-sm text-ink-2 hover:bg-sunken hover:text-ink"
                >
                  <WorkspaceLogo initials={c.initials} color={c.color} size="sm" />
                  <span className="min-w-0 flex-1 truncate">{workspaceLabel(c.name)}</span>
                  {c.waiting > 0 && <Count title="Waiting for approval">{c.waiting}</Count>}
                  {c.failed > 0 && (
                    <Count danger title="Failed">
                      {c.failed}
                    </Count>
                  )}
                  <span
                    aria-label={`Health: ${c.health === "ok" ? "good" : c.health === "warn" ? "needs a look" : "problems"}`}
                    className={cn("size-2 rounded-full", c.health === "ok" ? "bg-ok" : c.health === "warn" ? "bg-warn" : "bg-danger")}
                  />
                  {current && <Check className="size-4" aria-hidden />}
                </button>
              </li>
            );
          })}
        </ul>
        <hr className="my-1.5 border-line" />
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setAdding(true);
          }}
          className="flex w-full items-center gap-2.5 rounded-sm px-2.5 py-2 text-sm text-ink-2 hover:bg-sunken hover:text-ink"
        >
          <Plus className="size-[18px]" aria-hidden />
          New workspace
        </button>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            void api.auth
              .logOut()
              .catch(() => undefined)
              .then(() => {
                qc.clear();
                router.push("/login");
              });
          }}
          className="flex w-full items-center gap-2.5 rounded-sm px-2.5 py-2 text-sm text-ink-2 hover:bg-sunken hover:text-ink"
        >
          <LogOut className="size-[18px]" aria-hidden />
          Log out
        </button>
      </PopoverContent>
    </Popover>
    </>
  );
}
