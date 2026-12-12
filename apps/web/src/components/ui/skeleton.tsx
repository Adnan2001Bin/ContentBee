import { cn } from "cn"

/* Honey shimmer skeleton (1.6 s). Shape it like the thing that is loading. */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="skeleton" aria-hidden className={cn("skel rounded-sm", className)} {...props} />
}

export { Skeleton }
