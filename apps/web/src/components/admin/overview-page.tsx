"use client";
/* (AD1) Admin overview: sign-ups (7 and 30 days, with a 30-day bar chart), free trials, paying workspaces by plan,
   monthly revenue from what active subscriptions pay (per billing currency), cancellations, AI cost and failed posts.
   (AD2) A warning on top when today's AI cost passed a limit from Settings. */
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { ErrorState } from "@/components/ui/states";
import type { AdminOverview } from "@/lib/api/admin-types";
import { AiCostWarning } from "./ai-cost-warning";
import { pagesFor } from "./admin-shell";
import { DayBars } from "./day-bars";
import { AdminHeader, fmtDateTime, fmtMoney, fmtNumber, Tile } from "./ui";
import { allowed, useAdminMe, useAdminOverview } from "./use-admin";
import { BRAND } from "@contentbee/shared/brand";

/** New sign-ups per day (UTC days), the last 30 days. */
export function SignUpBars({ daily, height }: { daily: AdminOverview["signUps"]["daily"]; height?: number }) {
  return (
    <DayBars
      data={daily}
      label="New sign-ups per day, last 30 days"
      head="Sign-ups"
      value={fmtNumber}
      tip={(n) => (
        <>
          <b className="tabular-nums">{fmtNumber(n)}</b> sign-up{n === 1 ? "" : "s"}
        </>
      )}
      height={height}
    />
  );
}

export function AdminOverviewPage() {
  const me = useAdminMe().data;
  const router = useRouter();
  const canSee = allowed(me, "overview.view");
  const q = useAdminOverview();
  // a role without the overview starts on its first page
  const first = me && !canSee ? pagesFor(me)[0]?.href : undefined;
  useEffect(() => {
    if (first) router.replace(first);
  }, [first, router]);
  if (!me || !canSee) return null;
  return (
    <>
      <AdminHeader title="Overview" sub={q.data ? `As of ${fmtDateTime(q.data.at)}` : `How ${BRAND.name} is doing`} />
      {q.isPending ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-busy="true">
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i} className="h-[104px] animate-pulse rounded-lg bg-sunken" />
          ))}
        </div>
      ) : q.isError ? (
        <ErrorState body={q.error.message} onRetry={() => q.refetch()} />
      ) : (
        <OverviewBody o={q.data} />
      )}
    </>
  );
}

function OverviewBody({ o }: { o: AdminOverview }) {
  const paying = o.paying.reduce((s, p) => s + p.n, 0);
  return (
    <div className="flex flex-col gap-4">
      <AiCostWarning alerts={o.aiAlerts} currency={o.aiCost.currency} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Sign-ups, 7 days" value={fmtNumber(o.signUps.d7)} sub={`${fmtNumber(o.signUps.d30)} in 30 days`} testId="tile-signups" />
        <Tile label="Free trials now" value={fmtNumber(o.trials)} />
        <Tile label="Paying workspaces" value={fmtNumber(paying)} sub={o.paying.map((p) => `${p.plan} ${fmtNumber(p.n)}`).join(" · ") || "None yet"} />
        <Tile
          label="Monthly revenue"
          value={o.revenue[0] ? fmtMoney(o.revenue[0].monthly, o.revenue[0].currency) : fmtNumber(0)}
          sub={o.revenue.length > 1 ? o.revenue.slice(1).map((r) => fmtMoney(r.monthly, r.currency)).join(" · ") : "What active subscriptions pay"}
        />
        <Tile label="Cancellations, 30 days" value={fmtNumber(o.cancellations.d30)} sub={`${fmtNumber(o.cancellations.scheduled)} set to end at the period's end`} />
        <Tile label="AI cost, 30 days" value={fmtMoney(o.aiCost.d30, o.aiCost.currency)} sub="What the AI providers charged" />
        <Tile label="Failed posts, 7 days" value={fmtNumber(o.failedPosts.d7)} />
        <Tile label="Workspaces" value={fmtNumber(o.workspaces.total)} sub={`${fmtNumber(o.workspaces.suspended)} suspended`} />
      </div>
      <section className="rounded-lg border border-line bg-surface p-4 shadow-xs" aria-label="Sign-ups per day">
        <h2 className="type-card-title">Sign-ups per day</h2>
        <p className="mb-3 text-xs text-muted-foreground">Last 30 days (UTC days)</p>
        <SignUpBars daily={o.signUps.daily} />
      </section>
    </div>
  );
}
