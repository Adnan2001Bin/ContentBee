"use client";
/* (AD1) Admin overview: sign-ups (7 and 30 days, with a 30-day bar chart), free trials, paying workspaces by plan,
   monthly revenue from the plan prices of active subscriptions (per billing currency), cancellations, AI cost and
   failed posts. The chart follows the dataviz rules: one series in one hue, thin bars with a 2px gap and rounded data
   ends on the baseline, one quiet axis, a hover/keyboard tooltip and a table view. */
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { TableView } from "@/components/analytics/charts";
import { ErrorState } from "@/components/ui/states";
import type { AdminOverview } from "@/lib/api/admin-types";
import { pagesFor } from "./admin-shell";
import { AdminHeader, fmtDateTime, fmtDay, fmtMoney, fmtNumber } from "./ui";
import { allowed, useAdminMe, useAdminOverview } from "./use-admin";

function Tile({ label, value, sub, testId }: { label: string; value: string; sub?: string; testId?: string }) {
  return (
    <div className="rounded-lg border border-line bg-surface p-4 shadow-xs" data-testid={testId}>
      <div className="text-xs font-semibold text-muted-foreground">{label}</div>
      <div className="mt-1.5 text-[26px] leading-8 font-semibold tracking-[-0.02em] tabular-nums">{value}</div>
      {sub && <div className="mt-1 text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** A bar with a 4px rounded top on the baseline (no rounding at the base). */
function barPath(x: number, y: number, w: number, h: number) {
  const r = Math.min(4, w / 2, h);
  return `M${x} ${y + h}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + h}Z`;
}

export function SignUpBars({ daily, height = 200 }: { daily: AdminOverview["signUps"]["daily"]; height?: number }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const n = daily.length;
  const max = Math.max(1, ...daily.map((d) => d.n));
  const step = max <= 4 ? 1 : max <= 10 ? 2 : Math.ceil(max / 4 / 5) * 5;
  const top = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: top / step + 1 }, (_, i) => i * step);
  const pad = { l: 32, r: 8, t: 10, b: 24 };
  const w = Math.max(260, width);
  const iw = w - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const slot = iw / Math.max(1, n);
  const bw = Math.max(2, slot - 2); // a 2px surface gap between bars
  const y = (v: number) => pad.t + ih - (v / top) * ih;
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 56))));
  const label = "New sign-ups per day, last 30 days";
  return (
    <div ref={ref} className="relative">
      {width > 0 && (
        <svg
          width={w}
          height={height}
          role="img"
          aria-label={`${label}. Use the arrow keys to read each day.`}
          tabIndex={0}
          className="block overflow-visible outline-none focus-visible:rounded-md focus-visible:shadow-glow"
          onPointerLeave={() => setHover(null)}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
              e.preventDefault();
              setHover((h) => Math.max(0, Math.min(n - 1, (h ?? (e.key === "ArrowRight" ? -1 : n)) + (e.key === "ArrowRight" ? 1 : -1))));
            }
            if (e.key === "Escape") setHover(null);
          }}
          onBlur={() => setHover(null)}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={pad.l + iw} y1={y(t)} y2={y(t)} stroke="var(--line)" strokeWidth={1} />
              <text x={pad.l - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
                {fmtNumber(t)}
              </text>
            </g>
          ))}
          {daily.map((d, i) => {
            const x = pad.l + i * slot + 1;
            const h = Math.max(0, pad.t + ih - y(d.n));
            return (
              <g key={d.day} onPointerEnter={() => setHover(i)}>
                {/* the hit target is the whole column, bigger than the bar */}
                <rect x={pad.l + i * slot} y={pad.t} width={slot} height={ih} fill="transparent" />
                {d.n > 0 && <path d={barPath(x, y(d.n), bw, h)} fill={hover === i ? "var(--brand-600)" : "var(--chart-1)"} />}
              </g>
            );
          })}
          {daily.map((d, i) => ((i % every === 0 && n - 1 - i >= every) || i === n - 1) && (
            <text key={d.day} x={pad.l + i * slot + slot / 2} y={height - 6} textAnchor={i === n - 1 ? "end" : "middle"} className="fill-muted-foreground text-[11px]">
              {fmtDay(d.day)}
            </text>
          ))}
        </svg>
      )}
      {hover !== null && width > 0 && (
        <div role="status" className="pointer-events-none absolute z-10 min-w-28 rounded-md border border-line bg-raised px-3 py-2 text-xs shadow-md" style={{ left: Math.min(Math.max(0, pad.l + hover * slot - 48), w - 128), top: 0 }}>
          <div className="text-muted-foreground">{fmtDay(daily[hover].day)}</div>
          <div>
            <b className="tabular-nums">{fmtNumber(daily[hover].n)}</b> sign-up{daily[hover].n === 1 ? "" : "s"}
          </div>
        </div>
      )}
      <TableView caption={label} head={["Day", "Sign-ups"]} rows={daily.map((d) => [fmtDay(d.day), fmtNumber(d.n)])} />
    </div>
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
      <AdminHeader title="Overview" sub={q.data ? `As of ${fmtDateTime(q.data.at)}` : "How ContentBee is doing"} />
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
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Sign-ups, 7 days" value={fmtNumber(o.signUps.d7)} sub={`${fmtNumber(o.signUps.d30)} in 30 days`} testId="tile-signups" />
        <Tile label="Free trials now" value={fmtNumber(o.trials)} />
        <Tile label="Paying workspaces" value={fmtNumber(paying)} sub={o.paying.map((p) => `${p.plan} ${fmtNumber(p.n)}`).join(" · ") || "None yet"} />
        <Tile
          label="Monthly revenue"
          value={o.revenue[0] ? fmtMoney(o.revenue[0].monthly, o.revenue[0].currency) : fmtNumber(0)}
          sub={o.revenue.length > 1 ? o.revenue.slice(1).map((r) => fmtMoney(r.monthly, r.currency)).join(" · ") : "From plan prices of active subscriptions"}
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
