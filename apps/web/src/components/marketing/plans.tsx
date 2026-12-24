"use client";
/* Plan cards and the Monthly/Yearly switch, shared by the landing pricing teaser and the pricing page.
   Prices come from api.plans (public; ContentBee's own billing currency), never from a hard-coded symbol. */
import { useQuery } from "@tanstack/react-query";
import { BellRing, Check, CreditCard, Gift } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { QueryState } from "@/components/ui/query-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Segmented } from "@/components/ui/segmented";
import { formatMoney } from "@contentbee/shared/rules/format";
import { OWN_VIDEO_FEATURE } from "@contentbee/shared/rules/own-video";
import { TRIAL } from "@contentbee/shared/rules/billing";
import type { Billing, Plan } from "@contentbee/shared/types";
import { SIGNUP_HREF } from "./site-shell";
import { plansKey } from "./keys";
import { loadPlans } from "./public-data";
export { plansKey };

export type Period = "month" | "year";

/** What the public pricing needs to show prices: ContentBee's billing currency and its notes. */
export type PlanPricing = Pick<Billing, "currency" | "locale" | "taxNote" | "localNote">;

/** The public plan catalogue (no sign-in needed). */
export const usePlans = () => useQuery({ queryKey: plansKey, queryFn: loadPlans, staleTime: Infinity });

export const planMoney = (n: number, b: Pick<Billing, "currency" | "locale">) => formatMoney(n, { currency: b.currency, locale: b.locale });

export function PeriodToggle({ period, onChange }: { period: Period; onChange: (p: Period) => void }) {
  return (
    <div className="flex items-center gap-3">
      <Segmented
        label="Billing period"
        value={period}
        onChange={onChange}
        options={[
          { value: "month", label: "Monthly" },
          { value: "year", label: "Yearly" },
        ]}
      />
      <Badge tone="ok">2 months free</Badge>
    </div>
  );
}

/** `cta`: (B11a) the plan page at sign-up puts its own button (start the trial) in place of the sign-up link. */
export function PlanCard({ plan, billing, period, features = "summary", current, cta }: { plan: Plan; billing: Pick<Billing, "currency" | "locale">; period: Period; features?: "summary" | "full"; current?: boolean; cta?: ReactNode }) {
  const price = period === "month" ? plan.month : plan.year;
  const lines =
    features === "full"
      ? [`${plan.posts} posts a month`, plan.workspaces > 1 ? `${plan.workspaces} workspaces` : `${plan.seats} team seats`, ...plan.features]
      : [`${plan.posts} posts a month`, plan.workspaces > 1 ? `${plan.workspaces} workspaces` : `${plan.seats} team seats`, ...plan.features.filter((f) => f === OWN_VIDEO_FEATURE)];
  return (
    <Card
      pad="none"
      data-testid={`plan-${plan.id}`}
      className={cn("relative flex flex-col gap-4 rounded-xl p-[22px] md:p-7", plan.popular && "border-[1.5px] border-brand shadow-md ring-4 ring-brand-tint")}
    >
      <div className="flex items-center justify-between">
        <h3 className="font-display text-[22px] leading-none font-[650]">{plan.name}</h3>
        {plan.popular && <Badge tone="solid-brand">Most popular</Badge>}
      </div>
      <p className="-mt-1.5 text-sm text-muted-foreground">{plan.for}</p>
      <div>
        <span key={`${period}-p`} className="plan-price tick">
          {planMoney(price, billing)}
        </span>
        <span className="text-sm font-medium text-muted-foreground"> / {period}</span>
        <div key={`${period}-n`} className="tick mt-1 type-micro text-muted-foreground">
          {period === "year" ? `= ${planMoney(Math.round(plan.year / 12), billing)} a month · 2 months free` : "Billed monthly, cancel any time"}
        </div>
      </div>
      <ul className="flex flex-col gap-[9px] text-sm">
        {lines.map((l) => (
          <li key={l} className="flex items-start gap-2">
            <Check className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden />
            {l}
          </li>
        ))}
      </ul>
      {cta ?? (
        <Button asChild size="lg" variant={plan.popular ? "primary" : "ghost"} className="mt-auto">
          <Link href={`${SIGNUP_HREF}?plan=${plan.id}`} aria-label={`${TRIAL_CTA} on ${plan.name}`}>
            {current ? "Your plan" : TRIAL_CTA}
          </Link>
        </Button>
      )}
    </Card>
  );
}

export function PlanGrid({ period, features }: { period: Period; features?: "summary" | "full" }) {
  const q = usePlans();
  return (
    <QueryState
      query={q}
      loading={
        <div className="grid gap-4 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-[380px] rounded-xl" />
          ))}
        </div>
      }
      isEmpty={(d) => d.plans.length === 0}
      empty={{ title: "Plans are being updated", body: "Prices will be back in a moment. You can still start free." }}
      errorTitle="We couldn't load the plans"
    >
      {(d) => (
        <div className="grid gap-4 lg:grid-cols-3">
          {d.plans.map((p) => (
            <PlanCard key={p.id} plan={p} billing={d.billing} period={period} features={features} />
          ))}
        </div>
      )}
    </QueryState>
  );
}

/** The trial's button label on every plan card. */
export const TRIAL_CTA = `Start ${TRIAL.days}-day free trial`;

/** Above the plan cards: every plan starts with the free trial. */
export function TrialBanner({ className }: { className?: string }) {
  return (
    <div role="note" className={cn("rounded-xl border border-ok/25 bg-ok-tint px-5 py-4 text-left", className)}>
      <p className="flex items-center gap-2 font-semibold text-foreground">
        <Gift className="size-5 shrink-0 text-ok-ink" aria-hidden />
        {TRIAL.days} days free on every plan
      </p>
      <p className="mt-1 text-sm text-muted-foreground">Explore all features before your first payment. Choose the plan that fits your business.</p>
    </div>
  );
}

/** Below the plan cards: the card, the first payment and the reminders. */
export function TrialNotes({ className }: { className?: string }) {
  const [a, b] = TRIAL.remindDays;
  return (
    <ul className={cn("mx-auto grid max-w-[880px] gap-4 text-left text-sm sm:grid-cols-2", className)}>
      <li className="flex gap-3">
        <CreditCard className="mt-0.5 size-5 shrink-0 text-ok-ink" aria-hidden />
        <span><b className="block text-foreground">No payment for {TRIAL.days} days</b><span className="text-muted-foreground">A payment card is required. Your first payment is after the trial.</span></span>
      </li>
      <li className="flex gap-3">
        <BellRing className="mt-0.5 size-5 shrink-0 text-ok-ink" aria-hidden />
        <span><b className="block text-foreground">Trial reminders</b><span className="text-muted-foreground">We&apos;ll remind you {a} days and {b} day before your trial ends.</span></span>
      </li>
    </ul>
  );
}
