"use client";
import { CircleX, RefreshCw } from "lucide-react";
import { cn } from "cn";
import type { ReactNode } from "react";
import { Button } from "./button";

/* Empty state: picture + one sentence + one action. Error state: icon + what happened + what's safe + retry. */
export function EmptyState({ title, body, action, className }: { title: string; body?: string; action?: ReactNode; className?: string }) {
  return (
    <div role="status" className={cn("flex flex-col items-center gap-2.5 px-6 py-10 text-center", className)}>
      <HexArt />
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

/** Hexagon "AI working" loader. */
export function HexLoader({ className, label = "Working…" }: { className?: string; label?: string }) {
  const cells = [
    "left-[18px] top-0",
    "left-0 top-[21px] [animation-delay:.15s]",
    "left-[36px] top-[21px] [animation-delay:.3s]",
    "left-[18px] top-[42px] [animation-delay:.45s]",
  ];
  return (
    <span role="status" aria-label={label} className={cn("relative inline-block h-16 w-14", className)}>
      {cells.map((c) => (
        <i key={c} className={cn("hex-clip absolute h-[22px] w-5 animate-hexpop bg-brand", c)} />
      ))}
    </span>
  );
}

function HexArt() {
  return (
    <svg width="96" height="80" viewBox="0 0 96 80" aria-hidden className="mb-1.5">
      <path d="M48 6l22 12.7v25.4L48 56.8 26 44.1V18.7z" fill="var(--brand-tint-2)" stroke="var(--brand)" strokeWidth="2" />
      <path d="M22 40l12 6.9v13.9L22 67.7 10 60.8V46.9z" fill="var(--sunken)" stroke="var(--line-strong)" strokeWidth="1.5" />
      <path d="M74 40l12 6.9v13.9L74 67.7 62 60.8V46.9z" fill="var(--sunken)" stroke="var(--line-strong)" strokeWidth="1.5" />
      <circle cx="48" cy="31" r="6" fill="var(--brand)" />
    </svg>
  );
}
