import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Slot } from "radix-ui"

/* Buttons (design-system §7): primary (one per view), ink, ghost, quiet, danger, danger-ghost, ok; sm/md/lg/xl; icon.
   Press = scale .98 (instant), hover colour (fast), focus = glow ring. */
const buttonVariants = cva(
  "group/button relative inline-flex shrink-0 items-center justify-center gap-2 rounded-md border border-transparent text-sm font-semibold whitespace-nowrap outline-none select-none transition-[background-color,box-shadow,transform,border-color,color] duration-(--d-fast) ease-standard active:scale-[.98] focus-visible:shadow-glow disabled:pointer-events-none disabled:opacity-45 aria-disabled:pointer-events-none aria-disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-[18px] [&_svg]:stroke-[1.75]",
  {
    variants: {
      variant: {
        primary: "bg-brand text-brand-on hover:bg-brand-400 hover:shadow-glow dark:hover:bg-brand-300",
        ink: "bg-ink text-paper hover:bg-ink-2",
        ghost: "border-line-strong bg-transparent text-ink hover:bg-sunken aria-expanded:bg-sunken",
        quiet: "bg-transparent text-ink-2 hover:bg-sunken hover:text-ink aria-expanded:bg-sunken aria-expanded:text-ink",
        danger: "bg-danger text-white hover:brightness-95",
        "danger-ghost": "border-line-strong bg-transparent text-danger-ink hover:bg-danger-tint",
        ok: "bg-ok-solid text-white hover:brightness-110",
        "ok-ghost": "border-transparent bg-ok-tint text-ok-ink hover:brightness-95",
        link: "h-auto! px-0! text-brand-text underline-offset-4 hover:underline",
        /* shadcn aliases, so generated components keep working */
        default: "bg-brand text-brand-on hover:bg-brand-400 hover:shadow-glow dark:hover:bg-brand-300",
        outline: "border-line-strong bg-transparent text-ink hover:bg-sunken aria-expanded:bg-sunken",
        secondary: "bg-sunken text-ink hover:bg-line",
        destructive: "bg-danger text-white hover:brightness-95",
      },
      size: {
        xs: "h-7 gap-1 rounded-sm px-2 text-xs [&_svg:not([class*='size-'])]:size-3.5",
        sm: "h-8 gap-1.5 rounded-sm px-3 text-[13px] [&_svg:not([class*='size-'])]:size-4",
        default: "h-10 px-4",
        md: "h-10 px-4",
        lg: "h-12 px-[22px] text-base",
        xl: "h-14 rounded-[14px] px-7 text-[17px]",
        icon: "size-10",
        "icon-xs": "size-7 rounded-sm [&_svg:not([class*='size-'])]:size-3.5",
        "icon-sm": "size-8 rounded-sm [&_svg:not([class*='size-'])]:size-4",
        "icon-lg": "size-12",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
    },
  }
)

type ButtonProps = React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
    /** Shows a spinner and blocks clicks; the label stays for screen readers. */
    loading?: boolean
  }

function Button({ className, variant = "primary", size = "md", asChild = false, loading = false, children, disabled, ...props }: ButtonProps) {
  const Comp = asChild ? Slot.Root : "button"
  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      aria-busy={loading || undefined}
      disabled={asChild ? undefined : disabled || loading}
      className={cn(buttonVariants({ variant, size }), loading && "text-transparent!", className)}
      {...props}
    >
      {asChild ? (
        children
      ) : (
        <>
          {children}
          {loading && (
            <span aria-hidden className="absolute inset-0 grid place-items-center">
              <span className="size-4 animate-spin rounded-full border-2 border-current border-x-transparent text-ink" />
            </span>
          )}
        </>
      )}
    </Comp>
  )
}

export { Button, buttonVariants, type ButtonProps }
