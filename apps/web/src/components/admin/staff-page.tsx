"use client";
/* (AD1) Staff and roles. Staff: who has admin access, their role and two-step state; add an existing user with a role,
   change a role, turn access off or on, reset two-step login (each with a reason). Roles: the built-in ones (Super
   admin, Support, Billing, Read-only) and custom ones; the role editor groups the permission checkboxes the way the
   catalog does, shows what comes later (not grantable yet), and greys out what you can't give (nobody grants a
   permission they don't have). The last Super admin can't be turned off or moved to another role (the server says so). */
import { KeyRound, Pencil, Plus, ShieldOff, ShieldPlus, Trash2, UserCog } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Segmented } from "@/components/ui/segmented";
import { ErrorState } from "@/components/ui/states";
import { api } from "@/lib/api";
import type { AdminRoleRow, AdminStaffRow } from "@/lib/api/admin-types";
import {
  ADMIN_PERMISSIONS, COMING_PERMISSIONS, grantProblem, PERMISSION_GROUPS, permissionLabel, ROLE_DESCRIPTION_MAX, ROLE_NAME_MAX, SUPER_ADMIN, type PermissionDef,
} from "@contentbee/shared/rules/admin-permissions";
import { Allowed } from "./admin-shell";
import { ReasonDialog } from "./reason-dialog";
import { AdminHeader, DataTable, fmtDate, SkeletonRows } from "./ui";
import { allowed, useAdminChange, useAdminMe, useAdminStaff } from "./use-admin";

export function AdminStaffPage() {
  return (
    <Allowed permission="staff.view">
      <StaffAndRoles />
    </Allowed>
  );
}

type Tab = "staff" | "roles";

function StaffAndRoles() {
  const [tab, setTab] = useState<Tab>("staff");
  const q = useAdminStaff();
  return (
    <>
      <AdminHeader title="Staff and roles" sub="Who can use the admin area, and what each role allows." actions={<Segmented label="Show" value={tab} onChange={setTab} options={[{ value: "staff", label: "Staff" }, { value: "roles", label: "Roles" }]} />} />
      {q.isPending ? <SkeletonRows /> : q.isError ? <ErrorState body={q.error.message} onRetry={() => q.refetch()} /> : tab === "staff" ? <StaffTab staff={q.data.staff} roles={q.data.roles} /> : <RolesTab roles={q.data.roles} />}
    </>
  );
}

function RoleSelect({ roles, value, onChange, id }: { roles: AdminRoleRow[]; value: string; onChange: (v: string) => void; id: string }) {
  return (
    <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)} className="max-w-80">
      <option value="" disabled>
        Choose a role
      </option>
      {roles.map((r) => (
        <option key={r.id} value={r.id}>
          {r.name}
        </option>
      ))}
    </NativeSelect>
  );
}

type StaffDialog = { kind: "add" } | { kind: "role" | "off" | "on" | "reset"; who: AdminStaffRow } | null;

function StaffTab({ staff, roles }: { staff: AdminStaffRow[]; roles: AdminRoleRow[] }) {
  const me = useAdminMe().data;
  const manage = allowed(me, "staff.manage");
  const [dialog, setDialog] = useState<StaffDialog>(null);
  const [email, setEmail] = useState("");
  const [roleId, setRoleId] = useState("");
  const close = () => {
    setDialog(null);
    setEmail("");
    setRoleId("");
  };
  const add = useAdminChange((v: { email: string; roleId: string; reason: string }) => api.admin.addStaff(v), { done: (_r, v) => `${v.email} is staff now. They set up two-step login at their first visit.`, onDone: close });
  const setRole = useAdminChange((v: { userId: string; roleId: string; reason: string }) => api.admin.setStaffRole(v.userId, { roleId: v.roleId, reason: v.reason }), { done: "Role changed.", onDone: close });
  const off = useAdminChange((v: { userId: string; reason: string }) => api.admin.disableStaff(v.userId, v.reason), { done: "Staff access is off. Their admin sessions ended.", onDone: close });
  const on = useAdminChange((v: { userId: string; reason: string }) => api.admin.enableStaff(v.userId, v.reason), { done: "Staff access is back on.", onDone: close });
  const reset = useAdminChange((v: { userId: string; reason: string }) => api.admin.resetStaffTwoFactor(v.userId, v.reason), { done: "Two-step login reset. They set it up again at their next visit.", onDone: close });
  const who = dialog && dialog.kind !== "add" ? dialog.who : null;
  return (
    <>
      {manage && (
        <div className="mb-3">
          <Button onClick={() => setDialog({ kind: "add" })}>
            <Plus aria-hidden />
            Add staff
          </Button>
        </div>
      )}
      <DataTable label="Staff" head={["Person", "Role", "Two-step login", "Added", "Access", ...(manage ? [""] : [])]} minWidth={760}>
        {staff.map((s) => (
          <tr key={s.userId}>
            <td>
              <div className="font-semibold">{s.name || s.email}</div>
              <div className="text-xs text-muted-foreground">{s.email}</div>
            </td>
            <td>{s.roleName}</td>
            <td>{s.twoFactor ? <Badge tone="ok">On</Badge> : <Badge tone="warn">Not set up</Badge>}</td>
            <td className="whitespace-nowrap">{fmtDate(s.addedAt)}</td>
            <td>{s.disabled ? <Badge tone="neutral">Off</Badge> : <Badge tone="ok" dot>On</Badge>}</td>
            {manage && (
              <td>
                <div className="flex flex-wrap justify-end gap-1">
                  <Button variant="quiet" size="sm" onClick={() => { setRoleId(s.roleId); setDialog({ kind: "role", who: s }); }} aria-label={`Change ${s.email}'s role`}>
                    <UserCog aria-hidden />
                    <span className="max-lg:sr-only">Role</span>
                  </Button>
                  {s.disabled ? (
                    <Button variant="quiet" size="sm" onClick={() => setDialog({ kind: "on", who: s })} aria-label={`Turn ${s.email}'s access on`}>
                      <ShieldPlus aria-hidden />
                      <span className="max-lg:sr-only">Turn on</span>
                    </Button>
                  ) : (
                    <Button variant="quiet" size="sm" onClick={() => setDialog({ kind: "off", who: s })} aria-label={`Turn ${s.email}'s access off`}>
                      <ShieldOff aria-hidden />
                      <span className="max-lg:sr-only">Turn off</span>
                    </Button>
                  )}
                  {s.twoFactor && (
                    <Button variant="quiet" size="sm" onClick={() => setDialog({ kind: "reset", who: s })} aria-label={`Reset ${s.email}'s two-step login`}>
                      <KeyRound aria-hidden />
                      <span className="max-lg:sr-only">Reset two-step</span>
                    </Button>
                  )}
                </div>
              </td>
            )}
          </tr>
        ))}
      </DataTable>
      <ReasonDialog
        open={dialog?.kind === "add"}
        onOpenChange={(o) => !o && close()}
        title="Add staff"
        body="The person needs a ContentBee account first. They set up two-step login at their first visit to the admin area."
        action="Add staff"
        busy={add.isPending}
        error={add.error}
        canSubmit={/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) && !!roleId}
        onSubmit={(reason) => add.mutate({ email: email.trim(), roleId, reason })}
      >
        <label className="grid gap-1.5" htmlFor="add-staff-email">
          <span className="text-[13px] font-semibold">Their email</span>
          <Input id="add-staff-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" className="h-10 text-sm" autoFocus />
        </label>
        <label className="grid gap-1.5" htmlFor="add-staff-role">
          <span className="text-[13px] font-semibold">Role</span>
          <RoleSelect id="add-staff-role" roles={roles} value={roleId} onChange={setRoleId} />
        </label>
      </ReasonDialog>
      {who && (
        <>
          <ReasonDialog
            open={dialog?.kind === "role"}
            onOpenChange={(o) => !o && close()}
            title={`Change ${who.name || who.email}'s role`}
            action="Change role"
            busy={setRole.isPending}
            error={setRole.error}
            canSubmit={!!roleId && roleId !== who.roleId}
            onSubmit={(reason) => setRole.mutate({ userId: who.userId, roleId, reason })}
          >
            <label className="grid gap-1.5" htmlFor="staff-role">
              <span className="text-[13px] font-semibold">New role</span>
              <RoleSelect id="staff-role" roles={roles} value={roleId} onChange={setRoleId} />
            </label>
          </ReasonDialog>
          <ReasonDialog open={dialog?.kind === "off"} onOpenChange={(o) => !o && close()} title={`Turn off ${who.name || who.email}'s staff access?`} body="Their admin sessions end now and the admin area is gone for them. Their customer account keeps working." action="Turn access off" danger busy={off.isPending} error={off.error} onSubmit={(reason) => off.mutate({ userId: who.userId, reason })} />
          <ReasonDialog open={dialog?.kind === "on"} onOpenChange={(o) => !o && close()} title={`Turn ${who.name || who.email}'s staff access back on?`} body={`With the role ${who.roleName}.`} action="Turn access on" busy={on.isPending} error={on.error} onSubmit={(reason) => on.mutate({ userId: who.userId, reason })} />
          <ReasonDialog open={dialog?.kind === "reset"} onOpenChange={(o) => !o && close()} title={`Reset ${who.name || who.email}'s two-step login?`} body="Use this when they lost their phone and their backup codes. They set it up again at their next visit." action="Reset two-step login" danger busy={reset.isPending} error={reset.error} onSubmit={(reason) => reset.mutate({ userId: who.userId, reason })} />
        </>
      )}
    </>
  );
}

const ALL_DEFS = [...ADMIN_PERMISSIONS, ...COMING_PERMISSIONS] as readonly PermissionDef[];

function RolesTab({ roles }: { roles: AdminRoleRow[] }) {
  const me = useAdminMe().data;
  const manage = allowed(me, "roles.manage");
  const [editing, setEditing] = useState<AdminRoleRow | "new" | null>(null);
  const [deleting, setDeleting] = useState<AdminRoleRow | null>(null);
  const del = useAdminChange((v: { id: string; reason: string }) => api.admin.deleteRole(v.id, v.reason), { done: "Role deleted.", onDone: () => setDeleting(null) });
  return (
    <>
      {manage && (
        <div className="mb-3">
          <Button onClick={() => setEditing("new")}>
            <Plus aria-hidden />
            New role
          </Button>
        </div>
      )}
      <ul className="grid gap-3 md:grid-cols-2" aria-label="Roles">
        {roles.map((r) => (
          <li key={r.id} className="flex flex-col rounded-lg border border-line bg-surface p-4 shadow-xs" data-testid={`role-${r.name}`}>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="type-card-title">{r.name}</h2>
              {r.builtIn && <Badge tone="slate">Built-in</Badge>}
              <span className="ml-auto text-xs text-muted-foreground">
                {r.staff} staff
              </span>
            </div>
            {r.description && <p className="mt-1 text-[13px] text-muted-foreground">{r.description}</p>}
            <p className="mt-2 text-[13px]">{r.id === SUPER_ADMIN ? "Every permission, now and later." : r.permissions.length ? r.permissions.map(permissionLabel).join(" · ") : "No permissions yet."}</p>
            {manage && (
              <div className="mt-3 flex gap-1.5">
                <Button variant="ghost" size="sm" onClick={() => setEditing(r)}>
                  <Pencil aria-hidden />
                  Edit
                </Button>
                {!r.builtIn && (
                  <Button variant="danger-ghost" size="sm" onClick={() => setDeleting(r)}>
                    <Trash2 aria-hidden />
                    Delete
                  </Button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      {editing && <RoleEditor key={editing === "new" ? "new" : editing.id} role={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {deleting && (
        <ReasonDialog open onOpenChange={(o) => !o && setDeleting(null)} title={`Delete the role ${deleting.name}?`} body={deleting.staff ? `Move its ${deleting.staff} staff member${deleting.staff === 1 ? "" : "s"} to another role first.` : "Nobody has this role."} action="Delete role" danger busy={del.isPending} error={del.error} onSubmit={(reason) => del.mutate({ id: deleting.id, reason })} />
      )}
    </>
  );
}

function RoleEditor({ role, onClose }: { role: AdminRoleRow | null; onClose: () => void }) {
  const me = useAdminMe().data;
  const mine = useMemo(() => me?.permissions ?? [], [me]);
  const superAdmin = role?.id === SUPER_ADMIN;
  const [name, setName] = useState(role?.name ?? "");
  const [description, setDescription] = useState(role?.description ?? "");
  const [perms, setPerms] = useState<string[]>(role ? [...role.permissions] : []);
  const save = useAdminChange(
    (reason: string) => {
      if (!role) return api.admin.createRole({ name: name.trim(), description: description.trim(), permissions: perms, reason });
      const patch = {
        ...(name.trim() !== role.name ? { name: name.trim() } : {}),
        ...(description.trim() !== role.description ? { description: description.trim() } : {}),
        ...(!superAdmin && [...perms].sort().join() !== [...role.permissions].sort().join() ? { permissions: perms } : {}),
        reason,
      };
      return api.admin.updateRole(role.id, patch);
    },
    { done: role ? "Role saved." : "Role created.", onDone: onClose },
  );
  const had = role?.permissions ?? [];
  const problem = superAdmin ? null : grantProblem(mine, perms, had);
  const changed = !role || name.trim() !== role.name || description.trim() !== role.description || [...perms].sort().join() !== [...role.permissions].sort().join();
  const toggle = (k: string, on: boolean) => setPerms((p) => (on ? [...p, k] : p.filter((x) => x !== k)));
  return (
    <ReasonDialog
      open
      wide
      onOpenChange={(o) => !o && onClose()}
      title={role ? `Edit ${role.name}` : "New role"}
      body={superAdmin ? "Super admin always has every permission (new ones too); only its description can change." : "Tick what this role may do. You can only give permissions you have yourself."}
      action={role ? "Save role" : "Create role"}
      busy={save.isPending}
      error={save.error ?? (problem ? new Error(problem) : null)}
      canSubmit={name.trim().length >= 2 && changed && !problem}
      onSubmit={(reason) => save.mutate(reason)}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1.5" htmlFor="role-name">
          <span className="text-[13px] font-semibold">Name</span>
          <Input id="role-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={ROLE_NAME_MAX} disabled={role?.builtIn} className="h-10 text-sm" autoFocus={!role} />
        </label>
        <label className="grid gap-1.5" htmlFor="role-description">
          <span className="text-[13px] font-semibold">Description</span>
          <Input id="role-description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={ROLE_DESCRIPTION_MAX} className="h-10 text-sm" />
        </label>
      </div>
      <fieldset className="grid gap-3" disabled={superAdmin}>
        <legend className="mb-1 text-[13px] font-semibold">Permissions</legend>
        {PERMISSION_GROUPS.map((g) => {
          const defs = ALL_DEFS.filter((d) => d.group === g.id);
          if (!defs.length) return null;
          return (
            <div key={g.id} className="rounded-md border border-line p-3" role="group" aria-label={g.label}>
              <div className="mb-1.5 text-xs font-semibold tracking-[.04em] text-muted-foreground uppercase">{g.label}</div>
              <ul className="grid gap-1.5">
                {defs.map((d) => {
                  const coming = !!d.coming;
                  const checked = superAdmin ? !coming : perms.includes(d.key);
                  const cantGive = !superAdmin && !coming && !mine.includes(d.key) && !had.includes(d.key);
                  return (
                    <li key={d.key}>
                      <label className={`flex items-start gap-2.5 text-[13px] ${coming || cantGive ? "opacity-60" : ""}`}>
                        <input type="checkbox" className="mt-0.5 size-4 accent-[var(--brand-600)]" checked={checked} disabled={coming || superAdmin || (cantGive && !checked)} onChange={(e) => toggle(d.key, e.target.checked)} />
                        <span>
                          <span className="font-semibold">{d.label}</span>
                          {coming && <Badge tone="neutral" className="ml-2 h-5 text-[11px]">Coming later</Badge>}
                          {cantGive && <span className="ml-2 text-xs text-muted-foreground">(you don&apos;t have it)</span>}
                          <span className="block text-xs text-muted-foreground">{d.description}</span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </fieldset>
    </ReasonDialog>
  );
}
