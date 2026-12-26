"use client";
/* (AD1, AD2) One bar per day: sign-ups on the Overview, AI cost on its page. It follows the dataviz rules: one series in
   one hue, thin bars with a 2px gap and rounded data ends on the baseline, one quiet axis, a hover and arrow-key tooltip,
   and every value in the table view below. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { TableView } from "@/components/analytics/charts";
import { fmtDay } from "./ui";

export type DayValue = { day: string; n: number };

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

/** Whole numbers (sign-ups): 1, 2, then steps of 5. */
export const countStep = (max: number) => (max <= 4 ? 1 : max <= 10 ? 2 : Math.ceil(max / 4 / 5) * 5);
/** Amounts: 1, 2 or 5 times a power of ten, about four lines. */
export function amountStep(max: number) {
  const raw = Math.max(max, 0.0001) / 4;
  const unit = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((k) => k * unit).find((s) => s >= raw) ?? raw;
}

export function DayBars({ data, label, head, value, tip, step = countStep, axis = 32, height = 200 }: {
  data: readonly DayValue[];
  /** What the chart shows (for screen readers and the table). */
  label: string;
  /** The value column's title in the table. */
  head: string;
  /** A value in words: on the axis and in the table. */
  value: (n: number) => string;
  tip: (n: number) => ReactNode;
  step?: (max: number) => number;
  /** Room for the axis numbers. */
  axis?: number;
  height?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const n = data.length;
  const most = Math.max(0, ...data.map((d) => d.n));
  const by = step(most);
  const lines = Math.max(1, Math.ceil(most / by - 1e-9));
  const top = lines * by;
  const ticks = Array.from({ length: lines + 1 }, (_, i) => i * by);
  const pad = { l: axis, r: 8, t: 10, b: 24 };
  const w = Math.max(260, width);
  const iw = w - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const slot = iw / Math.max(1, n);
  // a 2px surface gap between bars, never thicker than 24px
  const bw = Math.min(24, Math.max(1, slot - (slot > 4 ? 2 : 0.5)));
  const y = (v: number) => pad.t + ih - (v / top) * ih;
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 56))));
  const shown = hover !== null ? data[hover] : undefined;
  return (
    <div ref={ref} className="relative">
      {width > 0 && (
        <svg
          width={w}
          height={height}
          role="img"
          aria-label={`${label}. Use the arrow keys to read each day.`}
          tabIndex={0}
          className="block overflow-visible outline-none focus-visible:rounded-md focus-visible:shadow-focus"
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
                {value(t)}
              </text>
            </g>
          ))}
          {data.map((d, i) => {
            const x = pad.l + i * slot + (slot - bw) / 2;
            const h = Math.max(0, pad.t + ih - y(d.n));
            return (
              <g key={d.day} onPointerEnter={() => setHover(i)}>
                {/* the hit target is the whole column, bigger than the bar */}
                <rect x={pad.l + i * slot} y={pad.t} width={slot} height={ih} fill="transparent" />
                {d.n > 0 && <path d={barPath(x, y(d.n), bw, h)} fill={hover === i ? "var(--brand-strong)" : "var(--chart-1)"} />}
              </g>
            );
          })}
          {data.map((d, i) => ((i % every === 0 && n - 1 - i >= every) || i === n - 1) && (
            <text key={d.day} x={pad.l + i * slot + slot / 2} y={height - 6} textAnchor={i === n - 1 ? "end" : "middle"} className="fill-muted-foreground text-[11px]">
              {fmtDay(d.day)}
            </text>
          ))}
        </svg>
      )}
      {shown && width > 0 && (
        <div role="status" className="pointer-events-none absolute z-10 min-w-28 rounded-md border border-line bg-raised px-3 py-2 text-xs shadow-md" style={{ left: Math.min(Math.max(0, pad.l + hover! * slot - 48), w - 128), top: 0 }}>
          <div className="text-muted-foreground">{fmtDay(shown.day)}</div>
          <div>{tip(shown.n)}</div>
        </div>
      )}
      <TableView caption={label} head={["Day", head]} rows={data.map((d) => [fmtDay(d.day), value(d.n)])} />
    </div>
  );
}
