"use client";
/* Analytics charts: a multi-series line chart (one y-axis, platform colours from the registry, crosshair tooltip,
   arrow keys, direct end labels, campaign markers, table view) and a one-hue best-time heatmap. */
import { cn } from "cn";
import { useEffect, useRef, useState, type ReactNode } from "react";

export type Series = { id: string; name: string; color: string; values: number[] };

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

/** 4–5 round ticks from 0 to just above max. */
function ticks(max: number) {
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const top = Math.ceil(max / step) * step;
  return Array.from({ length: Math.round(top / step) + 1 }, (_, i) => +(i * step).toFixed(4));
}

export function LineChart({ series, labels, fmtValue, markers = [], label, height = 260 }: {
  series: Series[];
  /** Formatted x labels, one per point. */
  labels: string[];
  fmtValue: (n: number) => string;
  markers?: { index: number; label: string }[];
  /** What the chart shows, for screen readers and the table caption. */
  label: string;
  height?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const n = labels.length;
  const pad = { l: 44, r: series.length <= 4 ? 92 : 16, t: 22, b: 28 };
  const w = Math.max(280, width);
  const iw = w - pad.l - pad.r, ih = height - pad.t - pad.b;
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  const ys = ticks(max), top = ys.at(-1)!;
  const x = (i: number) => pad.l + (n <= 1 ? iw / 2 : (i / (n - 1)) * iw);
  const y = (v: number) => pad.t + ih - (v / top) * ih;
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 64))));

  const pick = (clientX: number, el: SVGSVGElement) => {
    const r = el.getBoundingClientRect();
    const px = ((clientX - r.left) / r.width) * w;
    setHover(Math.max(0, Math.min(n - 1, Math.round(((px - pad.l) / iw) * (n - 1)))));
  };
  // keep direct end labels from colliding: push apart by at least 16px
  const ends = series.map((s) => ({ s, y: y(s.values.at(-1) ?? 0) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 16) ends[i].y = ends[i - 1].y + 16;

  return (
    <div ref={ref} className="relative">
      {series.length > 1 && (
        <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2" aria-label="Legend">
          {series.map((s) => <li key={s.id} className="flex items-center gap-1.5"><i className="h-0.5 w-3.5 rounded-full" style={{ background: s.color }} aria-hidden />{s.name}</li>)}
          {markers.map((m) => <li key={m.label} className="flex items-center gap-1.5 text-muted-foreground"><i className="h-3 w-px border-l border-dashed border-ai" aria-hidden />{m.label}</li>)}
        </ul>
      )}
      {width > 0 && (
        <svg width={w} height={height} role="img" aria-label={`${label}. Use the arrow keys to read each point.`} tabIndex={0} className="block overflow-visible outline-none focus-visible:rounded-md focus-visible:shadow-focus"
          onPointerMove={(e) => pick(e.clientX, e.currentTarget)} onPointerLeave={() => setHover(null)}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); setHover((h) => Math.max(0, Math.min(n - 1, (h ?? (e.key === "ArrowRight" ? -1 : n)) + (e.key === "ArrowRight" ? 1 : -1)))); }
            if (e.key === "Escape") setHover(null);
          }}
          onBlur={() => setHover(null)}>
          {ys.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={pad.l + iw} y1={y(t)} y2={y(t)} stroke="var(--line)" strokeWidth={1} />
              <text x={pad.l - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">{fmtValue(t)}</text>
            </g>
          ))}
          {labels.map((l, i) => ((i % every === 0 && n - 1 - i >= every) || i === n - 1) && (
            <text key={i} x={x(i)} y={height - 8} textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"} className="fill-muted-foreground text-[11px]">{l}</text>
          ))}
          {markers.filter((m) => m.index < n).map((m) => (
            <g key={m.label}>
              <line x1={x(m.index)} x2={x(m.index)} y1={pad.t - 6} y2={pad.t + ih} stroke="var(--ai)" strokeWidth={1} strokeDasharray="3 3" />
              <text x={x(m.index) + 4} y={pad.t - 10} className="fill-ai-ink text-[10px] font-semibold">{m.label}</text>
            </g>
          ))}
          {series.map((s) => (
            <g key={s.id}>
              <polyline points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(" ")} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" pathLength={1} className="spark-draw" style={{ strokeDasharray: 1 }} />
              <circle cx={x(n - 1)} cy={y(s.values.at(-1) ?? 0)} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
            </g>
          ))}
          {series.length <= 4 && ends.map(({ s, y: ly }) => (
            <text key={s.id} x={pad.l + iw + 10} y={ly} dy="0.32em" className="fill-ink text-[11px]"><tspan className="font-semibold">{fmtValue(s.values.at(-1) ?? 0)}</tspan><tspan className="fill-muted-foreground"> {s.name}</tspan></text>
          ))}
          {hover !== null && (
            <g pointerEvents="none">
              <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ih} stroke="var(--ink-2)" strokeWidth={1} />
              {series.map((s) => <circle key={s.id} cx={x(hover)} cy={y(s.values[hover])} r={4.5} fill={s.color} stroke="var(--surface)" strokeWidth={2} />)}
            </g>
          )}
        </svg>
      )}
      {hover !== null && width > 0 && (
        <div role="status" className="pointer-events-none absolute z-10 min-w-36 rounded-md border border-line bg-raised px-3 py-2 text-xs shadow-md"
          style={{ left: Math.min(Math.max(0, x(hover) - 72), w - 160), top: series.length > 1 ? 28 : 0 }}>
          <div className="mb-1 text-muted-foreground">{labels[hover]}</div>
          {series.map((s) => (
            <div key={s.id} className="flex items-center gap-2"><i className="h-0.5 w-3 rounded-full" style={{ background: s.color }} aria-hidden /><b className="tabular-nums">{fmtValue(s.values[hover])}</b><span className="text-muted-foreground">{s.name}</span></div>
          ))}
          {markers.filter((m) => m.index === hover).map((m) => <div key={m.label} className="mt-1 text-ai-ink">{m.label}</div>)}
        </div>
      )}
      <TableView caption={label} head={["", ...series.map((s) => s.name)]} rows={labels.map((l, i) => [l, ...series.map((s) => fmtValue(s.values[i]))])} />
    </div>
  );
}

export function TableView({ caption, head, rows }: { caption: string; head: string[]; rows: ReactNode[][] }) {
  return (
    <details className="mt-2 text-xs">
      <summary className="w-fit cursor-pointer text-muted-foreground hover:text-ink">Show as table</summary>
      <div className="mt-2 max-h-64 overflow-auto rounded-md border border-line">
        <table className="w-full text-left tabular-nums">
          <caption className="sr-only">{caption}</caption>
          <thead className="sticky top-0 bg-sunken"><tr>{head.map((h, i) => <th key={i} scope="col" className="px-2.5 py-1.5 font-semibold">{h}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-line">{r.map((c, j) => j === 0 ? <th key={j} scope="row" className="px-2.5 py-1.5 font-normal text-muted-foreground">{c}</th> : <td key={j} className="px-2.5 py-1.5">{c}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </details>
  );
}

/** 7 × 24 scores (0–100). Rows are already in display order; `hours` picks the columns shown. */
export function Heatmap({ rows, rowLabels, hours, hourLabel, label }: { rows: number[][]; rowLabels: string[]; hours: number[]; hourLabel: (h: number) => string; label: string }) {
  const [tip, setTip] = useState<{ r: number; h: number } | null>(null);
  const shade = (v: number) => `color-mix(in oklab, var(--brand-strong) ${Math.round(8 + (v / 100) * 88)}%, var(--sunken))`;
  return (
    <div className="relative">
      <div className="overflow-x-auto rounded-md pb-1 outline-none focus-visible:shadow-focus" role="img" aria-label={label} tabIndex={0} onPointerLeave={() => setTip(null)}>
        <div className="grid min-w-[560px] gap-[2px]" style={{ gridTemplateColumns: `76px repeat(${hours.length}, minmax(0, 1fr))` }}>
          {rows.map((r, ri) => (
            <div key={ri} className="contents">
              <span className="truncate pr-2 text-xs text-muted-foreground">{rowLabels[ri]}</span>
              {hours.map((h) => (
                <span key={h} onPointerEnter={() => setTip({ r: ri, h })} className={cn("h-6 rounded-[4px] transition-[outline]", tip?.r === ri && tip.h === h && "outline-2 outline-ink")} style={{ background: shade(r[h]) }} />
              ))}
            </div>
          ))}
          <span />
          {hours.map((h, i) => <span key={h} className="text-center text-[10px] text-muted-foreground">{i % 3 === 0 ? hourLabel(h) : ""}</span>)}
        </div>
      </div>
      {tip && (
        <div role="status" className="pointer-events-none absolute top-0 right-0 rounded-md border border-line bg-raised px-3 py-1.5 text-xs shadow-md">
          <b className="tabular-nums">{rows[tip.r][tip.h]}</b><span className="text-muted-foreground"> / 100 · {rowLabels[tip.r]} {hourLabel(tip.h)}</span>
        </div>
      )}
      <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">Fewer people<span className="h-2 w-28 rounded-full" style={{ background: `linear-gradient(90deg, ${shade(0)}, ${shade(100)})` }} aria-hidden />More people</div>
      <TableView caption={label} head={["", ...hours.map(hourLabel)]} rows={rows.map((r, i) => [rowLabels[i], ...hours.map((h) => r[h])])} />
    </div>
  );
}
