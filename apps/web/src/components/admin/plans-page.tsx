"use client";
/* (AD2) Plans and pricing: the editable part of each plan (prices in ContentBee's billing currency, limits, features that
   are switched on, the lines on the card) and the free trial, checked by the same rules as the API while you type, with a
   live preview of the pricing cards (the marketing page's own cards). Names, taglines, order and "Most popular" stay in
   the plan data in code. A plan staff edited keeps its values when a new release updates that data; "Back to standard"
   gives it up. Every save asks for a reason and is written to the audit log with the old and new values. */
import { useState, type ReactNode } from "react";
import { cn } from "cn";
import { Textarea, Field } from "@/components/brand/fields";
import { PeriodToggle, PlanCard, trialCta, type Period } from "@/components/marketing/plans";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Segmented } from "@/components/ui/segmented";
import { ErrorState } from "@/components/ui/states";
import { api } from "@/lib/api";
import type { AdminPlan, AdminPlans } from "@/lib/api/admin-types";
import { useSystemSettings } from "@/lib/api/use-system-settings";
import { BRAND } from "@contentbee/shared/brand";
import { GATE_LABELS, GATES, yearlyLabel, type Gate } from "@contentbee/shared/rules/billing";
import {
  changedFields, cleanPlanEdit, cleanTrialEdit, PLAN_EDIT_NOTE, PLAN_LIMITS, planEditProblems, TRIAL_EDIT_NOTE, TRIAL_LIMITS, TRIAL_REMINDERS_MAX, trialEditProblems, type PlanEdit, type PlanEditRow, type TrialEdit,
} from "@contentbee/shared/rules/plan-edit";
import { fillRegistryText, REGISTRY_TOKENS } from "@contentbee/shared/rules/registry-text";
import type { Plan, PlanId } from "@contentbee/shared/types";
import { Allowed } from "./admin-shell";
import { ReasonDialog } from "./reason-dialog";
import { AdminHeader, describedBy, fmtDateTime, fmtNumber, Section, SkeletonRows } from "./ui";
import { useAdminChange, useAdminPlans } from "./use-admin";

export function AdminPlansPage() {
  return (
    <Allowed permission="plans.manage">
      <Plans />
    </Allowed>
  );
}

function Plans() {
  const q = useAdminPlans();
  return (
    <>
      <AdminHeader title="Plans and pricing" sub={q.data ? `Prices in ${q.data.billing.currency}, ${BRAND.name}'s billing currency, the same for every country.` : "What each plan costs and includes."} />
      {q.isPending ? (
        <SkeletonRows rows={10} />
      ) : q.isError ? (
        <ErrorState body={q.error.message} onRetry={() => q.refetch()} />
      ) : (
        <div className="flex flex-col gap-4">
          <PlanEditor data={q.data} />
          <TrialEditor data={q.data} />
        </div>
      )}
    </>
  );
}

/* ---------- fields hold text while you type; the rules read numbers ---------- */

const num = (text: string) => (text.trim() === "" ? Number.NaN : Number(text));
type PlanForm = Record<"month" | "year" | "posts" | "workspaces" | "seats" | "features", string> & { gates: Gate[] };
const valuesOf = (p: PlanEdit): PlanEdit => ({ month: p.month, year: p.year, posts: p.posts, workspaces: p.workspaces, seats: p.seats, gates: p.gates, features: p.features });
const planForm = (p: PlanEdit): PlanForm => ({ month: String(p.month), year: String(p.year), posts: String(p.posts), workspaces: String(p.workspaces), seats: String(p.seats), gates: p.gates, features: p.features.join("\n") });
const planEdit = (f: PlanForm): PlanEdit => cleanPlanEdit({ month: num(f.month), year: num(f.year), posts: num(f.posts), workspaces: num(f.workspaces), seats: num(f.seats), gates: f.gates, features: f.features.split("\n").filter((l) => l.trim()) });
/** Stored values in the order a save would keep them, so opening a plan never looks like a change. */
const storedOf = (p: PlanEdit) => cleanPlanEdit(valuesOf(p));
const rowOf = (p: AdminPlan): PlanEditRow => ({ ...valuesOf(p), id: p.id, name: p.name });

const PLAN_FIELDS: Record<keyof PlanEdit, string> = { month: "Price a month", year: "Price a year", posts: "Posts a month", workspaces: "Workspaces", seats: "Team seats", gates: "Features switched on", features: "Lines on the card" };
const TRIAL_FIELDS: Record<keyof TrialEdit, string> = { days: "Days", posts: "Posts", workspaces: "Workspaces", seats: "Team seats", researchRuns: "Research runs", weekPlans: "Week plans", aiCapUsd: "AI cost cap (USD)", remindDays: "Reminders, days before the end" };

const show = (field: string, v: unknown): string => {
  if (field === "gates") return (v as Gate[]).map((g) => GATE_LABELS[g]).join(", ") || "none";
  return Array.isArray(v) ? v.join(", ") || "none" : typeof v === "number" ? fmtNumber(v) : String(v);
};

/** What a save changes: the old and the new value of each field, before the reason is asked. */
function Changes({ changes, names }: { changes: Record<string, { from: unknown; to: unknown }>; names: Record<string, string> }) {
  return (
    <dl className="grid gap-2 rounded-md bg-sunken p-3 text-[13px]" aria-label="What changes">
      {Object.entries(changes).map(([k, c]) => (
        <div key={k}>
          <dt className="font-semibold">{names[k] ?? k}</dt>
          {k === "features" ? (
            <dd className="text-ink-2">
              {(c.from as string[]).filter((l) => !(c.to as string[]).includes(l)).map((l) => <div key={`-${l}`}>Removed: {l}</div>)}
              {(c.to as string[]).filter((l) => !(c.from as string[]).includes(l)).map((l) => <div key={`+${l}`}>Added: {l}</div>)}
              {(c.from as string[]).length === (c.to as string[]).length && (c.to as string[]).every((l) => (c.from as string[]).includes(l)) && <div>A new order</div>}
            </dd>
          ) : (
            <dd className="text-ink-2">
              {show(k, c.from)} → <b className="text-ink">{show(k, c.to)}</b>
            </dd>
          )}
        </div>
      ))}
    </dl>
  );
}

function EditedNote({ at, children }: { at: string | null; children: ReactNode }) {
  return at ? (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
      <Badge tone="info">Edited</Badge>
      Last changed {fmtDateTime(at)}. {children}
    </p>
  ) : null;
}

/* ---------- a plan ---------- */

function PlanEditor({ data }: { data: AdminPlans }) {
  const [pick, setPick] = useState(() => (data.plans.find((p) => p.popular) ?? data.plans[0]).id);
  const [drafts, setDrafts] = useState<Record<string, PlanForm>>({});
  const [period, setPeriod] = useState<Period>("month");
  const [dialog, setDialog] = useState<"save" | "reset" | null>(null);
  const { captionLanguages } = useSystemSettings();
  const plan = data.plans.find((p) => p.id === pick) ?? data.plans[0];
  const form = drafts[plan.id] ?? planForm(plan);
  const edit = planEdit(form);
  const changes = changedFields<Record<string, unknown>>(storedOf(plan), edit);
  const dirty = Object.keys(changes).length > 0;
  const problems = dirty ? planEditProblems({ ...edit, id: plan.id, name: plan.name }, data.plans.map(rowOf)) : {};
  const set = (patch: Partial<PlanForm>) => setDrafts((d) => ({ ...d, [plan.id]: { ...form, ...patch } }));
  const drop = () => setDrafts((d) => Object.fromEntries(Object.entries(d).filter(([k]) => k !== plan.id)));
  const done = () => {
    setDialog(null);
    drop();
  };
  const currency = data.billing.currency;
  const number = (k: "month" | "year" | "posts" | "workspaces" | "seats", hint?: string | null) => {
    const id = `plan-${k}`;
    const money = k === "month" || k === "year";
    return (
      <Field label={money ? `${PLAN_FIELDS[k]} (${currency})` : PLAN_FIELDS[k]} htmlFor={id} error={problems[k]} hint={hint}>
        <Input id={id} type="number" inputMode={money ? "decimal" : "numeric"} min={money ? PLAN_LIMITS.price.min : 1} step={money ? "0.01" : 1} value={form[k]} onChange={(e) => set({ [k]: e.target.value })} className="h-10 text-sm" {...describedBy(id, { error: problems[k], hint })} />
      </Field>
    );
  };
  // the cards show what is typed; a field that isn't a number yet keeps its stored value
  const shown = (p: AdminPlan): Plan => {
    const f = drafts[p.id];
    const e = f ? planEdit(f) : p;
    const n = (k: "month" | "year" | "posts" | "workspaces" | "seats") => (Number.isFinite(e[k]) ? e[k] : p[k]);
    return { id: p.id as PlanId, name: p.name, for: p.for, popular: p.popular, month: n("month"), year: n("year"), posts: n("posts"), workspaces: n("workspaces"), seats: n("seats"), gates: e.gates, features: e.features.map((l) => fillRegistryText(l, captionLanguages)) };
  };
  return (
    <>
      <Section
        title="Plans"
        aside={
          <Segmented
            label="Plan to edit"
            size="sm"
            value={plan.id}
            onChange={setPick}
            options={data.plans.map((p) => ({ value: p.id, label: p.name }))}
          />
        }
      >
        <div className="grid gap-4">
          <p className="text-[13px] text-muted-foreground">
            <b className="text-ink">{plan.name}</b>: {fmtNumber(plan.subscribers)} {plan.subscribers === 1 ? "workspace has" : "workspaces have"} it now, trials included.
          </p>
          <EditedNote at={plan.editedAt}>A new release doesn&apos;t change these values until you put it back to standard.</EditedNote>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {number("month")}
            {number("year", yearlyLabel({ month: num(form.month), year: num(form.year) }))}
            {number("posts")}
            {number("workspaces")}
            {number("seats")}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <fieldset className="grid content-start gap-2" aria-describedby={problems.gates ? "plan-gates-error" : undefined}>
              <legend className="mb-1.5 text-sm font-semibold">{PLAN_FIELDS.gates}</legend>
              {GATES.map((g) => (
                <label key={g} className="flex items-center gap-2.5 text-[13px]">
                  <input type="checkbox" className="size-4 accent-brand" checked={form.gates.includes(g)} onChange={(e) => set({ gates: e.target.checked ? [...form.gates, g] : form.gates.filter((x) => x !== g) })} />
                  {GATE_LABELS[g]}
                </label>
              ))}
              {problems.gates && <p id="plan-gates-error" role="alert" className="text-xs text-danger-ink">{problems.gates}</p>}
            </fieldset>
            <Field label={PLAN_FIELDS.features} htmlFor="plan-features" error={problems.features} hint={`One line each. ${REGISTRY_TOKENS[0]} and ${REGISTRY_TOKENS[2]} are filled in by themselves.`}>
              <Textarea id="plan-features" rows={8} value={form.features} onChange={(e) => set({ features: e.target.value })} className="text-[13px]" {...describedBy("plan-features", { error: problems.features, hint: true })} />
            </Field>
          </div>
          <Alert tone="info">{PLAN_EDIT_NOTE}</Alert>
          <div className="flex flex-wrap gap-2">
            <Button disabled={!dirty || Object.keys(problems).length > 0} onClick={() => setDialog("save")}>
              Save {plan.name}
            </Button>
            {dirty && (
              <Button variant="ghost" onClick={drop}>
                Undo my changes
              </Button>
            )}
            {plan.editedAt && !dirty && (
              <Button variant="ghost" onClick={() => setDialog("reset")}>
                Back to standard
              </Button>
            )}
          </div>
        </div>
      </Section>
      <Section title="Preview" aside={<PeriodToggle period={period} onChange={setPeriod} plans={data.plans.map(shown)} />}>
        <p className="mb-4 text-[13px] text-muted-foreground">How the plan cards look on the site{Object.keys(drafts).length > 0 ? ", with what you haven't saved yet" : ""}.</p>
        <div className="grid gap-4 xl:grid-cols-3" data-testid="plan-preview">
          {data.plans.map((p) => (
            <PlanCard
              key={p.id}
              plan={shown(p)}
              billing={data.billing}
              period={period}
              features="full"
              cta={
                <span aria-hidden className={cn(buttonVariants({ size: "lg", variant: p.popular ? "primary" : "ghost" }), "pointer-events-none mt-auto")}>
                  {trialCta(data.trial.days)}
                </span>
              }
            />
          ))}
        </div>
      </Section>
      {dialog === "save" && <SavePlan plan={plan} edit={edit} changes={changes} onDone={done} onClose={() => setDialog(null)} />}
      {dialog === "reset" && <ResetPlan plan={plan} onDone={done} onClose={() => setDialog(null)} />}
    </>
  );
}

function SavePlan({ plan, edit, changes, onDone, onClose }: { plan: AdminPlan; edit: PlanEdit; changes: Record<string, { from: unknown; to: unknown }>; onDone: () => void; onClose: () => void }) {
  const go = useAdminChange((reason: string) => api.admin.updatePlan(plan.id, { ...edit, reason }), { done: `${plan.name} saved.`, onDone });
  return (
    <ReasonDialog open onOpenChange={(o) => !o && onClose()} title={`Save ${plan.name}?`} body={PLAN_EDIT_NOTE} action={`Save ${plan.name}`} busy={go.isPending} error={go.error} onSubmit={(r) => go.mutate(r)}>
      <Changes changes={changes} names={PLAN_FIELDS} />
    </ReasonDialog>
  );
}

function ResetPlan({ plan, onDone, onClose }: { plan: AdminPlan; onDone: () => void; onClose: () => void }) {
  const changes = changedFields<Record<string, unknown>>(storedOf(plan), storedOf(plan.standard));
  const go = useAdminChange((reason: string) => api.admin.resetPlan(plan.id, reason), { done: `${plan.name} is back to standard.`, onDone });
  return (
    <ReasonDialog open onOpenChange={(o) => !o && onClose()} title={`Put ${plan.name} back to standard?`} body="It gets the values of the plan data in code again, and follows new releases." action="Back to standard" busy={go.isPending} error={go.error} onSubmit={(r) => go.mutate(r)}>
      <Changes changes={changes} names={PLAN_FIELDS} />
    </ReasonDialog>
  );
}

/* ---------- the free trial ---------- */

type TrialForm = Record<keyof TrialEdit, string>;
const TRIAL_NUMBERS = ["days", "posts", "workspaces", "seats", "researchRuns", "weekPlans", "aiCapUsd"] as const;
const trialValues = (t: TrialEdit): TrialEdit => ({ days: t.days, posts: t.posts, workspaces: t.workspaces, seats: t.seats, researchRuns: t.researchRuns, weekPlans: t.weekPlans, aiCapUsd: t.aiCapUsd, remindDays: t.remindDays });
const trialForm = (t: TrialEdit): TrialForm => ({ ...(Object.fromEntries(TRIAL_NUMBERS.map((k) => [k, String(t[k])])) as Record<(typeof TRIAL_NUMBERS)[number], string>), remindDays: t.remindDays.join(", ") });
const trialEdit = (f: TrialForm): TrialEdit =>
  cleanTrialEdit({ ...(Object.fromEntries(TRIAL_NUMBERS.map((k) => [k, num(f[k])])) as Record<(typeof TRIAL_NUMBERS)[number], number>), remindDays: f.remindDays.split(/[\s,;]+/).filter(Boolean).map(Number) });

function TrialEditor({ data }: { data: AdminPlans }) {
  const saved = trialValues(data.trial);
  const [draft, setDraft] = useState<TrialForm | null>(null);
  const [dialog, setDialog] = useState<"save" | "reset" | null>(null);
  const form = draft ?? trialForm(saved);
  const edit = trialEdit(form);
  const changes = changedFields<Record<string, unknown>>(saved, edit);
  const dirty = Object.keys(changes).length > 0;
  const problems = dirty ? trialEditProblems(edit) : {};
  const done = () => {
    setDialog(null);
    setDraft(null);
  };
  return (
    <Section title="Free trial">
      <div className="grid gap-4">
        <EditedNote at={data.trial.editedAt}>A new release doesn&apos;t change it.</EditedNote>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {TRIAL_NUMBERS.map((k) => {
            const id = `trial-${k}`;
            const r = TRIAL_LIMITS[k];
            const hint = k === "aiCapUsd" ? "What the AI may cost for one trial. Customers never see it." : null;
            return (
              <Field key={k} label={TRIAL_FIELDS[k]} htmlFor={id} error={problems[k]} hint={hint}>
                <Input id={id} type="number" inputMode={k === "aiCapUsd" ? "decimal" : "numeric"} min={r.min} max={r.max} step={k === "aiCapUsd" ? "0.01" : 1} value={form[k]} onChange={(e) => setDraft({ ...form, [k]: e.target.value })} className="h-10 text-sm" {...describedBy(id, { error: problems[k], hint })} />
              </Field>
            );
          })}
          <Field label={TRIAL_FIELDS.remindDays} htmlFor="trial-remindDays" error={problems.remindDays} hint={`Up to ${TRIAL_REMINDERS_MAX}, with commas: 3, 1`}>
            <Input id="trial-remindDays" value={form.remindDays} onChange={(e) => setDraft({ ...form, remindDays: e.target.value })} className="h-10 text-sm" {...describedBy("trial-remindDays", { error: problems.remindDays, hint: true })} />
          </Field>
        </div>
        <Alert tone="info">{TRIAL_EDIT_NOTE}</Alert>
        <div className="flex flex-wrap gap-2">
          <Button disabled={!dirty || Object.keys(problems).length > 0} onClick={() => setDialog("save")}>
            Save free trial
          </Button>
          {dirty && (
            <Button variant="ghost" onClick={() => setDraft(null)}>
              Undo my changes
            </Button>
          )}
          {data.trial.editedAt && !dirty && (
            <Button variant="ghost" onClick={() => setDialog("reset")}>
              Back to standard
            </Button>
          )}
        </div>
      </div>
      {dialog === "save" && <SaveTrial edit={edit} changes={changes} onDone={done} onClose={() => setDialog(null)} />}
      {dialog === "reset" && <ResetTrial changes={changedFields<Record<string, unknown>>(saved, trialValues(data.trial.standard))} onDone={done} onClose={() => setDialog(null)} />}
    </Section>
  );
}

function SaveTrial({ edit, changes, onDone, onClose }: { edit: TrialEdit; changes: Record<string, { from: unknown; to: unknown }>; onDone: () => void; onClose: () => void }) {
  const go = useAdminChange((reason: string) => api.admin.updateTrial({ ...edit, reason }), { done: "Free trial saved.", onDone });
  return (
    <ReasonDialog open onOpenChange={(o) => !o && onClose()} title="Save the free trial?" body={TRIAL_EDIT_NOTE} action="Save free trial" busy={go.isPending} error={go.error} onSubmit={(r) => go.mutate(r)}>
      <Changes changes={changes} names={TRIAL_FIELDS} />
    </ReasonDialog>
  );
}

function ResetTrial({ changes, onDone, onClose }: { changes: Record<string, { from: unknown; to: unknown }>; onDone: () => void; onClose: () => void }) {
  const go = useAdminChange((reason: string) => api.admin.resetTrial(reason), { done: "The free trial is back to standard.", onDone });
  return (
    <ReasonDialog open onOpenChange={(o) => !o && onClose()} title="Put the free trial back to standard?" body="It gets the values in code again, and follows new releases." action="Back to standard" busy={go.isPending} error={go.error} onSubmit={(r) => go.mutate(r)}>
      <Changes changes={changes} names={TRIAL_FIELDS} />
    </ReasonDialog>
  );
}
