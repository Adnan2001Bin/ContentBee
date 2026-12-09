import * as React from "react"
import { cn } from "cn"

/* Card: surface, 1px line, radius lg, soft shadow (dark: inset highlight). `lift` raises on hover. */
function Card({ className, pad = "md", lift = false, ...props }: React.ComponentProps<"div"> & { pad?: "none" | "md" | "lg"; lift?: boolean }) {
  return (
    <div
      data-slot="card"
      className={cn(
        "rounded-lg border border-line bg-surface text-ink shadow-sm",
        pad === "md" && "p-5",
        pad === "lg" && "p-6",
        lift && "transition-[transform,box-shadow] duration-(--d-base) ease-standard hover:-translate-y-0.5 hover:shadow-md",
        className
      )}
      {...props}
    />
  )
}

function CardHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-header" className={cn("mb-3.5 flex items-center justify-between gap-3", className)} {...props} />
}

function CardTitle({ className, as: Tag = "h2", ...props }: React.ComponentProps<"h2"> & { as?: "h2" | "h3" | "div" }) {
  return <Tag data-slot="card-title" className={cn("type-section-title", className)} {...props} />
}

function CardDescription({ className, ...props }: React.ComponentProps<"p">) {
  return <p data-slot="card-description" className={cn("text-sm text-muted-foreground", className)} {...props} />
}

function CardContent({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-content" className={className} {...props} />
}

function CardFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-footer" className={cn("mt-4 flex items-center gap-2 border-t border-line pt-4", className)} {...props} />
}

/** Sunken well (KPI tiles, inner groups). */
function Well({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("rounded-md bg-sunken p-3.5", className)} {...props} />
}

export { Card, CardHeader, CardFooter, CardTitle, CardDescription, CardContent, Well }
