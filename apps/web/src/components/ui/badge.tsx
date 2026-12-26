import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Slot } from "radix-ui"

/* Badge: a pill with an optional dot. Tones follow the meaning colours (design-system §1.3); `spark` is the brand's
   accent: something waits for a person. */
const badgeVariants = cva(
  "inline-flex h-6 w-fit shrink-0 items-center gap-1.5 rounded-full px-[9px] text-xs font-semibold whitespace-nowrap [&>svg]:pointer-events-none [&>svg]:size-3.5",
  {
    variants: {
      tone: {
        neutral: "bg-sunken text-ink-2",
        brand: "bg-brand-tint-2 text-brand-text",
        "solid-brand": "bg-brand text-brand-on",
        spark: "bg-spark-tint text-spark-ink",
        ok: "bg-ok-tint text-ok-ink",
        info: "bg-info-tint text-info-ink",
        warn: "bg-warn-tint text-warn-ink",
        danger: "bg-danger-tint text-danger-ink",
        ai: "bg-ai-tint text-ai-ink",
        teal: "bg-teal-tint text-teal-ink",
        slate: "bg-slate-tint text-slate-ink",
      },
    },
    defaultVariants: { tone: "neutral" },
  }
)

type BadgeProps = React.ComponentProps<"span"> & VariantProps<typeof badgeVariants> & { asChild?: boolean; dot?: boolean }

function Badge({ className, tone = "neutral", asChild = false, dot = false, children, ...props }: BadgeProps) {
  const Comp = asChild ? Slot.Root : "span"
  return (
    <Comp data-slot="badge" data-tone={tone} className={cn(badgeVariants({ tone }), className)} {...props}>
      {dot && <span aria-hidden className="size-[7px] rounded-full bg-current" />}
      {children}
    </Comp>
  )
}

/** Small number pill (nav counts, bottom bar). */
function Count({ className, quiet, danger, ...props }: React.ComponentProps<"span"> & { quiet?: boolean; danger?: boolean }) {
  return (
    <span
      className={cn(
        "inline-grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[11px] font-bold tabular-nums",
        danger ? "bg-danger-tint text-danger-ink" : quiet ? "bg-sunken text-ink-2" : "bg-brand text-brand-on",
        className
      )}
      {...props}
    />
  )
}

export { Badge, Count, badgeVariants, type BadgeProps }
