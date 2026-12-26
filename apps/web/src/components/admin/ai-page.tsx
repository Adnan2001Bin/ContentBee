"use client";
/* (AD2) AI usage and cost, from the usage records (what the AI providers charged for each call): today against the daily
   warnings, then a range of days: the total, cost per day, by model, by agent, and the most expensive workspaces with
   their cost per post. The same numbers as the cost-report command. Days are UTC days; money is in the records' own unit.
   Charts follow the dataviz rules: one hue for size, values written beside the bars, tables for everything. */
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { cn } from "cn";
import { Input } from "@/components/ui/input";
import { ErrorState } from "@/components/ui/states";
import type { AdminAi, AiQuery } from "@/lib/api/admin-types";
import { adminWorkspaceName } from "@contentbee/shared/rules/admin-permissions";
import { aiRange, aiTaskLabel, utcDay } from "@contentbee/shared/rules/ai-usage";
import { Allowed } from "./admin-shell";
import { AiCostWarning } from "./ai-cost-warning";
import { amountStep, DayBars } from "./day-bars";
import { AdminHeader, DataTable, Empty, fmtCost, fmtDateOnly, fmtNumber, Section, SkeletonRows, Tile } from "./ui";
import { allowed, useAdminAi, useAdminMe } from "./use-admin";

export function AdminAiPage() {
  return (
    <Allowed permission="ai.view">
      <AiUsage />
    </Allowed>
  );
}

const PRESETS = [7, 30, 90] as const;
const dayAt = (day: string) => new Date(`${day}T00:00:00Z`);
const daysBefore = (day: string, n: number) => utcDay(new Date(dayAt(day).getTime() - n * 864e5));

function AiUsage() {
  const [range, setRange] = useState<AiQuery>({});
  const q = useAdminAi(range);
  return (
    <>
      <AdminHeader title="AI usage and cost" sub="What the AI providers charged for every call. Days are UTC days." />
      {q.data ? (
        <div className="flex flex-col gap-4">
          <Today a={q.data} />
          <RangeRow a={q.data} onChange={setRange} />
          <div className={cn("flex flex-col gap-4 transition-opacity", q.isPlaceholderData && "opacity-60")} aria-busy={q.isPlaceholderData || undefined}>
            <Usage a={q.data} />
          </div>
        </div>
      ) : q.isError ? (
        <ErrorState body={q.error.message} onRetry={() => (range.from ? setRange({}) : void q.refetch())} />
      ) : (
        <SkeletonRows rows={10} />
      )}
    </>
  );
}

function Today({ a }: { a: AdminAi }) {
  const me = useAdminMe().data;
  const { limits } = a.today;
  const at = (v: number | null) => (v === null ? null : fmtCost(v, a.currency));
  const all = at(limits.totalDailyUsd);
  const one = at(limits.workspaceDailyUsd);
  return (
    <>
      <AiCostWarning alerts={a.today.alerts} currency={a.currency} link={false} />
      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
        <span>
          Today so far: <b className="text-ink" data-testid="ai-today">{fmtCost(a.today.cost, a.currency)}</b>.
        </span>
        <span>
          {all || one ? `Warns at ${[all && `${all} a day in all`, one && `${one} a day for one workspace`].filter(Boolean).join(" and ")}.` : "No daily warning is set."}
        </span>
        {allowed(me, "settings.manage") && (
          <Link href="/admin/settings" className="font-semibold text-brand-text underline underline-offset-2">
            Change the warnings
          </Link>
        )}
      </p>
    </>
  );
}

/** One row of filters above everything it scopes: the usual ranges first, then any two days. */
function RangeRow({ a, onChange }: { a: AdminAi; onChange: (r: AiQuery) => void }) {
  const today = a.today.day;
  const [typed, setTyped] = useState<{ from: string; to: string } | null>(null);
  const shown = typed ?? { from: a.from, to: a.to };
  const problem = typed && typed.from && typed.to ? aiRange(typed, dayAt(today)) : null;
  const pick = (next: { from: string; to: string }) => {
    setTyped(next);
    if (next.from && next.to && !("problem" in aiRange(next, dayAt(today)))) onChange(next);
  };
  const bad = problem && "problem" in problem ? problem.problem : null;
  return (
    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-line bg-surface p-3 shadow-xs" role="group" aria-label="Days to show">
      <div className="flex flex-wrap gap-1.5">
        {PRESETS.map((n) => {
          const r = { from: daysBefore(today, n - 1), to: today };
          const on = shown.from === r.from && shown.to === r.to;
          return (
            <button
              key={n}
              type="button"
              aria-pressed={on}
              onClick={() => pick(r)}
              className={cn("h-9 rounded-full border px-3 text-[13px] font-medium outline-none transition-colors focus-visible:shadow-focus", on ? "border-brand-strong bg-brand-tint text-brand-text" : "border-line hover:border-line-strong")}
            >
              Last {n} days
            </button>
          );
        })}
      </div>
      <label className="flex items-center gap-2 text-[13px] font-medium">
        From
        <Input type="date" value={shown.from} max={today} onChange={(e) => pick({ ...shown, from: e.target.value })} className="h-9 w-auto text-sm" aria-invalid={!!bad || undefined} aria-describedby={bad ? "ai-range-error" : undefined} />
      </label>
      <label className="flex items-center gap-2 text-[13px] font-medium">
        To
        <Input type="date" value={shown.to} max={today} onChange={(e) => pick({ ...shown, to: e.target.value })} className="h-9 w-auto text-sm" aria-invalid={!!bad || undefined} aria-describedby={bad ? "ai-range-error" : undefined} />
      </label>
      {bad && (
        <p id="ai-range-error" role="alert" className="w-full text-xs text-danger-ink">
          {bad}
        </p>
      )}
    </div>
  );
}

function Usage({ a }: { a: AdminAi }) {
  const me = useAdminMe().data;
  const cost = (n: number) => fmtCost(n, a.currency);
  const t = a.total;
  const days = a.daily.length;
  const span = `${fmtDateOnly(a.from)} to ${fmtDateOnly(a.to)}`;
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="AI cost" value={cost(t.cost)} sub={span} testId="ai-cost" />
        <Tile label="Cost per post" value={t.perPost === null ? "—" : cost(t.perPost)} sub={`${fmtNumber(t.posts)} ${t.posts === 1 ? "post" : "posts"} made`} />
        <Tile label="AI calls" value={fmtNumber(t.calls)} sub={`${fmtNumber(t.inputTokens + t.outputTokens)} tokens`} />
        <Tile label="Workspaces that used it" value={fmtNumber(a.workspaceCount)} sub={days > 0 ? `${cost(t.cost / days)} a day on average` : undefined} />
      </div>
      {t.calls === 0 ? (
        <Empty>No AI calls in these days.</Empty>
      ) : (
        <>
          <Section title="Cost per day">
            <DayBars data={a.daily.map((d) => ({ day: d.day, n: d.cost }))} label={`AI cost per day, ${span}`} head="Cost" value={cost} tip={(n) => <b className="tabular-nums">{cost(n)}</b>} step={amountStep} axis={64} />
          </Section>
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <CostList title="By model" what="Model" rows={a.byModel.map((m) => ({ id: `${m.provider}/${m.model}`, name: m.model, sub: m.provider, calls: m.calls, cost: m.cost }))} total={t.cost} cost={cost} />
            <CostList title="By agent" what="Agent" rows={a.byTask.map((x) => ({ id: x.task, name: aiTaskLabel(x.task), calls: x.calls, cost: x.cost }))} total={t.cost} cost={cost} />
          </div>
          <div>
            <h2 className="type-section-title">Most expensive workspaces</h2>
            <p className="mt-1 mb-2 text-[13px] text-muted-foreground">
              {a.workspaces.length < a.workspaceCount ? `The first ${fmtNumber(a.workspaces.length)} of ${fmtNumber(a.workspaceCount)}.` : "Every workspace that used the AI in these days."} Cost per post counts every post made, whoever wrote it.
            </p>
            <DataTable label="Most expensive workspaces" head={["Workspace", "Cost", "Posts", "Cost per post", "AI calls"]} minWidth={620}>
              {a.workspaces.map((w) => {
                const name = adminWorkspaceName({ name: w.name, owner: null });
                return (
                  <tr key={w.id}>
                    <td className="font-semibold">
                      {allowed(me, "workspaces.view") ? (
                        <Link href={`/admin/workspaces/${encodeURIComponent(w.id)}`} className="hover:underline">
                          {name}
                        </Link>
                      ) : (
                        name
                      )}
                    </td>
                    <td className="tabular-nums">{cost(w.cost)}</td>
                    <td className="tabular-nums">{fmtNumber(w.posts)}</td>
                    <td className="tabular-nums">{w.perPost === null ? <span className="text-muted-foreground">—</span> : cost(w.perPost)}</td>
                    <td className="tabular-nums">{fmtNumber(w.calls)}</td>
                  </tr>
                );
              })}
            </DataTable>
          </div>
        </>
      )}
    </>
  );
}

type CostRow = { id: string; name: string; sub?: string; calls: number; cost: number };

/** Costs by one dimension, the biggest first: a bar for the size, the amount and the calls as text beside it. */
function CostList({ title, what, rows, total, cost }: { title: string; what: string; rows: CostRow[]; total: number; cost: (n: number) => string }): ReactNode {
  const most = Math.max(...rows.map((r) => r.cost), 0);
  return (
    <Section title={title} pad={false}>
      <table className="w-full text-left text-[13px]">
        <caption className="sr-only">AI cost {title.toLowerCase()}</caption>
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2 font-semibold">{what}</th>
            <th scope="col" className="px-2 py-2 text-right font-semibold">Calls</th>
            <th scope="col" className="py-2 pr-4 pl-2 text-right font-semibold">Cost</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t border-line align-middle">
              <th scope="row" className="w-full px-4 py-2 font-medium">
                <span className="flex flex-wrap items-baseline gap-x-2">
                  {r.name}
                  {r.sub && <span className="text-xs font-normal text-muted-foreground">{r.sub}</span>}
                </span>
                {/* square on the baseline, 4px round at the data end */}
                <span aria-hidden className="mt-1.5 block h-2 rounded-r-[4px] bg-[var(--chart-1)]" style={{ width: `${most > 0 ? Math.max(0.5, (r.cost / most) * 100) : 0}%` }} />
              </th>
              <td className="px-2 py-2 text-right tabular-nums">{fmtNumber(r.calls)}</td>
              <td className="py-2 pr-4 pl-2 text-right whitespace-nowrap tabular-nums">
                <b>{cost(r.cost)}</b>
                <span className="block text-xs text-muted-foreground">{total > 0 ? `${Math.round((r.cost / total) * 100)}%` : ""}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  );
}
