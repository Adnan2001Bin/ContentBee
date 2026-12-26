"use client";
/* (AD1) Workspaces: search (name, owner's email or id), open one (plan, usage, connected accounts by platform and
   name only, the browser extension online or not, recent publish failures, members), suspend or restore with a
   reason (nothing publishes and members can't change anything while suspended), and "View as customer" (read-only,
   logged with the reason). Platform names come from the platform registry. */
import { ArrowLeft, Eye, Pause, Play } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/states";
import { api } from "@/lib/api";
import type { AdminWorkspaceDetail } from "@/lib/api/admin-types";
import { BRAND } from "@contentbee/shared/brand";
import { registry } from "@contentbee/shared/platforms/registry";
import { roleLabel } from "@contentbee/shared/rules/roles";
import { adminWorkspaceName, VIEW_AS_MINUTES } from "@contentbee/shared/rules/admin-permissions";
import { Allowed } from "./admin-shell";
import { ReasonDialog } from "./reason-dialog";
import { AdminHeader, DataTable, Facts, fmtDate, fmtDateTime, fmtMoney, fmtNumber, Pager, SearchBox, Section, SkeletonRows, StateBadge, SuspendedBadge, word } from "./ui";
import { allowed, useAdminChange, useAdminMe, useAdminWorkspace, useAdminWorkspaces } from "./use-admin";

export const platformName = (id: string) => (registry.has(id) ? registry.manifest(id).name : id);

export function AdminWorkspacesPage() {
  return (
    <Allowed permission="workspaces.view">
      <WorkspacesList />
    </Allowed>
  );
}

function WorkspacesList() {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const list = useAdminWorkspaces({ q, page });
  return (
    <>
      <AdminHeader title="Workspaces" sub={`Every business on ${BRAND.name}. Search by name, the owner's email or id.`} />
      <SearchBox label="Search workspaces" placeholder="Name, owner's email or id" onSearch={(v) => { setQ(v); setPage(1); }} />
      {list.isPending ? (
        <SkeletonRows />
      ) : list.isError ? (
        <ErrorState body={list.error.message} onRetry={() => list.refetch()} />
      ) : list.data.items.length === 0 ? (
        <p role="status" className="rounded-lg border border-line bg-surface px-4 py-8 text-center text-sm text-muted-foreground">No workspace matches “{q}”.</p>
      ) : (
        <>
          <DataTable label="Workspaces" head={["Workspace", "Owner", "Plan", "Created", "Region", "Posts this period", ""]} minWidth={860}>
            {list.data.items.map((w) => (
              <tr key={w.id}>
                <td>
                  <Link href={`/admin/workspaces/${encodeURIComponent(w.id)}`} className="font-semibold hover:underline">
                    {adminWorkspaceName(w)}
                  </Link>
                  {w.status !== "active" && <div className="text-xs text-muted-foreground">{word(w.status)}</div>}
                </td>
                <td>{w.owner ? <><div>{w.owner.name}</div><div className="text-xs text-muted-foreground">{w.owner.email}</div></> : <span className="text-muted-foreground">—</span>}</td>
                <td>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span>{w.plan.name}</span>
                    <StateBadge code={w.subscription} />
                  </div>
                </td>
                <td className="whitespace-nowrap">{fmtDate(w.createdAt)}</td>
                <td>
                  <div>{w.region.country ?? "—"}</div>
                  <div className="text-xs text-muted-foreground">{w.region.timezone ?? ""}</div>
                </td>
                <td className="tabular-nums">{fmtNumber(w.postsThisPeriod)}</td>
                <td>
                  <SuspendedBadge at={w.suspendedAt} />
                </td>
              </tr>
            ))}
          </DataTable>
          <Pager page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />
        </>
      )}
    </>
  );
}

export function AdminWorkspacePage({ id }: { id: string }) {
  return (
    <Allowed permission="workspaces.view">
      <WorkspaceDetail id={id} />
    </Allowed>
  );
}

function WorkspaceDetail({ id }: { id: string }) {
  const me = useAdminMe().data;
  const router = useRouter();
  const ws = useAdminWorkspace(id);
  const [dialog, setDialog] = useState<"suspend" | "restore" | "view" | null>(null);
  const close = () => setDialog(null);
  const suspend = useAdminChange((reason: string) => api.admin.suspendWorkspace(id, reason), { done: "Suspended. Nothing publishes; members see that it's suspended.", onDone: close });
  const restore = useAdminChange((reason: string) => api.admin.restoreWorkspace(id, reason), { done: "Restored. Publishing and changes are back on.", onDone: close });
  const view = useAdminChange((reason: string) => api.admin.startViewAs(id, reason), {
    onDone: () => {
      close();
      router.push(`/admin/workspaces/${encodeURIComponent(id)}/view`);
    },
  });
  const back = (
    <Link href="/admin/workspaces" className="mb-1 inline-flex items-center gap-1 text-[13px] text-muted-foreground hover:text-ink">
      <ArrowLeft className="size-3.5" aria-hidden />
      Workspaces
    </Link>
  );
  if (ws.isPending) return <SkeletonRows rows={8} />;
  if (ws.isError) return (<>{back}<ErrorState body={ws.error.message} onRetry={() => ws.refetch()} /></>);
  const w: AdminWorkspaceDetail = ws.data;
  const name = adminWorkspaceName(w);
  return (
    <>
      <AdminHeader
        back={back}
        title={name}
        sub={
          <span className="flex flex-wrap items-center gap-2">
            {w.plan.name}
            <StateBadge code={w.subscription} />
            {w.status !== "active" && <Badge tone="neutral">{word(w.status)}</Badge>}
            <SuspendedBadge at={w.suspendedAt} />
          </span>
        }
        actions={
          <>
            {allowed(me, "workspaces.view_as") && (
              <Button variant="ghost" onClick={() => setDialog("view")}>
                <Eye aria-hidden />
                View as customer
              </Button>
            )}
            {allowed(me, "workspaces.suspend") &&
              (w.suspendedAt ? (
                <Button variant="ghost" onClick={() => setDialog("restore")}>
                  <Play aria-hidden />
                  Restore
                </Button>
              ) : (
                <Button variant="danger-ghost" onClick={() => setDialog("suspend")}>
                  <Pause aria-hidden />
                  Suspend
                </Button>
              ))}
          </>
        }
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Section
          title="Plan and usage"
          aside={
            allowed(me, "billing.view") && w.subscription ? (
              <Link href={`/admin/billing/${encodeURIComponent(id)}`} className="text-[13px] font-semibold text-brand-text underline-offset-2 hover:underline">
                Open billing
              </Link>
            ) : undefined
          }
        >
          <Facts
            rows={[
              ["Plan", w.plan.name],
              ["Subscription", word(w.subscription)],
              ["Posts this period", w.usage.postsLimit != null ? `${fmtNumber(w.usage.posts)} of ${fmtNumber(w.usage.postsLimit)}` : fmtNumber(w.usage.posts)],
              ["Period started", fmtDate(w.usage.periodStart)],
              ["AI cost, 30 days", fmtMoney(w.usage.aiCost30d, w.usage.aiCostCurrency)],
              ["Region", [w.region.country, w.region.timezone].filter(Boolean).join(" · ") || "—"],
              ["Owner", w.owner ? `${w.owner.name} (${w.owner.email})` : "—"],
              ["Created", fmtDateTime(w.createdAt)],
              ["Suspended", w.suspendedAt ? fmtDateTime(w.suspendedAt) : "No"],
              ["Id", <code key="id" className="text-xs">{w.id}</code>],
            ]}
          />
        </Section>
        <div className="flex flex-col gap-4">
          <Section title="Connected accounts" pad={false}>
            {w.accounts.length === 0 ? (
              <p className="p-4 text-sm text-muted-foreground">No accounts connected.</p>
            ) : (
              <ul className="divide-y divide-line">
                {w.accounts.map((a, i) => (
                  <li key={`${a.platform}-${i}`} className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13px]">
                    <span className="min-w-0">
                      <b>{platformName(a.platform)}</b>
                      <span className="ml-2 text-muted-foreground">{a.name}</span>
                    </span>
                    <StateBadge code={a.status} />
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <Section title="Browser extension">
            {w.extension ? (
              <p className="flex flex-wrap items-center gap-2 text-[13px]">
                <Badge tone={w.extension.online ? "ok" : "neutral"} dot>
                  {w.extension.online ? "Online" : "Offline"}
                </Badge>
                <span className="text-muted-foreground">Last seen {fmtDateTime(w.extension.lastSeenAt)}</span>
              </p>
            ) : (
              <p className="text-[13px] text-muted-foreground">No browser paired.</p>
            )}
          </Section>
        </div>
        <Section title="Recent publish failures" pad={false}>
          {w.failures.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">None recently.</p>
          ) : (
            <ul className="divide-y divide-line">
              {w.failures.map((f) => (
                <li key={f.id} className="px-4 py-2.5 text-[13px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <b>{platformName(f.platform)}</b>
                    <span className="text-muted-foreground">{fmtDateTime(f.at)}</span>
                  </div>
                  <div className="mt-0.5 text-ink-2">{f.note || "No reason given."}</div>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section title={`Members (${w.members.length})`} pad={false}>
          <ul className="divide-y divide-line">
            {w.members.map((m, i) => (
              <li key={`${m.email}-${i}`} className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13px]">
                <span className="min-w-0">
                  <b>{m.name}</b>
                  <span className="ml-2 text-muted-foreground">{m.email}</span>
                </span>
                <span className="flex items-center gap-2">
                  <span className="text-muted-foreground">{roleLabel(m.role)}</span>
                  {m.status !== "active" && <StateBadge code={m.status} />}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      </div>
      <ReasonDialog open={dialog === "suspend"} onOpenChange={(o) => !o && close()} title={`Suspend ${name}?`} body="Nothing publishes (posts already queued fail with a plain note), members can look but can't change anything, and they see that the workspace is suspended." action="Suspend workspace" danger busy={suspend.isPending} error={suspend.error} onSubmit={(r) => suspend.mutate(r)} />
      <ReasonDialog open={dialog === "restore"} onOpenChange={(o) => !o && close()} title={`Restore ${name}?`} body="Publishing and changes are back on. Posts that failed while it was suspended stay failed; the team can publish them again." action="Restore workspace" busy={restore.isPending} error={restore.error} onSubmit={(r) => restore.mutate(r)} />
      <ReasonDialog open={dialog === "view"} onOpenChange={(o) => !o && close()} title={`View ${name} as the customer?`} body={`You see their home, calendar and approvals read-only for ${VIEW_AS_MINUTES} minutes. Nothing can be changed. The view is logged with your reason.`} action="View as customer" busy={view.isPending} error={view.error} onSubmit={(r) => view.mutate(r)} />
    </>
  );
}
