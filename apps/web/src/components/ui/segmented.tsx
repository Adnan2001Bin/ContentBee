"use client";
/* Segmented control (design-system §7, "seg"): one choice out of a few, with a raised thumb.
   A radio group, not tabs: it changes a value, it doesn't show and hide panels. Arrow keys move the choice. */
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "cn";

export type SegmentedOption<T extends string> = { value: T; label: ReactNode; icon?: ReactNode };

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  size = "md",
  className,
  disabled,
}: {
  value: T;
  onChange: (v: T) => void;
  options: SegmentedOption<T>[];
  label: string;
  size?: "sm" | "md" | "lg";
  className?: string;
  disabled?: boolean;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent, i: number) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const n = (i + step + options.length) % options.length;
    onChange(options[n].value);
    refs.current[n]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} aria-disabled={disabled || undefined} className={cn("inline-flex w-fit items-center gap-0.5 rounded-md border border-line bg-sunken p-[3px]", disabled && "pointer-events-none opacity-55", className)}>
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => onKey(e, i)}
            className={cn(
              "inline-flex items-center justify-center gap-2 rounded-[9px] whitespace-nowrap text-muted-foreground outline-none transition-colors duration-(--d-fast) ease-standard hover:text-ink focus-visible:shadow-focus [&_svg]:size-4 [&_svg]:shrink-0",
              size === "sm" && "h-[26px] px-2.5 text-xs",
              size === "md" && "h-[30px] px-3 text-[13px] font-medium",
              size === "lg" && "h-9 px-[18px] text-sm font-medium",
              on && "bg-surface font-semibold text-ink shadow-xs"
            )}
          >
            {o.icon}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
