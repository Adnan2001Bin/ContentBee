"use client";
import { CircleX, RefreshCw } from "lucide-react";
import { cn } from "cn";
import type { ReactNode } from "react";
import { Button } from "./button";

/* Empty state: picture + one sentence + one action. Error state: icon + what happened + what's safe + retry. */
export function EmptyState({ title, body, action, className }: { title: string; body?: string; action?: ReactNode; className?: string }) {
  return (
    <div role="status" className={cn("flex flex-col items-center gap-2.5 px-6 py-10 text-center", className)}>
      <BerryArt />
      <h3 className="text-[17px] leading-6 font-semibold">{title}</h3>
      {body && <p className="max-w-[360px] text-sm text-muted-foreground">{body}</p>}
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}

export function ErrorState({
  title = "Something went wrong",
  body = "We couldn't load this right now. Your data is safe.",
  onRetry,
  className,
}: {
  title?: string;
  body?: string;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div role="alert" className={cn("flex flex-col items-center gap-2.5 px-6 py-10 text-center", className)}>
      <span className="grid size-12 place-items-center rounded-[14px] bg-danger-tint text-danger-ink">
        <CircleX aria-hidden />
      </span>
      <h3 className="text-[17px] leading-6 font-semibold">{title}</h3>
      <p className="max-w-[360px] text-sm text-muted-foreground">{body}</p>
      {onRetry && (
        <Button variant="ghost" size="sm" onClick={onRetry} className="mt-1">
          <RefreshCw aria-hidden />
          Try again
        </Button>
      )}
    </div>
  );
}

/** "AI working" loader: a berry that ripens, one drupelet after the other (3, 2, 1; the last one in the accent colour). */
export function BerryLoader({ className, label = "Working…" }: { className?: string; label?: string }) {
  const berries = [
    "left-0 top-0 bg-brand",
    "left-5 top-0 bg-brand [animation-delay:.12s]",
    "left-10 top-0 bg-brand [animation-delay:.24s]",
    "left-2.5 top-[18px] bg-brand [animation-delay:.36s]",
    "left-[30px] top-[18px] bg-brand [animation-delay:.48s]",
    "left-5 top-9 bg-spark [animation-delay:.6s]",
  ];
  return (
    <span role="status" aria-label={label} className={cn("relative inline-block h-[52px] w-14", className)}>
      {berries.map((c) => (
        <i key={c} className={cn("absolute size-4 animate-berrypop rounded-full", c)} />
      ))}
    </span>
  );
}

function BerryArt() {
  return (
    <svg width="96" height="80" viewBox="0 0 96 80" aria-hidden className="mb-1.5">
      <path d="M49 15C50 7 57 3 66 3c-1 8-8 13-17 12z" fill="var(--brand)" />
      <circle cx="48" cy="37" r="21" fill="var(--brand-tint-2)" stroke="var(--brand)" strokeWidth="2" />
      <circle cx="21" cy="62" r="12" fill="var(--sunken)" stroke="var(--line-strong)" strokeWidth="1.5" />
      <circle cx="75" cy="62" r="12" fill="var(--sunken)" stroke="var(--line-strong)" strokeWidth="1.5" />
      <circle cx="48" cy="37" r="6.5" fill="var(--spark)" />
    </svg>
  );
}
