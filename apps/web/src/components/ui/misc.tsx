import { cn } from "cn";
import type { ComponentProps, ReactNode } from "react";
import { BRAND } from "@contentbee/shared/brand";

/* Small shared pieces: avatar, chip, alert, meter, kbd, logo. */

export function Avatar({ name, initials, color, size = "md", className }: { name: string; initials: string; color: string; size?: "sm" | "md" | "lg"; className?: string }) {
  return (
    <span
      title={name}
      aria-label={name}
      role="img"
      className={cn(
        "inline-grid shrink-0 place-items-center rounded-full font-bold text-white",
        size === "sm" && "size-6 text-[10px]",
        size === "md" && "size-8 text-xs",
        size === "lg" && "size-11 text-[15px]",
        className
      )}
      style={{ background: `color-mix(in oklab, ${color} 82%, black)` }}
    >
      {initials}
    </span>
  );
}

/** Workspace logo tile (initials on the workspace colour; a neutral tile until setup gives a new workspace its colour). */
export function WorkspaceLogo({ initials, color, size = "md", className }: { initials: string; color: string; size?: "xs" | "sm" | "md"; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center font-display font-bold text-white",
        size === "xs" && "size-5 rounded-[6px] text-[10px]",
        size === "sm" && "size-[26px] rounded-[7px] text-[11px]",
        size === "md" && "size-8 rounded-[9px] text-[13px]",
        className
      )}
      style={{ background: `color-mix(in oklab, ${color || "var(--muted-foreground)"} 82%, black)` }}
    >
      {initials}
    </span>
  );
}

export function Chip({
  selected,
  tone,
  soon,
  className,
  ...props
}: ComponentProps<"button"> & { selected?: boolean; tone?: "ai"; soon?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={soon || props.disabled}
      className={cn(
        "inline-flex h-[30px] items-center gap-1.5 rounded-full border border-line-strong bg-surface px-3 text-[13px] font-medium whitespace-nowrap text-ink-2 transition-colors duration-(--d-fast) ease-standard hover:border-ink-2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-55 [&_svg]:size-4",
        selected && "border-ink bg-ink text-paper hover:border-ink hover:bg-[color-mix(in_srgb,var(--ink)_86%,var(--paper))] hover:text-paper",
        tone === "ai" && "border-transparent bg-ai-tint text-ai-ink hover:border-ai hover:text-ai-ink",
        soon && "border-dashed opacity-55",
        className
      )}
      {...props}
    />
  );
}

const ALERT_TONES = {
  info: "bg-info-tint text-info-ink",
  ok: "bg-ok-tint text-ok-ink",
  warn: "bg-warn-tint text-warn-ink",
  danger: "bg-danger-tint text-danger-ink",
  brand: "border-brand-tint-2 bg-brand-tint text-ink",
  ai: "bg-ai-tint text-ai-ink",
};

export function Alert({ tone = "info", icon, children, action, className, "data-testid": testId }: { tone?: keyof typeof ALERT_TONES; icon?: ReactNode; children: ReactNode; action?: ReactNode; className?: string; "data-testid"?: string }) {
  return (
    <div role={tone === "danger" ? "alert" : "status"} data-testid={testId} className={cn("flex items-start gap-3 rounded-md border border-transparent px-3.5 py-3 text-sm", ALERT_TONES[tone], className)}>
      {icon && <span className="mt-0.5 shrink-0 [&_svg]:size-[18px]">{icon}</span>}
      <div className="flex-1 text-ink">{children}</div>
      {action}
    </div>
  );
}

export function Meter({ value, tone = "brand", label, className }: { value: number; tone?: "brand" | "ok" | "info" | "warn" | "danger"; label: string; className?: string }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div role="meter" aria-label={label} aria-valuenow={v} aria-valuemin={0} aria-valuemax={100} className={cn("h-2 overflow-hidden rounded-full bg-sunken", className)}>
      <span
        className={cn(
          "block h-full rounded-full transition-[width] duration-(--d-hero) ease-enter",
          { brand: "bg-brand", ok: "bg-ok", info: "bg-info", warn: "bg-warn", danger: "bg-danger" }[tone]
        )}
        style={{ width: `${v}%` }}
      />
    </div>
  );
}

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return <kbd className={cn("rounded-[5px] border border-line-strong px-1.5 py-0.5 font-sans text-[11px] text-muted-foreground", className)}>{children}</kbd>;
}

/** The product's logo (files and name: packages/shared/src/brand.ts): the mark with the name, or the mark alone. Dark
 *  pages have their own drawing, which is only loaded when it shows. Size it by height (`h-…`). The logo with the
 *  tagline needs 110 px of height to be read, so pages write the tagline as text instead. */
export function Logo({ className, markOnly = false }: { className?: string; markOnly?: boolean }) {
  const files = markOnly ? BRAND.logo.mark : BRAND.logo.wordmark;
  const [width, height] = markOnly ? [34, 34] : [151, 34];
  return (
    <span role="img" aria-label={BRAND.name} className={cn("inline-flex h-[34px] shrink-0", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a small SVG; there is nothing to optimise */}
      <img src={files.light} alt="" width={width} height={height} className="block h-full w-auto dark:hidden" />
      {/* eslint-disable-next-line @next/next/no-img-element -- the same, for dark pages */}
      <img src={files.dark} alt="" width={width} height={height} loading="lazy" className="hidden h-full w-auto dark:block" />
    </span>
  );
}
