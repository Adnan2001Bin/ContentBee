"use client";
/* Settings (wireframe 18): Workspace, Team & roles, Telegram, Notifications, Region & languages, (R1) Trend reading,
   (G1) Your login, Audit log, Danger zone. Changes save as you go; only the owner can change them (lib/roles.ts), except
   Your login (each person's own way to log in). */
import { useHydrated } from "@/lib/use-hydrated";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Brain, Check, CloudCheck, Download, Loader2, Lock, Trash2, Unplug, UserCog } from "lucide-react";
import { cn } from "cn";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, useContext, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, WorkspaceLogo } from "@/components/ui/misc";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { useCan, useMembers, useWorkspace } from "@/lib/api/hooks";
import { businessKind } from "@contentbee/shared/rules/business-kind";
import { workspaceLabel } from "@contentbee/shared/rules/initials";
import { roleLabel } from "@contentbee/shared/rules/roles";
import type { Workspace } from "@contentbee/shared/types";
import { AuditTab, NotificationsTab, RegionTab } from "./settings-prefs";
import { TeamTab, TelegramTab } from "./settings-team";
import { TrendsTab } from "./settings-trends";
import { LoginTab } from "./settings-login";

export const TABS = [
  { id: "workspace", label: "Workspace" },
  { id: "team", label: "Team & roles" },
  { id: "telegram", label: "Telegram" },
  { id: "notifications", label: "Notifications" },
  { id: "region", label: "Region & languages" },
  { id: "trends", label: "Trend reading" },
  { id: "login", label: "Your login" },
  { id: "audit", label: "Audit log" },
  { id: "danger", label: "Danger zone" },
] as const;
export type TabId = (typeof TABS)[number]["id"];
const COLORS = ["#2F7FE0", "#0F9B8E", "#7C5CFA", "#E36B00", "#2B2A33"];

/* "All changes saved": every tab reports its saves here. */
type SaveState = "idle" | "saving" | "saved";
const SaveCtx = createContext<{ track: <T>(p: Promise<T>) => Promise<T>; locked: boolean; go: (t: TabId) => void }>({ track: (p) => p, locked: true, go: () => {} });
export const useSettings = () => useContext(SaveCtx);

/** Saves workspace fields with the shared indicator, a toast on failure, and a refetch. */
export function useSaveWorkspace() {
  const qc = useQueryClient();
  const { track } = useSettings();
  return (patch: Parameters<typeof api.settings.saveWorkspace>[0], what: string, ok?: string) =>
    track(api.settings.saveWorkspace(patch, what)).then(
      (w) => { void qc.invalidateQueries({ queryKey: ["workspace"] }); void qc.invalidateQueries({ queryKey: ["clients"] }); void qc.invalidateQueries({ queryKey: ["audit"] }); if (ok) toast(ok); return w; },
      (e: Error) => { toast.error(e.message); void qc.invalidateQueries({ queryKey: ["workspace"] }); return null; },
    );
}

export function SettingsPage() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const tab = (TABS.find((t) => t.id === params.get("tab"))?.id ?? "workspace") as TabId;
  const go = (t: TabId) => router.replace(t === "workspace" ? pathname : `${pathname}?tab=${t}`, { scroll: false });
  const ws = useWorkspace();
  const members = useMembers();
  const settings = useQuery({ queryKey: ["settings"], queryFn: api.settings.get });
  const locked = !useCan("manage");
  // (CI e2e) the role comes from the client's session: the "only the owner" note renders after hydration
  const hydrated = useHydrated();
  const [save, setSave] = useState<SaveState>("idle");
  const track = <T,>(p: Promise<T>) => {
    setSave("saving");
    return p.finally(() => setSave("saved"));
  };

  const status = (
    <span role="status" className="flex items-center gap-1.5 text-sm text-muted-foreground">
      {save === "saving" ? <><Loader2 className="size-4 animate-spin" aria-hidden />Saving…</> : <><CloudCheck className="size-4 text-ok" aria-hidden />All changes saved</>}
    </span>
  );
  const head = <PageHeader title="Settings" sub="Changes save as you go." actions={status} />;
  if (members.isError || settings.isError) return <>{head}<Card pad="lg"><ErrorState title="We couldn't load your settings" body="Nothing was changed. Posting keeps working." onRetry={() => { void members.refetch(); void settings.refetch(); }} /></Card></>;
  const ready = ws.data && members.data && settings.data;

  return (
    <SaveCtx.Provider value={{ track, locked, go }}>
      {head}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
        <nav aria-label="Settings sections" className="max-lg:-mx-4 max-lg:overflow-x-auto max-lg:px-4 max-lg:[scrollbar-width:none]">
          <ul className="flex gap-1 lg:sticky lg:top-24 lg:flex-col">
            {TABS.map((t) => (
              <li key={t.id}>
                <Link href={t.id === "workspace" ? pathname : `${pathname}?tab=${t.id}`} scroll={false} aria-current={tab === t.id ? "page" : undefined}
                  className={cn("block rounded-md px-3 py-2 text-sm whitespace-nowrap transition-colors", tab === t.id ? "bg-surface font-semibold text-ink shadow-xs ring-1 ring-line" : "text-ink-2 hover:bg-sunken hover:text-ink", t.id === "danger" && "text-danger-ink")}>
                  {t.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="flex min-w-0 flex-col gap-4">
          {hydrated && locked && ws.data && tab !== "login" && (
            <Alert tone="info" icon={<Lock />}>Only the owner can change settings. You can look around.</Alert>
          )}
          {!ready ? (
            <div role="status" aria-busy="true" aria-label="Loading settings" className="flex flex-col gap-4"><Skeleton className="h-40" /><Skeleton className="h-64" /></div>
          ) : (
            <>
              {tab === "workspace" && <WorkspaceTab ws={ws.data} />}
              {tab === "team" && <TeamTab members={members.data} plan={ws.data.plan} />}
              {tab === "telegram" && <TelegramTab members={members.data} />}
              {tab === "notifications" && <NotificationsTab notify={settings.data.notify} quiet={settings.data.quietHours} />}
              {tab === "region" && <RegionTab ws={ws.data} />}
              {tab === "trends" && <TrendsTab />}
              {tab === "login" && <LoginTab />}
              {tab === "audit" && <AuditTab members={members.data} />}
              {tab === "danger" && <DangerTab ws={ws.data} />}
            </>
          )}
        </div>
      </div>
    </SaveCtx.Provider>
  );
}

export function Section({ title, sub, action, children, id }: { title: string; sub?: ReactNode; action?: ReactNode; children: ReactNode; id?: string }) {
  const hid = `${id ?? title.toLowerCase().replace(/[^a-z]+/g, "-")}-h`;
  return (
    <Card pad="lg" role="region" aria-labelledby={hid} className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 id={hid} className="text-[17px] font-semibold">{title}</h2>{sub && <p className="mt-0.5 text-sm text-muted-foreground">{sub}</p>}</div>
        {action}
      </div>
      {children}
    </Card>
  );
}

/** A text field that saves when you leave it (if it changed). */
function Field({ id, label, value, onSave, type = "text", hint }: { id: string; label: string; value: string; onSave: (v: string) => void; type?: string; hint?: ReactNode }) {
  const { locked } = useSettings();
  const [v, setV] = useState(value);
  const [seen, setSeen] = useState(value);
  if (seen !== value) { setSeen(value); setV(value); }
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type={type} value={v} disabled={locked} onChange={(e) => setV(e.target.value)} onBlur={() => v !== value && onSave(v)} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} className="mt-1.5" />
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function WorkspaceTab({ ws }: { ws: Workspace }) {
  const { locked, go } = useSettings();
  const saveWs = useSaveWorkspace();
  const kinds = useQuery({ queryKey: ["onboarding"], queryFn: api.onboarding.get, staleTime: Infinity });
  const colors = [ws.color, ...COLORS.filter((c) => c.toLowerCase() !== ws.color.toLowerCase())];
  return (
    <Section title="Workspace" sub={<>The basics. Brand and {businessKind(ws.category).words.many} live in the <Link href="/app/brand" className="font-medium text-ink underline underline-offset-2">Business brain</Link>.</>} action={<Button size="sm" variant="ghost" asChild><Link href="/app/brand"><Brain aria-hidden />Business brain</Link></Button>}>
      <div className="flex flex-wrap items-center gap-4">
        <WorkspaceLogo initials={ws.initials} color={ws.color} />
        <div>
          <span className="text-sm font-medium" id="ws-colour">Workspace colour</span>
          <p className="text-xs text-muted-foreground">Shown next to the workspace name.</p>
          <div className="mt-2 flex gap-2" role="radiogroup" aria-labelledby="ws-colour">
            {colors.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={c === ws.color} aria-label={`Colour ${c}`} disabled={locked}
                onClick={() => c !== ws.color && saveWs({ color: c }, "the workspace colour", "Workspace colour updated")}
                className={cn("grid size-8 place-items-center rounded-full ring-offset-2 ring-offset-surface disabled:opacity-50", c === ws.color && "ring-2 ring-ink")} style={{ background: c }}>
                {c === ws.color && <Check className="size-4 text-white" aria-hidden />}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="ws-name" label="Workspace name" value={ws.name} onSave={(v) => saveWs({ name: v }, "the workspace name", "Workspace name saved")} />
        <div>
          <Label htmlFor="ws-kind">Type of business</Label>
          <NativeSelect id="ws-kind" className="mt-1.5" value={ws.category} disabled={locked} onChange={(e) => saveWs({ category: e.target.value }, "the type of business", "Type of business saved")}>
            {(kinds.data?.starters ?? [{ id: ws.category, label: ws.category }]).map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </NativeSelect>
        </div>
        <Field id="ws-city" label="City" value={ws.city} onSave={(v) => saveWs({ city: v }, "the city", "City saved")} hint={<>Country and currency: <button type="button" className="font-medium text-ink underline underline-offset-2" onClick={() => go("region")}>Region &amp; languages</button>.</>} />
        <Field id="ws-web" label="Website" type="url" value={ws.website} onSave={(v) => saveWs({ website: v }, "the website", "Website saved")} />
        <Field id="ws-phone" label="Phone for orders" type="tel" value={ws.phone} onSave={(v) => saveWs({ phone: v }, "the phone for orders", "Phone saved")} />
        <Field id="ws-hours" label="Opening hours" value={ws.hours} onSave={(v) => saveWs({ hours: v }, "the opening hours", "Opening hours saved")} />
      </div>
    </Section>
  );
}

function DangerTab({ ws }: { ws: Workspace }) {
  const qc = useQueryClient();
  const router = useRouter();
  const { locked } = useSettings();
  const members = useMembers();
  const [dialog, setDialog] = useState<null | "transfer" | "disconnect" | "delete">(null);
  const [to, setTo] = useState("");
  const [typed, setTyped] = useState("");
  // a workspace without a name: its label is what to type (the server checks the name itself, which is empty)
  const name = workspaceLabel(ws.name);
  const all = () => qc.invalidateQueries();
  const exportAll = useMutation({
    mutationFn: api.settings.exportAll,
    onSuccess: (r) => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([JSON.stringify(r.data, null, 2)], { type: "application/json" }));
      a.download = r.filename;
      a.click();
      URL.revokeObjectURL(a.href);
      toast.success("Export downloaded", { description: r.filename });
    },
    onError: (e) => toast.error(e.message),
  });
  const transfer = useMutation({ mutationFn: () => api.members.transferOwnership(to), onSuccess: (m) => { setDialog(null); void all(); toast(`${m.name} is now the owner`); }, onError: (e) => toast.error(e.message) });
  const disconnect = useMutation({ mutationFn: api.settings.disconnectAll, onSuccess: (r) => { setDialog(null); void all(); toast(`Disconnected ${r.accounts} accounts`, { description: r.held ? `${r.held} upcoming posts wait until you connect again.` : undefined }); }, onError: (e) => toast.error(e.message) });
  const del = useMutation({ mutationFn: () => api.settings.deleteWorkspace(ws.name), onSuccess: async (r) => { setDialog(null); await qc.resetQueries(); toast(`${workspaceLabel(r.deleted)} was deleted`, { description: `You're now in ${workspaceLabel(r.now, { fallback: "your other workspace" })}.` }); router.push("/app/clients"); }, onError: (e) => toast.error(e.message) });
  const others = (members.data ?? []).filter((m) => m.role !== "owner" && !m.invited);
  const posts = useQuery({ queryKey: ["posts", {}], queryFn: () => api.posts.list({}) });

  const rows = [
    { key: "export", icon: <Download />, title: "Export all data", body: "Everything in this workspace as one file.", button: <Button variant="ghost" loading={exportAll.isPending} disabled={locked} onClick={() => exportAll.mutate()}>Export</Button> },
    { key: "transfer", icon: <UserCog />, title: "Transfer ownership", body: "Make another member the Owner.", button: <Button variant="ghost" disabled={locked || !others.length} onClick={() => { setTo(others[0]?.id ?? ""); setDialog("transfer"); }}>Transfer</Button> },
    { key: "disconnect", icon: <Unplug />, title: "Disconnect all accounts", body: "Stops all posting.", button: <Button variant="danger-ghost" disabled={locked} onClick={() => setDialog("disconnect")}>Disconnect all</Button> },
    { key: "delete", icon: <Trash2 />, title: "Delete this workspace", body: "Can't be undone.", button: <Button variant="danger" disabled={locked} onClick={() => { setTyped(""); setDialog("delete"); }}>Delete workspace</Button> },
  ];
  return (
    <Section title="Danger zone" sub="Each one asks you to confirm.">
      <ul className="flex flex-col divide-y divide-line rounded-md border border-line">
        {rows.map((r) => (
          <li key={r.key} className="flex flex-wrap items-center gap-3 p-4">
            <span className="grid size-9 place-items-center rounded-sm bg-sunken [&_svg]:size-4" aria-hidden>{r.icon}</span>
            <span className="min-w-0 flex-1"><b className="block text-sm">{r.title}</b><span className="text-sm text-muted-foreground">{r.body}</span></span>
            {r.button}
          </li>
        ))}
      </ul>
      <Dialog open={dialog === "transfer"} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader><DialogTitle>Transfer ownership</DialogTitle><DialogDescription>The new owner gets billing, the team and connected accounts. You become an Approver.</DialogDescription></DialogHeader>
          <Label htmlFor="xfer-to">New owner</Label>
          <NativeSelect id="xfer-to" value={to} onChange={(e) => setTo(e.target.value)}>{others.map((m) => <option key={m.id} value={m.id}>{m.name} · {roleLabel(m.role)}</option>)}</NativeSelect>
          <DialogFooter><Button variant="ghost" onClick={() => setDialog(null)}>Cancel</Button><Button loading={transfer.isPending} onClick={() => transfer.mutate()}>Make owner</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={dialog === "disconnect"} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader><DialogTitle>Disconnect all accounts?</DialogTitle><DialogDescription>Nothing publishes until you connect again. Upcoming posts wait on hold.</DialogDescription></DialogHeader>
          <DialogFooter><Button variant="ghost" onClick={() => setDialog(null)}>Keep them</Button><Button variant="danger" loading={disconnect.isPending} onClick={() => disconnect.mutate()}>Disconnect all</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={dialog === "delete"} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader><DialogTitle>Delete {name}?</DialogTitle><DialogDescription>This deletes the plan, {posts.data?.length ?? 0} posts, results and the audit log for all {members.data?.length ?? 0} members. Connected accounts are disconnected. It can&apos;t be undone.</DialogDescription></DialogHeader>
          <Label htmlFor="del-in">Type {name} to confirm</Label>
          <Input id="del-in" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          <DialogFooter><Button variant="ghost" onClick={() => setDialog(null)}>Keep workspace</Button><Button variant="danger" disabled={typed.trim() !== name} loading={del.isPending} onClick={() => del.mutate()}>Delete forever</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </Section>
  );
}
