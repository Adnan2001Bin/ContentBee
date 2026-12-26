"use client";
/* (AD1, AD2) Small pieces the admin pages share: the page header, a section card, a number tile, a dense table, the
   pager, the search box, filter chips, status badges and formatters. Dates, numbers and money use the
   staff member's own browser locale and time zone (the admin area serves every market; nothing here is fixed to one),
   money in the currency the data names. */
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { cn } from "cn";
import { Badge, Count } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const fmtNumber = (n: number) => new Intl.NumberFormat(undefined).format(n);
export const fmtMoney = (n: number, currency: string) => {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: n >= 100 ? 0 : 2 }).format(n);
  } catch {
    return `${fmtNumber(n)} ${currency}`;
  }
};
/** (AD2) A price or an invoice amount, exact (a whole amount without decimals). */
export const fmtPrice = (n: number, currency: string) => {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency, ...(Number.isInteger(n) ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}) }).format(n);
  } catch {
    return `${fmtNumber(n)} ${currency}`;
  }
};
/** (AD2) What AI calls cost: an amount under a cent keeps its size. */
export const fmtCost = (n: number, currency: string) => {
  const small = n > 0 && n < 0.01;
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency, minimumFractionDigits: small ? 4 : 2, maximumFractionDigits: small ? 4 : 2 }).format(n);
  } catch {
    return `${fmtNumber(n)} ${currency}`;
  }
};
export const fmtDate = (iso: string | null | undefined) => (iso ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(iso)) : "—");
export const fmtDateTime = (iso: string | null | undefined) => (iso ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)) : "—");
/** (AD2) A calendar date without a time ("2026-04-06"): the same day in every time zone. */
export const fmtDateOnly = (day: string) => new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${day.slice(0, 10)}T00:00:00Z`));
export const fmtDay = (day: string) => new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));

/** Words for the stored codes (subscription states, workspace states, member states, actions). */
const WORDS: Record<string, string> = {
  active: "Active", trialing: "Free trial", past_due: "Payment failed", canceled: "Cancelled", incomplete: "No card yet", checkout: "No card yet", read_only: "Read-only", setup: "Setting up",
  ending: "Set to end",
  deletion_pending: "Being deleted", invited: "Invited", removed: "Removed", connected: "Connected", expiring: "Ending soon", needs_reconnect: "Needs login",
};
export const word = (code: string | null | undefined) => (code ? (WORDS[code] ?? code.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())) : "—");

export function AdminHeader({ title, sub, actions, back }: { title: string; sub?: ReactNode; actions?: ReactNode; back?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0 flex-[1_1_18rem]">
        {back}
        <h1 className="type-page-title">{title}</h1>
        {sub && <p className="mt-1 text-sm text-muted-foreground">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Section({ title, aside, children, className, pad = true }: { title?: string; aside?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={cn("rounded-lg border border-line bg-surface shadow-xs", className)} aria-label={title}>
      {title && (
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
          <h2 className="type-card-title">{title}</h2>
          {aside}
        </header>
      )}
      <div className={cn(pad && "p-4")}>{children}</div>
    </section>
  );
}

export function Tile({ label, value, sub, testId }: { label: string; value: string; sub?: ReactNode; testId?: string }) {
  return (
    <div className="rounded-lg border border-line bg-surface p-4 shadow-xs" data-testid={testId}>
      <div className="text-xs font-semibold text-muted-foreground">{label}</div>
      <div className="mt-1.5 text-[26px] leading-8 font-semibold tracking-[-0.02em] tabular-nums">{value}</div>
      {sub && <div className="mt-1 text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

/** (AD2) A list with nothing in it. */
export function Empty({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="rounded-lg border border-line bg-surface px-4 py-8 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}

/** (AD2) What the control of a `Field` (components/brand/fields.tsx) points at: its error, else its hint. */
export const describedBy = (id: string, x: { error?: string | null; hint?: unknown }) => (x.error ? { "aria-invalid": true as const, "aria-describedby": `${id}-error` } : x.hint ? { "aria-describedby": `${id}-hint` } : {});

/** A dense table that scrolls sideways on narrow screens (the page itself never does). */
export function DataTable({ label, head, children, minWidth = 720 }: { label: string; head: ReactNode[]; children: ReactNode; minWidth?: number }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-surface shadow-xs" role="region" aria-label={label} tabIndex={0}>
      <table className="w-full border-collapse text-left text-[13px]" style={{ minWidth }}>
        <caption className="sr-only">{label}</caption>
        <thead className="bg-sunken text-xs text-muted-foreground">
          <tr>
            {head.map((h, i) => (
              <th key={i} scope="col" className="px-3 py-2 font-semibold whitespace-nowrap">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="[&>tr]:border-t [&>tr]:border-line [&>tr:hover]:bg-sunken/60 [&_td]:px-3 [&_td]:py-2 [&_td]:align-middle">{children}</tbody>
      </table>
    </div>
  );
}

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return <p className="mt-2 text-xs text-muted-foreground">{fmtNumber(total)} in all</p>;
  return (
    <nav className="mt-3 flex items-center justify-between gap-3 text-[13px]" aria-label="Pages">
      <span className="text-muted-foreground">
        Page {fmtNumber(page)} of {fmtNumber(pages)} · {fmtNumber(total)} in all
      </span>
      <span className="flex gap-1.5">
        <Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft aria-hidden />
          Previous
        </Button>
        <Button variant="ghost" size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          Next
          <ChevronRight aria-hidden />
        </Button>
      </span>
    </nav>
  );
}

export function SearchBox({ label, placeholder, initial = "", onSearch }: { label: string; placeholder: string; initial?: string; onSearch: (q: string) => void }) {
  const [q, setQ] = useState(initial);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSearch(q.trim());
  };
  return (
    <form role="search" onSubmit={submit} className="mb-3 flex max-w-xl gap-2">
      <label className="relative flex-1">
        <span className="sr-only">{label}</span>
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} className="h-10 pl-9 text-sm" />
      </label>
      <Button type="submit" variant="ghost">
        Search
      </Button>
    </form>
  );
}

/** (AD2) One filter out of a few, each with how many rows it has. */
export function FilterChips<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string; n?: number }[]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="mb-3 flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "inline-flex h-8 items-center gap-1.5 rounded-full border pr-1.5 pl-3 text-[13px] font-medium transition-colors outline-none focus-visible:shadow-focus",
            o.n === undefined && "pr-3",
            value === o.value ? "border-brand-strong bg-brand-tint text-brand-text" : "border-line bg-surface text-ink-2 hover:border-line-strong"
          )}
        >
          {o.label}
          {o.n !== undefined && <Count quiet>{fmtNumber(o.n)}</Count>}
        </button>
      ))}
    </div>
  );
}

export function SuspendedBadge({ at }: { at: string | null }) {
  return at ? (
    <Badge tone="danger" dot>
      Suspended
    </Badge>
  ) : null;
}

export function StateBadge({ code }: { code: string | null }) {
  if (!code) return <span className="text-muted-foreground">—</span>;
  const tone = code === "active" || code === "connected" ? "ok" : code === "trialing" ? "brand" : code === "past_due" || code === "needs_reconnect" || code === "deletion_pending" ? "warn" : code === "canceled" || code === "read_only" || code === "removed" ? "neutral" : "info";
  return <Badge tone={tone}>{word(code)}</Badge>;
}

/** Label / value rows for a details card. */
export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-4 gap-y-2 text-[13px]">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="min-w-0 break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function SkeletonRows({ rows = 6 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-2" aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-9 animate-pulse rounded-md bg-sunken" />
      ))}
    </div>
  );
}
