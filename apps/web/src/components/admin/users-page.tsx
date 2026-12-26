"use client";
/* (AD1) Users: search people, open one (verified, ways to log in, created, last seen, workspaces with roles, staff role),
   suspend or restore with a reason (their sessions end and they can't log in), and the privacy requests: export their
   data as a file or delete their account (both logged with the reason). Never passwords, tokens or keys. */
import { ArrowLeft, Download, Trash2, UserCheck, UserX } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/states";
import { api } from "@/lib/api";
import type { AdminUserDetail } from "@/lib/api/admin-types";
import { BRAND } from "@contentbee/shared/brand";
import { adminWorkspaceName } from "@contentbee/shared/rules/admin-permissions";
import { roleLabel } from "@contentbee/shared/rules/roles";
import { Allowed } from "./admin-shell";
import { ReasonDialog } from "./reason-dialog";
import { AdminHeader, DataTable, Facts, fmtDate, fmtDateTime, fmtNumber, Pager, SearchBox, Section, SkeletonRows, StateBadge, SuspendedBadge } from "./ui";
import { allowed, useAdminChange, useAdminMe, useAdminUser, useAdminUsers } from "./use-admin";

const METHOD_LABEL: Record<string, string> = { password: "Password", google: "Google" };

export function AdminUsersPage() {
  return (
    <Allowed permission="users.view">
      <UsersList />
    </Allowed>
  );
}

function UsersList() {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const list = useAdminUsers({ q, page });
  return (
    <>
      <AdminHeader title="Users" sub={`Everyone with a ${BRAND.name} account. Search by name, email or id.`} />
      <SearchBox label="Search users" placeholder="Name, email or id" onSearch={(v) => { setQ(v); setPage(1); }} />
      {list.isPending ? (
        <SkeletonRows />
      ) : list.isError ? (
        <ErrorState body={list.error.message} onRetry={() => list.refetch()} />
      ) : list.data.items.length === 0 ? (
        <p role="status" className="rounded-lg border border-line bg-surface px-4 py-8 text-center text-sm text-muted-foreground">No one matches “{q}”.</p>
      ) : (
        <>
          <DataTable label="Users" head={["Person", "Email verified", "Created", "Last seen", "Workspaces", "Staff", ""]}>
            {list.data.items.map((u) => (
              <tr key={u.id}>
                <td>
                  <Link href={`/admin/users/${encodeURIComponent(u.id)}`} className="font-semibold hover:underline">
                    {u.name || u.email}
                  </Link>
                  <div className="text-xs text-muted-foreground">{u.email}</div>
                </td>
                <td>{u.emailVerified ? "Yes" : <span className="text-muted-foreground">No</span>}</td>
                <td className="whitespace-nowrap">{fmtDate(u.createdAt)}</td>
                <td className="whitespace-nowrap">{u.lastSeenAt ? fmtDate(u.lastSeenAt) : <span className="text-muted-foreground">Never</span>}</td>
                <td className="tabular-nums">{fmtNumber(u.workspaces)}</td>
                <td>{u.staffRole ? <Badge tone="slate">{u.staffRole}</Badge> : <span className="text-muted-foreground">—</span>}</td>
                <td>
                  <SuspendedBadge at={u.suspendedAt} />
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

export function AdminUserPage({ id }: { id: string }) {
  return (
    <Allowed permission="users.view">
      <UserDetail id={id} />
    </Allowed>
  );
}

type Dialog = "suspend" | "restore" | "export" | "delete" | null;

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function UserDetail({ id }: { id: string }) {
  const me = useAdminMe().data;
  const router = useRouter();
  const u = useAdminUser(id);
  const [dialog, setDialog] = useState<Dialog>(null);
  const close = () => setDialog(null);
  const suspend = useAdminChange((reason: string) => api.admin.suspendUser(id, reason), { done: "Suspended. Their sessions ended; they can't log in.", onDone: close });
  const restore = useAdminChange((reason: string) => api.admin.restoreUser(id, reason), { done: "Restored. They can log in again.", onDone: close });
  const exp = useAdminChange((reason: string) => api.admin.exportUser(id, reason), {
    done: "The export is downloading.",
    onDone: (f) => {
      download(f.blob, f.filename);
      close();
    },
  });
  const del = useAdminChange((v: { reason: string; confirmEmail: string }) => api.admin.deleteUser(id, v), {
    done: (r) => (r.workspacesDeleting ? `Account deleted. ${r.workspacesDeleting} workspace${r.workspacesDeleting === 1 ? "" : "s"} only they owned will be deleted after the grace period.` : "Account deleted."),
    onDone: () => {
      close();
      router.push("/admin/users");
    },
  });
  const back = (
    <Link href="/admin/users" className="mb-1 inline-flex items-center gap-1 text-[13px] text-muted-foreground hover:text-ink">
      <ArrowLeft className="size-3.5" aria-hidden />
      Users
    </Link>
  );
  if (u.isPending) return <SkeletonRows rows={8} />;
  if (u.isError) return (<>{back}<ErrorState body={u.error.message} onRetry={() => u.refetch()} /></>);
  const d: AdminUserDetail = u.data;
  const isMe = me?.user.id === d.id;
  const staffOn = !!d.staff && !d.staff.disabled;
  return (
    <>
      <AdminHeader
        back={back}
        title={d.name || d.email}
        sub={
          <span className="flex flex-wrap items-center gap-2">
            {d.email}
            <SuspendedBadge at={d.suspendedAt} />
            {d.staff && <Badge tone="slate">Staff: {d.staff.roleName}{d.staff.disabled ? " (off)" : ""}</Badge>}
          </span>
        }
        actions={
          <>
            {allowed(me, "users.suspend") && !isMe &&
              (d.suspendedAt ? (
                <Button variant="ghost" onClick={() => setDialog("restore")}>
                  <UserCheck aria-hidden />
                  Restore
                </Button>
              ) : (
                <Button variant="danger-ghost" onClick={() => setDialog("suspend")} disabled={staffOn} title={staffOn ? "Turn their staff access off first" : undefined}>
                  <UserX aria-hidden />
                  Suspend
                </Button>
              ))}
            {allowed(me, "privacy.export") && (
              <Button variant="ghost" onClick={() => setDialog("export")}>
                <Download aria-hidden />
                Export data
              </Button>
            )}
            {allowed(me, "privacy.delete") && !isMe && (
              <Button variant="danger-ghost" onClick={() => setDialog("delete")} disabled={staffOn} title={staffOn ? "Turn their staff access off first" : undefined}>
                <Trash2 aria-hidden />
                Delete account
              </Button>
            )}
          </>
        }
      />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <Section title="Account">
          <Facts
            rows={[
              ["Email verified", d.emailVerified ? "Yes" : "No"],
              ["Ways to log in", d.methods.map((m) => METHOD_LABEL[m] ?? m).join(", ") || "—"],
              ["Two-step login", d.twoFactor ? "On" : "Off"],
              ["Created", fmtDateTime(d.createdAt)],
              ["Last seen", d.lastSeenAt ? fmtDateTime(d.lastSeenAt) : "Never"],
              ["Suspended", d.suspendedAt ? fmtDateTime(d.suspendedAt) : "No"],
              ["Staff role", d.staff ? `${d.staff.roleName}${d.staff.disabled ? " (access off)" : ""}` : "Not staff"],
              ["Id", <code key="id" className="text-xs">{d.id}</code>],
            ]}
          />
        </Section>
        <Section title={`Workspaces (${d.memberships.length})`} pad={false}>
          {d.memberships.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">Not a member of any workspace.</p>
          ) : (
            <ul className="divide-y divide-line">
              {d.memberships.map((m) => {
                const name = adminWorkspaceName({ name: m.name, owner: m.role === "owner" ? d : null });
                return (
                  <li key={m.workspaceId} className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13px]">
                    <span className="min-w-0">
                      {allowed(me, "workspaces.view") ? (
                        <Link href={`/admin/workspaces/${encodeURIComponent(m.workspaceId)}`} className="font-semibold hover:underline">{name}</Link>
                      ) : (
                        <b>{name}</b>
                      )}
                      <span className="ml-2 text-muted-foreground">{roleLabel(m.role)}</span>
                    </span>
                    <StateBadge code={m.status} />
                  </li>
                );
              })}
            </ul>
          )}
        </Section>
      </div>
      <ReasonDialog open={dialog === "suspend"} onOpenChange={(o) => !o && close()} title={`Suspend ${d.name || d.email}?`} body="Their sessions end at once and they can't log in until you restore them. Their workspaces keep running for the other members." action="Suspend" danger busy={suspend.isPending} error={suspend.error} onSubmit={(r) => suspend.mutate(r)} />
      <ReasonDialog open={dialog === "restore"} onOpenChange={(o) => !o && close()} title={`Restore ${d.name || d.email}?`} body="They can log in again." action="Restore" busy={restore.isPending} error={restore.error} onSubmit={(r) => restore.mutate(r)} />
      <ReasonDialog open={dialog === "export"} onOpenChange={(o) => !o && close()} title="Export this person's data?" body="A JSON file with their profile, ways to log in (no passwords), sessions (no tokens) and workspaces. The export is logged." action="Export" busy={exp.isPending} error={exp.error} onSubmit={(r) => exp.mutate(r)} />
      <ReasonDialog
        open={dialog === "delete"}
        onOpenChange={(o) => !o && close()}
        title={`Delete ${d.email}'s account?`}
        body="This can't be undone. Workspaces only they own start the usual deletion (with its grace period); they leave every other workspace."
        action="Delete account"
        danger
        confirm={{ label: `Type ${d.email} to confirm`, text: d.email }}
        busy={del.isPending}
        error={del.error}
        onSubmit={(reason, confirmEmail) => del.mutate({ reason, confirmEmail })}
      />
    </>
  );
}
