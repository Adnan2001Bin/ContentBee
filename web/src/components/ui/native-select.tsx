import { ChevronDown } from "lucide-react";
import { cn } from "cn";
import type { ComponentProps } from "react";

/* A styled native <select>: best on phones and for screen readers. Same look as Input. */
export function NativeSelect({ className, children, ...props }: ComponentProps<"select">) {
  return (
    <span className={cn("relative block", className)}>
      <select
        className="h-[42px] w-full min-w-0 appearance-none rounded-sm border border-line-strong bg-surface pr-9 pl-3 text-[15px] text-ink transition-[border-color,box-shadow] duration-(--d-fast) outline-none focus-visible:border-brand-600 focus-visible:shadow-[0_0_0_3px_color-mix(in_srgb,var(--brand-500)_22%,transparent)] disabled:opacity-50"
        {...props}
      >
        {children}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground" />
    </span>
  );
}
