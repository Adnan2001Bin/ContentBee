"use client";
/* (AD2) Write, change or delete an announcement banner: what it says, how urgent it is, who sees it (everyone, one plan or
   one workspace) and from when until when. Times are typed in the staff member's own time zone and sent as instants; a new
   one starts now by the API's clock. The preview is the banner customers see. Checked by the same rules as the API. */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { Field, Textarea } from "@/components/brand/fields";
import { AnnouncementBox } from "@/components/layout/announcements";
import { usePlans } from "@/components/marketing/plans";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { api } from "@/lib/api";
import type { AdminAnnouncement } from "@/lib/api/admin-types";
import { adminWorkspaceName } from "@contentbee/shared/rules/admin-permissions";
import {
  ANNOUNCEMENT_AUDIENCES, ANNOUNCEMENT_LEVEL_LABELS, ANNOUNCEMENT_LEVELS, ANNOUNCEMENT_TEXT, ANNOUNCEMENTS_SHOWN, announcementProblems, type AnnouncementAudience, type AnnouncementEdit, type AnnouncementLevel,
} from "@contentbee/shared/rules/announcements";
import { ReasonDialog } from "./reason-dialog";
import { describedBy } from "./ui";
import { allowed, aqk, useAdminChange, useAdminMe } from "./use-admin";

/** A moment as the value of a date and time field, in this browser's time zone, to the minute. */
const toField = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
/** Back to an instant; `was`: a field nobody touched keeps its exact moment (seconds too). */
const fromField = (field: string, was: string | null): string | null => {
  if (!field) return null;
  if (was && field === toField(was)) return was;
  const d = new Date(field);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString();
};

const AUDIENCE: Record<AnnouncementAudience, string> = { all: "Everyone", plan: "Everyone on one plan", workspace: "One workspace" };

export function AnnouncementDialog({ now, edit, onClose }: { now: string; edit?: AdminAnnouncement; onClose: () => void }) {
  const [text, setText] = useState(edit?.text ?? "");
  const [level, setLevel] = useState<AnnouncementLevel>(edit?.level ?? "info");
  const [audience, setAudience] = useState<AnnouncementAudience>(edit?.audience ?? "all");
  const [plan, setPlan] = useState(edit?.audience === "plan" ? (edit.audienceId ?? "") : "");
  const [workspace, setWorkspace] = useState<{ id: string; name: string } | null>(edit?.audience === "workspace" && edit.audienceId ? { id: edit.audienceId, name: edit.audienceLabel } : null);
  const [start, setStart] = useState(toField(edit?.startsAt ?? now));
  const [end, setEnd] = useState(toField(edit?.endsAt ?? null));
  const plans = usePlans().data?.plans ?? [];
  const value: AnnouncementEdit = {
    text: text.trim(), level, audience, audienceId: audience === "plan" ? plan || null : audience === "workspace" ? (workspace?.id ?? null) : null,
    startsAt: fromField(start, edit?.startsAt ?? null) ?? "", endsAt: fromField(end, edit?.endsAt ?? null),
  };
  const problems = announcementProblems(value);
  // what isn't filled in yet isn't a mistake: the button waits for it, the field doesn't turn red
  const shown = { ...problems, ...(text.trim() === "" ? { text: undefined } : {}), ...(value.audienceId === null ? { audienceId: undefined } : {}) };
  const go = useAdminChange((reason: string) => (edit ? api.admin.updateAnnouncement(edit.id, { ...value, reason }) : api.admin.createAnnouncement({ ...value, reason })), { done: edit ? "Announcement saved." : "Announcement added.", onDone: onClose });
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    <ReasonDialog open wide onOpenChange={(o) => !o && onClose()} title={edit ? "Change the announcement" : "New announcement"} body={`Shows on top of every page of the customer app until they close it. At most ${ANNOUNCEMENTS_SHOWN} at once, the most urgent first.`} action={edit ? "Save announcement" : "Add announcement"} busy={go.isPending} error={go.error} canSubmit={Object.keys(problems).length === 0} onSubmit={(r) => go.mutate(r)}>
      <Field label="Message" htmlFor="an-text" error={shown.text} hint={`${text.trim().length} of ${ANNOUNCEMENT_TEXT.max}. Plain text, without links.`}>
        <Textarea id="an-text" rows={3} maxLength={ANNOUNCEMENT_TEXT.max} value={text} onChange={(e) => setText(e.target.value)} className="min-h-[76px] text-sm" autoFocus {...describedBy("an-text", { error: shown.text, hint: true })} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="How urgent" htmlFor="an-level">
          <NativeSelect id="an-level" value={level} onChange={(e) => setLevel(e.target.value as AnnouncementLevel)}>
            {ANNOUNCEMENT_LEVELS.map((l) => <option key={l} value={l}>{ANNOUNCEMENT_LEVEL_LABELS[l]}</option>)}
          </NativeSelect>
        </Field>
        <Field label="Who sees it" htmlFor="an-audience">
          <NativeSelect id="an-audience" value={audience} onChange={(e) => setAudience(e.target.value as AnnouncementAudience)}>
            {ANNOUNCEMENT_AUDIENCES.map((a) => <option key={a} value={a}>{AUDIENCE[a]}</option>)}
          </NativeSelect>
        </Field>
      </div>
      {audience === "plan" && (
        <Field label="Plan" htmlFor="an-plan" error={shown.audienceId}>
          <NativeSelect id="an-plan" value={plan} onChange={(e) => setPlan(e.target.value)} {...describedBy("an-plan", { error: shown.audienceId })}>
            <option value="">Pick a plan</option>
            {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </NativeSelect>
        </Field>
      )}
      {audience === "workspace" && <WorkspacePicker value={workspace} onChange={setWorkspace} error={shown.audienceId} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Starts" htmlFor="an-start" error={shown.startsAt} hint={`Your time zone: ${zone}`}>
          <Input id="an-start" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} className="h-10 text-sm" {...describedBy("an-start", { error: shown.startsAt, hint: true })} />
        </Field>
        <Field label="Ends (optional)" htmlFor="an-end" error={shown.endsAt} hint="Empty: until you end it.">
          <Input id="an-end" type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} className="h-10 text-sm" {...describedBy("an-end", { error: shown.endsAt, hint: true })} />
        </Field>
      </div>
      {text.trim() && (
        <div role="group" aria-label="What customers see">
          <p className="mb-1.5 text-xs text-muted-foreground">What customers see</p>
          <AnnouncementBox level={level} text={text.trim()} />
        </div>
      )}
    </ReasonDialog>
  );
}

/** Finds a workspace by its name, its owner's email or its id; without the Workspaces page, only by id. */
function WorkspacePicker({ value, onChange, error }: { value: { id: string; name: string } | null; onChange: (w: { id: string; name: string } | null) => void; error?: string }) {
  const canSearch = allowed(useAdminMe().data, "workspaces.view");
  const [typed, setTyped] = useState("");
  const [asked, setAsked] = useState("");
  const list = useQuery({ queryKey: aqk.workspaces({ q: asked, page: 1 }), queryFn: () => api.admin.workspaces({ q: asked, page: 1 }), enabled: canSearch && asked !== "" });
  if (value)
    return (
      <div className="flex items-center justify-between gap-3 rounded-md border border-line px-3 py-2 text-sm">
        <span className="min-w-0 truncate">
          Workspace: <b>{value.name}</b>
        </span>
        <Button type="button" size="sm" variant="ghost" onClick={() => onChange(null)}>
          Pick another
        </Button>
      </div>
    );
  const find = () => {
    const t = typed.trim();
    if (!t) return;
    if (canSearch) setAsked(t);
    else onChange({ id: t, name: t });
  };
  return (
    <Field label="Workspace" htmlFor="an-workspace" error={error} hint={canSearch ? "Its name, its owner's email or its id." : "Its id."}>
      <div className="flex gap-2">
        <Input
          id="an-workspace"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault(); // finds, doesn't send the form
            find();
          }}
          className="h-10 text-sm"
          autoComplete="off"
          {...describedBy("an-workspace", { error, hint: true })}
        />
        <Button type="button" variant="ghost" onClick={find} loading={list.isFetching}>
          <Search aria-hidden />
          {canSearch ? "Find" : "Use"}
        </Button>
      </div>
      {list.isError ? (
        <span role="alert" className="text-xs text-danger-ink">{list.error.message}</span>
      ) : list.data && list.data.items.length === 0 ? (
        <span role="status" className="text-xs text-muted-foreground">No workspace matches “{asked}”.</span>
      ) : list.data ? (
        <ul className="divide-y divide-line rounded-md border border-line" aria-label="Workspaces found">
          {list.data.items.slice(0, 5).map((w) => (
            <li key={w.id}>
              <button type="button" onClick={() => onChange({ id: w.id, name: adminWorkspaceName(w) })} className="flex w-full items-baseline justify-between gap-3 px-3 py-2 text-left text-sm outline-none hover:bg-sunken focus-visible:shadow-focus">
                <b className="min-w-0 truncate">{adminWorkspaceName(w)}</b>
                <span className="min-w-0 truncate text-xs text-muted-foreground">{w.owner?.email}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </Field>
  );
}

export function DeleteAnnouncementDialog({ a, onClose }: { a: AdminAnnouncement; onClose: () => void }) {
  const go = useAdminChange((reason: string) => api.admin.deleteAnnouncement(a.id, reason), { done: "Announcement deleted.", onDone: onClose });
  return <ReasonDialog open onOpenChange={(o) => !o && onClose()} title="Delete this announcement?" body={<p className="break-words">“{a.text}” Customers stop seeing it. The audit log keeps what it said.</p>} action="Delete announcement" danger busy={go.isPending} error={go.error} onSubmit={(r) => go.mutate(r)} />;
}
