"use client";
/* (AD2) Settings: feature switches (they can only turn off what the server allows), the caption languages and market packs
   on offer, the daily AI cost warnings, the announcement banners, and the parts that are set on the server only. Each
   change asks for a reason and applies at once (in the other server processes within seconds). Names and labels come from
   the shared rules and the registries (shared/rules/system-settings.ts, the language registry, the market packs). */
import { Plus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Field } from "@/components/brand/fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ErrorState } from "@/components/ui/states";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import type { AdminAnnouncement, AdminSettings, SettingsPatch } from "@/lib/api/admin-types";
import { ANNOUNCEMENT_LEVEL_LABELS } from "@contentbee/shared/rules/announcements";
import { AI_ALERT_MAX, registryProblems, SERVER_FLAGS, SWITCHES } from "@contentbee/shared/rules/system-settings";
import { Allowed } from "./admin-shell";
import { AnnouncementDialog, DeleteAnnouncementDialog } from "./announcement-dialog";
import { ReasonDialog } from "./reason-dialog";
import { AdminHeader, describedBy, fmtDateTime, fmtNumber, Section, SkeletonRows } from "./ui";
import { useAdminChange, useAdminSettings } from "./use-admin";

export function AdminSettingsPage() {
  return (
    <Allowed permission="settings.manage">
      <Settings />
    </Allowed>
  );
}

/** A change waiting for its reason. */
type Pending = { title: string; body: string; action: string; danger?: boolean; done: string; patch: Omit<SettingsPatch, "reason"> };

function Settings() {
  const q = useAdminSettings();
  const [pending, setPending] = useState<Pending | null>(null);
  return (
    <>
      <AdminHeader title="Settings" sub="Switches and lists for the whole product. A change applies within seconds." />
      {q.isPending ? (
        <SkeletonRows rows={10} />
      ) : q.isError ? (
        <ErrorState body={q.error.message} onRetry={() => q.refetch()} />
      ) : (
        <div className="flex flex-col gap-4">
          <Announcements s={q.data} />
          <Switches s={q.data} onChange={setPending} />
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <Languages s={q.data} onChange={setPending} />
            <div className="flex flex-col gap-4">
              <Markets s={q.data} onChange={setPending} />
              <AiAlertsForm key={JSON.stringify(q.data.aiAlerts)} s={q.data} onChange={setPending} />
            </div>
          </div>
          <ServerOnly s={q.data} />
        </div>
      )}
      {pending && <SettingsDialog {...pending} onClose={() => setPending(null)} />}
    </>
  );
}

function SettingsDialog({ title, body, action, danger, done, patch, onClose }: Pending & { onClose: () => void }) {
  const go = useAdminChange((reason: string) => api.admin.updateSettings({ ...patch, reason }), { done, onDone: onClose });
  return <ReasonDialog open onOpenChange={(o) => !o && onClose()} title={title} body={body} action={action} danger={danger} busy={go.isPending} error={go.error} onSubmit={(r) => go.mutate(r)} />;
}

/** One thing that is on or off, with what it means. */
function ToggleRow({ id, title, text, badge, on, disabled, onToggle }: { id: string; title: ReactNode; text?: ReactNode; badge?: ReactNode; on: boolean; disabled?: boolean; onToggle: (on: boolean) => void }) {
  return (
    <li className="flex items-start justify-between gap-4 px-4 py-3 text-[13px]">
      <span className="min-w-0">
        <span id={`${id}-label`} className="flex flex-wrap items-center gap-2 font-semibold">
          {title}
          {badge}
        </span>
        {text && (
          <span id={`${id}-text`} className="mt-0.5 block text-muted-foreground">
            {text}
          </span>
        )}
      </span>
      <Switch checked={on} disabled={disabled} onCheckedChange={onToggle} aria-labelledby={`${id}-label`} aria-describedby={text ? `${id}-text` : undefined} />
    </li>
  );
}

const used = (n: number) => (n === 0 ? "No workspace uses it." : n === 1 ? "1 workspace uses it." : `${fmtNumber(n)} workspaces use it.`);

/* ---------- switches ---------- */

function Switches({ s, onChange }: { s: AdminSettings; onChange: (p: Pending) => void }) {
  return (
    <Section title="Feature switches" pad={false}>
      <ul className="divide-y divide-line">
        {SWITCHES.map((def) => {
          const x = s.switches.find((v) => v.id === def.id)!;
          return (
            <ToggleRow
              key={def.id}
              id={`switch-${def.id}`}
              title={def.label}
              text={x.server ? def.description : <>The server keeps this off ({def.env}), so the switch does nothing.</>}
              badge={x.server ? undefined : <Badge tone="warn">Off on the server</Badge>}
              on={x.on && x.server}
              disabled={!x.server}
              onToggle={(on) =>
                onChange({ title: `Turn ${on ? "on" : "off"}: ${def.label}`, body: on ? "It works again for every customer." : def.description, action: on ? "Turn on" : "Turn off", danger: !on, done: `${def.label} is ${on ? "on" : "off"}.`, patch: { switches: { [def.id]: on } } })
              }
            />
          );
        })}
      </ul>
    </Section>
  );
}

/* ---------- caption languages and market packs ---------- */

function Languages({ s, onChange }: { s: AdminSettings; onChange: (p: Pending) => void }) {
  const off = s.captionLanguages.filter((l) => l.state === "off").map((l) => l.code);
  const ready = s.captionLanguages.filter((l) => l.state !== "coming");
  const coming = s.captionLanguages.filter((l) => l.state === "coming");
  return (
    <Section title="Caption languages" pad={false}>
      <p className="border-b border-line px-4 py-3 text-[13px] text-muted-foreground">A workspace that already uses a language keeps it when it&apos;s off here. Nobody else can pick it.</p>
      <ul className="divide-y divide-line">
        {ready.map((l) => {
          const next = (on: boolean) => (on ? off.filter((c) => c !== l.code) : [...off, l.code]);
          return (
            <ToggleRow
              key={l.code}
              id={`lang-${l.code}`}
              title={<>{l.name} {l.native !== l.name && <span lang={l.code} className="font-normal text-muted-foreground">{l.native}</span>}</>}
              text={used(l.workspaces)}
              on={l.state === "on"}
              // the last one stays on
              disabled={l.state === "on" && !!registryProblems({ captionsOff: next(false) }).captionsOff}
              onToggle={(on) =>
                onChange({
                  title: `Turn ${on ? "on" : "off"} captions in ${l.name}`,
                  body: on ? "Every workspace whose market has it can pick it again." : `Nobody can add it from now on, and the pricing page counts one language less. ${used(l.workspaces)}${l.workspaces > 0 ? " They keep it." : ""}`,
                  action: on ? "Turn on" : "Turn off",
                  danger: !on,
                  done: `Captions in ${l.name} are ${on ? "on" : "off"}.`,
                  patch: { captionsOff: next(on) },
                })
              }
            />
          );
        })}
      </ul>
      {coming.length > 0 && <p className="border-t border-line px-4 py-3 text-xs text-muted-foreground">Not ready yet: {coming.map((l) => l.name).join(", ")}.</p>}
    </Section>
  );
}

function Markets({ s, onChange }: { s: AdminSettings; onChange: (p: Pending) => void }) {
  const off = s.markets.filter((m) => m.state === "off").map((m) => m.id);
  const ready = s.markets.filter((m) => m.state !== "coming");
  const coming = s.markets.filter((m) => m.state === "coming");
  return (
    <Section title="Market packs" pad={false}>
      <ul className="divide-y divide-line">
        {ready.map((m) => (
          <ToggleRow
            key={m.id}
            id={`market-${m.id}`}
            title={m.name}
            text={`${fmtNumber(m.countries)} ${m.countries === 1 ? "country" : "countries"}. ${used(m.workspaces)}${m.fixed ? " The default pack stays on." : ""}`}
            on={m.state === "on"}
            disabled={m.fixed}
            onToggle={(on) =>
              onChange({
                title: `Turn ${on ? "on" : "off"} the ${m.name} pack`,
                body: on ? "Its countries can be picked again." : "New workspaces can't pick its countries. Workspaces in it keep everything.",
                action: on ? "Turn on" : "Turn off",
                danger: !on,
                done: `${m.name} is ${on ? "on" : "off"}.`,
                patch: { marketsOff: on ? off.filter((x) => x !== m.id) : [...off, m.id] },
              })
            }
          />
        ))}
      </ul>
      {coming.length > 0 && <p className="border-t border-line px-4 py-3 text-xs text-muted-foreground">Not ready yet: {coming.map((m) => m.name).join(", ")}.</p>}
    </Section>
  );
}

/* ---------- AI cost warnings ---------- */

/** Empty: no warning. */
const amountOf = (text: string): { v: number | null } | { problem: string } => {
  if (text.trim() === "") return { v: null };
  const v = Number(text);
  return v > 0 && v <= AI_ALERT_MAX ? { v } : { problem: `An amount above 0, up to ${fmtNumber(AI_ALERT_MAX)}, or empty for no warning.` };
};

function AiAlertsForm({ s, onChange }: { s: AdminSettings; onChange: (p: Pending) => void }) {
  const text = (v: number | null) => (v === null ? "" : String(v));
  const [one, setOne] = useState(text(s.aiAlerts.workspaceDailyUsd));
  const [all, setAll] = useState(text(s.aiAlerts.totalDailyUsd));
  const a = amountOf(one);
  const b = amountOf(all);
  const problem = { one: "problem" in a ? a.problem : null, all: "problem" in b ? b.problem : null };
  const same = "v" in a && "v" in b && a.v === s.aiAlerts.workspaceDailyUsd && b.v === s.aiAlerts.totalDailyUsd;
  const field = (id: string, label: string, value: string, set: (v: string) => void, error: string | null) => (
    <Field label={label} htmlFor={id} error={error}>
      <Input id={id} type="number" inputMode="decimal" min={0} step="0.01" value={value} placeholder="No warning" onChange={(e) => set(e.target.value)} className="h-10 text-sm" {...describedBy(id, { error })} />
    </Field>
  );
  return (
    <Section title="AI cost warnings">
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if ("v" in a && "v" in b && !same) onChange({ title: "Change the AI cost warnings?", body: "They only warn: the Overview and the AI page show it. The caps that stop the AI are set on the server.", action: "Save warnings", done: "AI cost warnings saved.", patch: { aiAlerts: { workspaceDailyUsd: a.v, totalDailyUsd: b.v } } });
        }}
      >
        <p className="text-[13px] text-muted-foreground">Warn when a day&apos;s AI cost reaches these (US dollars, UTC days). Empty: no warning. They stop nothing.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          {field("alert-one", "One workspace, a day", one, setOne, problem.one)}
          {field("alert-all", "All together, a day", all, setAll, problem.all)}
        </div>
        <Button type="submit" variant="ghost" className="justify-self-start" disabled={same || !!problem.one || !!problem.all}>
          Save warnings
        </Button>
      </form>
    </Section>
  );
}

/* ---------- announcements ---------- */

const STATE: Record<AdminAnnouncement["state"], { label: string; tone: "ok" | "info" | "neutral" }> = { live: { label: "Showing now", tone: "ok" }, scheduled: { label: "Scheduled", tone: "info" }, ended: { label: "Ended", tone: "neutral" } };

function Announcements({ s }: { s: AdminSettings }) {
  const [open, setOpen] = useState<{ what: "edit" | "delete"; a: AdminAnnouncement } | { what: "new" } | null>(null);
  const close = () => setOpen(null);
  return (
    <Section
      title="Announcements"
      pad={false}
      aside={
        <Button size="sm" onClick={() => setOpen({ what: "new" })}>
          <Plus aria-hidden />
          New announcement
        </Button>
      }
    >
      {s.announcements.length === 0 ? (
        <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">None yet. An announcement shows on top of every page of the customer app.</p>
      ) : (
        <ul className="divide-y divide-line">
          {s.announcements.map((a) => (
            <li key={a.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 text-[13px]" data-testid={`announcement-${a.id}`}>
              <div className="min-w-0 flex-[1_1_18rem]">
                <p className="break-words">{a.text}</p>
                <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <Badge tone={STATE[a.state].tone}>{STATE[a.state].label}</Badge>
                  <span>{ANNOUNCEMENT_LEVEL_LABELS[a.level]}</span>
                  <span>{a.audience === "plan" ? `Plan: ${a.audienceLabel}` : a.audience === "workspace" ? `Only ${a.audienceLabel}` : a.audienceLabel}</span>
                  <span>
                    {fmtDateTime(a.startsAt)} {a.endsAt ? `to ${fmtDateTime(a.endsAt)}` : "until you end it"}
                  </span>
                </p>
              </div>
              <span className="flex gap-1.5">
                <Button size="sm" variant="ghost" onClick={() => setOpen({ what: "edit", a })}>
                  Edit
                </Button>
                <Button size="sm" variant="danger-ghost" onClick={() => setOpen({ what: "delete", a })}>
                  Delete
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {open?.what === "new" && <AnnouncementDialog now={s.at} onClose={close} />}
      {open?.what === "edit" && <AnnouncementDialog now={s.at} edit={open.a} onClose={close} />}
      {open?.what === "delete" && <DeleteAnnouncementDialog a={open.a} onClose={close} />}
    </Section>
  );
}

/* ---------- on the server only ---------- */

function ServerOnly({ s }: { s: AdminSettings }) {
  return (
    <Section title="Set on the server" pad={false}>
      <p className="border-b border-line px-4 py-3 text-[13px] text-muted-foreground">These need keys or are wired when the server starts, so they change in its environment, not here.</p>
      <ul className="divide-y divide-line">
        {SERVER_FLAGS.map((f) => {
          const on = !!s.server.find((x) => x.id === f.id)?.on;
          return (
            <li key={f.id} className="flex items-start justify-between gap-4 px-4 py-3 text-[13px]">
              <span className="min-w-0">
                <b className="block">{f.label}</b>
                <span className="text-muted-foreground">
                  {f.why} <code className="text-xs">{f.env}</code>
                </span>
              </span>
              <Badge tone={on ? "ok" : "neutral"} dot>
                {on ? "On" : "Off"}
              </Badge>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
