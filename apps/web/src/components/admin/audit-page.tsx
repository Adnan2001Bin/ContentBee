"use client";
/* (AD1) The admin audit log: every staff change and every sensitive read (view as customer, a privacy export), with
   who, when, what, the target and the reason. Filters: staff member, action, target (id or name), dates. Append-only:
   nobody can change or delete a row (the database refuses it). */
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { ErrorState } from "@/components/ui/states";
import type { AdminAuditQuery } from "@/lib/api/admin-types";
import { permissionLabel } from "@contentbee/shared/rules/admin-permissions";
import { Allowed } from "./admin-shell";
import { AdminHeader, DataTable, fmtDateTime, Pager, SkeletonRows } from "./ui";
import { useAdminAudit } from "./use-admin";

/** Plain words for the stored action keys. */
const ACTION_WORDS: Record<string, string> = {
  "staff.added": "Added staff",
  "staff.role_changed": "Changed a staff role",
  "staff.disabled": "Turned staff access off",
  "staff.enabled": "Turned staff access on",
  "staff.two_factor_reset": "Reset two-step login",
  "staff.two_factor_on": "Turned on two-step login",
  "staff.backup_code_used": "Used a backup code",
  "role.created": "Created a role",
  "role.changed": "Changed a role",
  "role.deleted": "Deleted a role",
  "user.suspended": "Suspended a person",
  "user.restored": "Restored a person",
  "workspace.suspended": "Suspended a workspace",
  "workspace.restored": "Restored a workspace",
  "workspace.viewed_as": "Viewed as the customer",
  "privacy.exported": "Exported a person's data",
  "privacy.deleted": "Deleted an account",
  // (AD2)
  "billing.trial_extended": "Extended a free trial",
  "billing.plan_canceled": "Cancelled a plan",
  "billing.plan_resumed": "Kept a plan",
  "billing.refunded": "Refunded an invoice",
  "billing.posts_granted": "Gave extra posts",
  "plan.changed": "Changed a plan",
  "plan.reset": "Put a plan back to standard",
  "trial.changed": "Changed the free trial",
  "trial.reset": "Put the free trial back to standard",
  "job.retried": "Ran a job again",
  "job.removed": "Removed a job",
  "settings.changed": "Changed settings",
  "announcement.created": "Added an announcement",
  "announcement.changed": "Changed an announcement",
  "announcement.deleted": "Deleted an announcement",
};
/** `<action>_failed`: the row written before the change was followed by a refusal (the provider's, or a job queue's). */
export const actionWord = (a: string) => ACTION_WORDS[a] ?? (a.endsWith("_failed") && ACTION_WORDS[a.slice(0, -7)] ? `${ACTION_WORDS[a.slice(0, -7)]}: didn't work` : a);

export function AdminAuditPage() {
  return (
    <Allowed permission="audit.view">
      <AuditLog />
    </Allowed>
  );
}

function AuditLog() {
  const [filter, setFilter] = useState<AdminAuditQuery>({});
  const [draft, setDraft] = useState<AdminAuditQuery>({});
  const [page, setPage] = useState(1);
  const q = useAdminAudit({ ...filter, page });
  const apply = (e: FormEvent) => {
    e.preventDefault();
    setFilter(Object.fromEntries(Object.entries(draft).filter(([, v]) => v !== "" && v !== undefined)));
    setPage(1);
  };
  const set = (k: keyof AdminAuditQuery) => (v: string) => setDraft((d) => ({ ...d, [k]: v }));
  return (
    <>
      <AdminHeader title="Audit log" sub="Every staff change and sensitive read: who, when, what and why. Nothing here can be edited or deleted." />
      <form onSubmit={apply} className="mb-3 grid gap-2 rounded-lg border border-line bg-surface p-3 sm:grid-cols-2 lg:grid-cols-[repeat(5,minmax(0,1fr))_auto] lg:items-end" aria-label="Filter the audit log">
        <label className="grid gap-1 text-xs font-semibold text-muted-foreground" htmlFor="audit-staff">
          Staff member
          <NativeSelect id="audit-staff" value={draft.staff ?? ""} onChange={(e) => set("staff")(e.target.value)}>
            <option value="">Anyone</option>
            {(q.data?.staffOptions ?? []).map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className="grid gap-1 text-xs font-semibold text-muted-foreground" htmlFor="audit-action">
          Action
          <NativeSelect id="audit-action" value={draft.action ?? ""} onChange={(e) => set("action")(e.target.value)}>
            <option value="">Any action</option>
            {(q.data?.actions ?? []).map((a) => (
              <option key={a} value={a}>
                {actionWord(a)}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className="grid gap-1 text-xs font-semibold text-muted-foreground" htmlFor="audit-target">
          Target
          <Input id="audit-target" value={draft.target ?? ""} onChange={(e) => set("target")(e.target.value)} placeholder="Email, name or id" className="h-[42px] text-sm" />
        </label>
        <label className="grid gap-1 text-xs font-semibold text-muted-foreground" htmlFor="audit-from">
          From
          <Input id="audit-from" type="date" value={draft.from ?? ""} onChange={(e) => set("from")(e.target.value)} className="h-[42px] text-sm" />
        </label>
        <label className="grid gap-1 text-xs font-semibold text-muted-foreground" htmlFor="audit-to">
          To
          <Input id="audit-to" type="date" value={draft.to ?? ""} onChange={(e) => set("to")(e.target.value)} className="h-[42px] text-sm" />
        </label>
        <div className="flex gap-2">
          <Button type="submit" variant="ghost">
            Filter
          </Button>
          {Object.keys(filter).length > 0 && (
            <Button type="button" variant="quiet" onClick={() => { setDraft({}); setFilter({}); setPage(1); }}>
              Clear
            </Button>
          )}
        </div>
      </form>
      <p className="mb-2 text-xs text-muted-foreground">Dates are UTC days.</p>
      {q.isPending ? (
        <SkeletonRows />
      ) : q.isError ? (
        <ErrorState body={q.error.message} onRetry={() => q.refetch()} />
      ) : q.data.items.length === 0 ? (
        <p role="status" className="rounded-lg border border-line bg-surface px-4 py-8 text-center text-sm text-muted-foreground">Nothing matches these filters.</p>
      ) : (
        <>
          <DataTable label="Admin audit log" head={["When", "Staff member", "Action", "Target", "Reason"]} minWidth={900}>
            {q.data.items.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap">{fmtDateTime(r.at)}</td>
                <td>{r.staff.label}</td>
                <td>
                  <div>{actionWord(r.action)}</div>
                  <div className="text-xs text-muted-foreground">{r.permission === "self" ? "Own account" : permissionLabel(r.permission)}</div>
                </td>
                <td>
                  <div className="max-w-56 truncate" title={r.targetLabel}>{r.targetLabel}</div>
                  <div className="text-xs text-muted-foreground">{r.targetType}</div>
                </td>
                <td className="max-w-80">
                  <div className="break-words">{r.reason || <span className="text-muted-foreground">—</span>}</div>
                  {Object.keys(r.detail).length > 0 && (
                    <details className="mt-0.5 text-xs text-muted-foreground">
                      <summary className="cursor-pointer w-fit">Details</summary>
                      <pre className="mt-1 max-w-80 overflow-x-auto whitespace-pre-wrap">{JSON.stringify(r.detail, null, 2)}</pre>
                    </details>
                  )}
                </td>
              </tr>
            ))}
          </DataTable>
          <Pager page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />
        </>
      )}
    </>
  );
}
