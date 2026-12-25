"use client";
/* (B11a) The plan page after sign-up: pick a plan, then add a card on the payment provider's page. With the free
   trial nothing is charged until it ends (reminders before; cancel in one click). A person who already had a trial
   subscribes without one. Prices come from the plan data in ContentBee's billing currency, (AD2) the trial's length and
   limits from the product settings. */
import { useMutation, useQuery } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { PeriodToggle, PlanCard, trialCta, TrialBanner, TrialNotes, type Period } from "@/components/marketing/plans";
import { api } from "@/lib/api";
import { useSystemSettings } from "@/lib/api/use-system-settings";
import { trialRefusedText } from "@contentbee/shared/rules/billing";
import type { PlanId } from "@contentbee/shared/types";

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function StartPage() {
  const params = useSearchParams();
  const [period, setPeriod] = useState<Period>("month");
  const q = useQuery({ queryKey: ["billing"], queryFn: api.billing.get });
  const picked = params.get("plan");
  const go = useMutation({
    mutationFn: (plan: PlanId) => api.billing.checkout({ plan, cycle: period, trial: q.data?.trialAvailable ?? true }),
    onSuccess: (r) => window.location.assign(r.url),
    onError: (e) => toast.error(e.message),
  });
  const trial = q.data?.trialAvailable ?? true;
  const offer = useSystemSettings().trial;
  const start = trialCta(offer.days);
  return (
    <main className="mx-auto flex w-full max-w-[1120px] flex-col gap-8 px-4 py-10 md:py-14">
      <header className="flex flex-col items-center gap-3 text-center">
        <h1 className="font-display text-[34px] leading-tight font-[650] md:text-[44px]">{trial ? `Start your ${offer.days}-day free trial` : "Pick your plan"}</h1>
        <p className="max-w-[640px] text-muted-foreground">
          {trial
            ? `Every Growth feature for ${offer.days} days. Add a card now: nothing is charged until the trial ends, and you can cancel in one click before then.`
            : q.data?.trialRefused ? trialRefusedText(q.data.trialRefused) : "This workspace already had its free trial. Your plan starts today."}
        </p>
        {params.get("checkout") === "cancelled" && <p role="status" className="text-sm text-warn-ink">The checkout was cancelled. Pick a plan when you&apos;re ready.</p>}
        <PeriodToggle period={period} onChange={setPeriod} plans={q.data?.plans} />
      </header>
      {trial && <TrialBanner className="mx-auto w-full max-w-[880px]" />}
      {q.isError ? (
        <ErrorState title="We couldn't load the plans" body="Try again in a moment." onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <div className="grid gap-4 lg:grid-cols-3" role="status" aria-busy="true" aria-label="Loading plans">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-[380px] rounded-xl" />)}</div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          {q.data.plans.map((p) => (
            <PlanCard
              key={p.id}
              plan={p}
              billing={q.data.billing}
              period={period}
              features="full"
              cta={
                <Button size="lg" variant={p.id === picked || (!picked && p.popular) ? "primary" : "ghost"} className="mt-auto" loading={go.isPending && go.variables === p.id} disabled={go.isPending} onClick={() => go.mutate(p.id)} aria-label={`${trial ? start : "Subscribe"} on ${p.name}`}>
                  {trial ? start : `Subscribe to ${p.name}`}
                </Button>
              }
            />
          ))}
        </div>
      )}
      {trial && <TrialNotes />}
      {trial && <p className="text-center text-sm text-muted-foreground">Cancel in one click. Your work stays readable for 30 days.</p>}
      {trial && <p className="text-center text-xs text-muted-foreground">The trial includes up to {count(offer.posts, "post")}, {count(offer.researchRuns, "research run")} and {count(offer.weekPlans, "week plan")}, {count(offer.workspaces, "workspace")} and {count(offer.seats, "team seat")}, whichever plan you pick.</p>}
    </main>
  );
}
