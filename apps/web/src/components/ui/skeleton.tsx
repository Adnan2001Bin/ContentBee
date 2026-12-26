import { cn } from "cn"

/* Shimmer skeleton (1.6 s, a soft brand sheen). Shape it like the thing that is loading. */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="skeleton" aria-hidden className={cn("skel rounded-sm", className)} {...props} />
}

export { Skeleton }
