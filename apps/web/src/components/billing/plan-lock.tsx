"use client";
/* (B11a) A plan feature the workspace's plan doesn't include: what it is, which plan has it, and the way to upgrade.
   The plan's gates come from the plan data (shared/rules/billing.ts), never from feature texts. */
import Link from "next/link";
import { Lock } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { GATE_LABELS, lowestPlanWith, type Gate } from "@contentbee/shared/rules/billing";

/** The name of the cheapest plan with the gate (from the plan catalogue), or null while loading. */
export function usePlanFor(gate: Gate): string | null {
  const plans = useQuery({ queryKey: ["plans"], queryFn: api.plans.list, staleTime: 5 * 60_000 });
  return plans.data ? (lowestPlanWith(plans.data.plans, gate)?.name ?? null) : null;
}

/** A small "Growth" badge with a lock, for a switch or a button the plan doesn't include. */
export function PlanBadge({ gate, className }: { gate: Gate; className?: string }) {
  const plan = usePlanFor(gate);
  return <Badge tone="brand" className={cn("gap-1", className)}><Lock className="size-3" aria-hidden />{plan ?? "Upgrade"}</Badge>;
}

/** The locked state of a whole feature: its name, the plan that has it and "See plans". */
export function PlanLock({ gate, body, className }: { gate: Gate; body?: string; className?: string }) {
  const plan = usePlanFor(gate);
  const label = GATE_LABELS[gate];
  return (
    <div role="note" aria-label={`${label} is locked on your plan`} className={cn("flex flex-wrap items-center gap-3 rounded-md border border-dashed border-line-strong bg-sunken p-4 text-sm", className)}>
      <span className="grid size-9 shrink-0 place-items-center rounded-sm bg-surface"><Lock className="size-4" aria-hidden /></span>
      <span className="min-w-0 flex-1">
        <b className="block">{label} {gate === "clients" ? "are" : "is"} part of {plan ?? "a bigger plan"}</b>
        <span className="text-muted-foreground">{body ?? "Upgrade to use it. Your posts and settings stay as they are."}</span>
      </span>
      <Button asChild size="sm"><Link href="/app/billing?upgrade=1">See plans</Link></Button>
    </div>
  );
}
