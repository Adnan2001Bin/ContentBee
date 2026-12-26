"use client"

import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Tabs as TabsPrimitive } from "radix-ui"

/* Tabs (brand underline) and the segmented control (raised thumb), design-system §7. */
function Tabs({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return <TabsPrimitive.Root data-slot="tabs" className={cn("flex flex-col gap-4", className)} {...props} />
}

const tabsListVariants = cva("inline-flex items-center", {
  variants: {
    variant: {
      line: "flex w-full gap-1 overflow-x-auto border-b border-line [scrollbar-width:none]",
      seg: "w-fit gap-0.5 rounded-md border border-line bg-sunken p-[3px]",
    },
  },
  defaultVariants: { variant: "line" },
})

function TabsList({ className, variant = "line", ...props }: React.ComponentProps<typeof TabsPrimitive.List> & VariantProps<typeof tabsListVariants>) {
  return <TabsPrimitive.List data-slot="tabs-list" data-variant={variant} className={cn("group/tabs-list", tabsListVariants({ variant }), className)} {...props} />
}

function TabsTrigger({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        "relative inline-flex items-center gap-2 whitespace-nowrap outline-none transition-colors duration-(--d-fast) ease-standard focus-visible:shadow-focus disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0",
        /* line */
        "group-data-[variant=line]/tabs-list:h-[42px] group-data-[variant=line]/tabs-list:px-3 group-data-[variant=line]/tabs-list:text-sm group-data-[variant=line]/tabs-list:font-medium group-data-[variant=line]/tabs-list:text-muted-foreground group-data-[variant=line]/tabs-list:hover:text-ink",
        "group-data-[variant=line]/tabs-list:data-[state=active]:font-semibold group-data-[variant=line]/tabs-list:data-[state=active]:text-ink",
        "group-data-[variant=line]/tabs-list:after:absolute group-data-[variant=line]/tabs-list:after:inset-x-2.5 group-data-[variant=line]/tabs-list:after:-bottom-px group-data-[variant=line]/tabs-list:after:h-0.5 group-data-[variant=line]/tabs-list:after:rounded-full group-data-[variant=line]/tabs-list:after:bg-brand group-data-[variant=line]/tabs-list:after:opacity-0 group-data-[variant=line]/tabs-list:data-[state=active]:after:opacity-100",
        /* seg */
        "group-data-[variant=seg]/tabs-list:h-[30px] group-data-[variant=seg]/tabs-list:rounded-[9px] group-data-[variant=seg]/tabs-list:px-3 group-data-[variant=seg]/tabs-list:text-[13px] group-data-[variant=seg]/tabs-list:font-medium group-data-[variant=seg]/tabs-list:text-muted-foreground",
        "group-data-[variant=seg]/tabs-list:data-[state=active]:bg-surface group-data-[variant=seg]/tabs-list:data-[state=active]:font-semibold group-data-[variant=seg]/tabs-list:data-[state=active]:text-ink group-data-[variant=seg]/tabs-list:data-[state=active]:shadow-xs",
        className
      )}
      {...props}
    />
  )
}

function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content data-slot="tabs-content" className={cn("outline-none", className)} {...props} />
}

export { Tabs, TabsList, TabsTrigger, TabsContent, tabsListVariants }
