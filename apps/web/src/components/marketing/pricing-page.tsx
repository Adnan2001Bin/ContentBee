"use client";
/* Pricing page: plan cards, the comparison table, billing questions and a CTA (wireframe 02).
   Plans, prices and the billing currency come from api.plans (public); platform names from the registry; (AD2) the free
   trial's numbers from the product settings, and what a yearly plan saves from its prices. */
import { ArrowRight, BadgeCheck, Check, Gift, MessageCircle, Minus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { PlatformStack } from "@/components/platform/platform-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { QueryState } from "@/components/ui/query-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Segmented } from "@/components/ui/segmented";
import { registry } from "@contentbee/shared/platforms/registry";
import { enabledPlatformNames } from "@contentbee/shared/rules/registry-text";
import { yearlyLabel, yearlyOffer, type TrialOffer } from "@contentbee/shared/rules/billing";
import type { Plan } from "@contentbee/shared/types";
import { useSystemSettings } from "@/lib/api/use-system-settings";
import { FaqList } from "./landing-sections";
import { planMoney, trialCta, TrialBanner, TrialNotes, usePlans, yearlyPitch, type Period, type PlanPricing } from "./plans";
import { SIGNUP_HREF, SectionHead } from "./site-shell";

const billingFaq = (t: TrialOffer) => [
  { q: "Is there a free trial?", a: `Yes: ${t.days} days free, with up to ${t.posts} ${t.posts === 1 ? "post" : "posts"}. You add a card to start, nothing is charged for ${t.days} days, and you can cancel anytime before then.` },
  { q: "What if I run out of credits?", a: "We tell you at 80%. Add credits in one tap or wait for next month." },
  { q: "Can I change plans later?", a: "Any time. Upgrades start now; downgrades start next month." },
];

const listFormat = (items: string[]) => new Intl.ListFormat("en", { style: "long", type: "conjunction" }).format(items);

export function PricingPage() {
  const [period, setPeriod] = useState<Period>("month");
  const q = usePlans();
  const { trial } = useSystemSettings();
  const platforms = listFormat(registry.enabled().map((p) => p.name));
  const offer = yearlyOffer(q.data?.plans ?? []);

  return (
    <>
      <section className="relative overflow-hidden pt-12 pb-6 text-center md:pt-20" aria-labelledby="pricing-title">
        <div className="hex-bg pointer-events-none absolute inset-0 [mask-image:radial-gradient(60%_70%_at_50%_20%,#000_20%,transparent_70%)]" aria-hidden />
        <div className="dawn-glow top-[180px] left-1/2 h-[380px]! w-[760px]! -translate-x-1/2 opacity-20!" aria-hidden />
        <div className="mk-wrap relative">
          <span className="h-in type-eyebrow">Pricing</span>
          <h1 id="pricing-title" className="h-in two-tone mx-auto mt-[18px] max-w-[880px] type-display-l" style={{ ["--i" as string]: 1 }}>
            Simple monthly prices. <span className="tone block">{trial.days} days free. Cancel anytime.</span>
          </h1>
          <p className="h-in mx-auto mt-5 max-w-[620px] type-lead text-ink-2 max-md:text-lg max-md:leading-7" style={{ ["--i" as string]: 2 }}>
            Every plan includes {platforms}. {yearlyPitch(q.data?.plans)}
          </p>
          <div className="h-in mt-8 inline-flex items-center gap-3" style={{ ["--i" as string]: 3 }}>
            <Segmented
              label="Billing period"
              value={period}
              onChange={setPeriod}
              size="lg"
              options={[
                { value: "month", label: "Monthly" },
                { value: "year", label: "Yearly" },
              ]}
            />
            {offer && (
              <Badge tone="ok">
                <Gift aria-hidden />
                <span className="first-letter:uppercase">{offer}</span>
              </Badge>
            )}
          </div>
        </div>
        <div className="mk-wrap">
          <QueryState
            query={q}
            loading={
              <div className="mx-auto mt-8 grid max-w-[560px] gap-4 md:mt-12 xl:max-w-none xl:grid-cols-3">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-[560px] rounded-xl" />
                ))}
              </div>
            }
            isEmpty={(d) => d.plans.length === 0}
            empty={<div className="mt-12"><EmptyPlans /></div>}
            errorTitle="We couldn't load the plans"
          >
            {(d) => (
              <>
                <TrialBanner className="mx-auto mt-8 max-w-[560px] md:mt-12 xl:max-w-[880px]" />
                <div className="mx-auto mt-6 grid max-w-[560px] items-stretch gap-4 text-left md:mt-12 xl:max-w-none xl:grid-cols-3">
                  {d.plans.map((p, i) => (
                    <PricingCard key={p.id} plan={p} billing={d.billing} period={period} delay={i * 40} />
                  ))}
                </div>
                <TrialNotes className="mt-8" />
                <p className="mt-6 text-center text-sm text-muted-foreground">
                  Prices in {d.billing.currency} · Tax where it applies · Cancel any time. {d.billing.localNote}
                </p>
              </>
            )}
          </QueryState>
        </div>
      </section>

      <section className="mk-sec" id="compare" aria-labelledby="compare-title">
        <div className="mk-wrap">
          <SectionHead id="compare-title" eyebrow="Compare plans" title="What each plan includes" />
          <QueryState query={q} loading={<Skeleton className="h-[560px]" />} isEmpty={(d) => d.plans.length === 0} empty={<EmptyPlans />} errorTitle="We couldn't load the comparison">
            {(d) => <CompareTable plans={d.plans} billing={d.billing} period={period} />}
          </QueryState>
        </div>
      </section>

      <section className="mk-sec" id="billing-faq" aria-labelledby="bfaq-title">
        <div className="mk-wrap grid gap-6 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] xl:gap-16">
          <div>
            <span className="type-eyebrow">Billing questions</span>
            <h2 id="bfaq-title" className="mt-3 type-h2">
              Before you pay
            </h2>
            <p className="mt-4 text-muted-foreground">A real person replies to every message.</p>
            <Button variant="ghost" className="mt-6" onClick={() => toast("Opens a support chat (mock)")}>
              <MessageCircle />
              Ask a question
            </Button>
          </div>
          <FaqList items={billingFaq(trial)} idPrefix="bfaq" />
        </div>
      </section>

      <section className="pt-4 pb-24" aria-labelledby="pcta-title">
        <div className="mk-wrap">
          <div className="relative overflow-hidden rounded-[28px] px-[22px] py-10 text-center text-[#1A1712] md:p-16" style={{ background: "var(--dawn)" }}>
            <div className="hex-bg absolute inset-0" aria-hidden />
            <div className="relative">
              <h2 id="pcta-title" className="mx-auto max-w-[720px] type-h2 text-[#1A1712]">
                Not sure which plan? Try it free for {trial.days} days.
              </h2>
              <p className="mx-auto mt-4 max-w-[520px] text-lg leading-7 text-[rgb(26_23_18/.78)]">Your first weekly plan is ready in about 6 minutes.</p>
              <div className="mt-8 flex flex-wrap justify-center gap-3">
                <Button asChild size="xl" className="bg-[#1A1712] text-[#FBF9F4] hover:bg-[#2B2720]">
                  <Link href={SIGNUP_HREF}>
                    Start free trial
                    <ArrowRight />
                  </Link>
                </Button>
                <Button asChild size="xl" variant="ghost" className="border-[rgb(26_23_18/.15)] bg-[rgb(255_255_255/.45)] text-[#1A1712] hover:bg-[rgb(255_255_255/.65)]">
                  <Link href="/#how">See how it works</Link>
                </Button>
              </div>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

function EmptyPlans() {
  return (
    <div className="rounded-xl border border-dashed border-line bg-surface p-10 text-center">
      <h3 className="type-section-title">Plans are being updated</h3>
      <p className="mt-2 text-sm text-muted-foreground">Prices will be back in a moment. You can still start free, no card needed.</p>
      <Button asChild className="mt-5">
        <Link href={SIGNUP_HREF}>Start free</Link>
      </Button>
    </div>
  );
}

function PricingCard({ plan, billing, period, delay }: { plan: Plan; billing: PlanPricing; period: Period; delay: number }) {
  const start = trialCta(useSystemSettings().trial.days);
  const price = period === "month" ? plan.month : plan.year;
  const money = (n: number) => planMoney(n, billing);
  const saved = plan.month * 12 - plan.year;
  const offer = yearlyLabel(plan);
  return (
    <article
      data-testid={`plan-${plan.id}`}
      className={cn(
        "relative flex flex-col gap-[18px] rounded-xl border border-line bg-surface px-5 py-6 shadow-sm transition-shadow hover:shadow-md md:px-7 md:py-[30px]",
        plan.popular && "border-[1.5px] border-brand shadow-lg ring-[5px] ring-brand-tint max-xl:-order-1"
      )}
    >
      {plan.popular && <div className="pointer-events-none absolute inset-0 rounded-[inherit] bg-[radial-gradient(80%_50%_at_50%_0,var(--brand-tint),transparent_70%)]" aria-hidden />}
      <div className="relative flex items-center justify-between">
        <h2 className="font-display text-2xl leading-none font-[650] tracking-[-0.01em]">{plan.name}</h2>
        {plan.popular && <Badge tone="solid-brand">Most popular</Badge>}
      </div>
      <p className="relative -mt-2 text-sm text-muted-foreground">{plan.for}</p>
      <div className="relative">
        <span key={`${period}-p`} className="tick font-display text-[44px] leading-none font-bold tracking-[-0.035em] tabular-nums md:text-[52px]" style={{ animationDelay: `${delay}ms` }}>
          {money(price)}
        </span>
        <span className="text-[15px] font-medium text-muted-foreground"> / {period}</span>
        <div key={`${period}-n`} className="tick mt-2 text-sm" style={{ animationDelay: `${delay}ms` }}>
          {period === "year" ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ok-ink">
              <BadgeCheck className="size-4" aria-hidden />
              {money(Math.round(plan.year / 12))} a month{offer && ` · you save ${money(saved)}`}
            </span>
          ) : (
            <span className="text-muted-foreground">
              or {money(plan.year)} a year{offer && ` (${offer})`}
            </span>
          )}
        </div>
      </div>
      <Button asChild size="lg" variant={plan.popular ? "primary" : "ink"} className="relative">
        <Link href={`${SIGNUP_HREF}?plan=${plan.id}`} aria-label={`${start} on ${plan.name}`}>{start}</Link>
      </Button>
      <dl className="relative grid grid-cols-3 gap-2">
        {[
          [plan.posts, "posts a month"],
          [plan.workspaces, plan.workspaces === 1 ? "workspace" : "workspaces"],
          [plan.seats, "team seats"],
        ].map(([n, l]) => (
          <div key={l} className="flex flex-col-reverse rounded-[12px] bg-sunken px-3 py-2.5">
            <dt className="text-xs text-muted-foreground">{l}</dt>
            <dd className="font-display text-xl leading-[1.1] font-bold tracking-[-0.01em] tabular-nums">{n}</dd>
          </div>
        ))}
      </dl>
      <ul className="relative flex flex-col gap-2.5 text-sm">
        {plan.features.map((f) => (
          <li key={f} className="flex items-start gap-[9px]">
            <Check className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden />
            {f}
          </li>
        ))}
      </ul>
    </article>
  );
}

/** Comparison table. A feature row is ticked from the first plan that lists it and for every plan above it. */
function CompareTable({ plans, billing, period }: { plans: Plan[]; billing: PlanPricing; period: Period }) {
  const enabled = registry.enabled();
  const firstIndex = new Map<string, number>();
  plans.forEach((p, i) => p.features.filter((f) => !f.startsWith("Everything in")).forEach((f) => !firstIndex.has(f) && firstIndex.set(f, i)));
  const platformRow = enabledPlatformNames();
  const featureRows = [...firstIndex.entries()].filter(([f]) => f !== platformRow && !/client workspaces$/.test(f));
  const pop = plans.findIndex((p) => p.popular);
  const numbers: [string, (p: Plan) => number][] = [
    ["Posts", (p) => p.posts],
    ["Workspaces", (p) => p.workspaces],
    ["Team seats", (p) => p.seats],
  ];
  const yes = (
    <>
      <Check className="mx-auto size-[18px] text-ok" aria-hidden />
      <span className="sr-only">Included</span>
    </>
  );
  const no = (
    <>
      <Minus className="mx-auto size-[18px] text-faint" aria-hidden />
      <span className="sr-only">Not included</span>
    </>
  );
  const cell = (i: number) => cn("border-b border-line px-1 py-[11px] text-center text-ink-2 md:px-3 md:py-[13px]", i === pop && "bg-[color-mix(in_srgb,var(--brand-500)_5%,transparent)]");
  const group = (label: string) => (
    <tr>
      <th colSpan={plans.length + 1} scope="colgroup" className="border-b border-line-strong pt-7 pb-[13px] text-left text-xs font-bold tracking-[.06em] text-muted-foreground uppercase">
        {label}
      </th>
    </tr>
  );
  return (
    <table className="w-full border-separate border-spacing-0 text-[13px] md:text-sm" data-testid="compare-table">
      <caption className="sr-only">Plans compared, prices {period === "month" ? "per month" : "per year"}</caption>
      <thead>
        <tr>
          <th scope="col" className="sticky top-[60px] z-[5] w-[40%] border-b border-line bg-[color-mix(in_srgb,var(--paper)_88%,transparent)] py-3 text-left backdrop-blur-md md:top-[68px] md:py-4">
            <span className="text-sm font-medium text-muted-foreground">Prices {period === "month" ? "per month" : "per year"}</span>
          </th>
          {plans.map((p, i) => (
            <th key={p.id} scope="col" className={cn("sticky top-[60px] z-[5] border-b border-line bg-[color-mix(in_srgb,var(--paper)_88%,transparent)] px-1 py-3 text-center backdrop-blur-md md:top-[68px] md:px-3 md:py-4", i === pop && "text-brand-text")}>
              <div className="font-display text-[15px] leading-[1.1] font-[650] md:text-lg">{p.name}</div>
              <div key={period} className="tick mt-1 text-[11px] font-medium text-muted-foreground tabular-nums md:text-[13px]">
                {planMoney(period === "month" ? p.month : p.year, billing)}
              </div>
              <Button asChild size="sm" variant={i === pop ? "primary" : "ghost"} className="mt-2 max-md:hidden">
                <Link href={`${SIGNUP_HREF}?plan=${p.id}`} aria-label={`Start free on ${p.name}`}>
                  Start free
                </Link>
              </Button>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {group("Each month")}
        {numbers.map(([label, get]) => (
          <tr key={label}>
            <th scope="row" className="border-b border-line py-[11px] text-left font-normal text-ink md:py-[13px]">
              {label}
            </th>
            {plans.map((p, i) => (
              <td key={p.id} className={cell(i)}>
                {get(p)}
              </td>
            ))}
          </tr>
        ))}
        {group("Features")}
        <tr>
          <th scope="row" className="border-b border-line py-[11px] text-left font-normal text-ink md:py-[13px]">
            <span className="flex items-center gap-2">
              <PlatformStack ids={enabled.map((p) => p.id)} />
              {platformRow}
            </span>
          </th>
          {plans.map((p, i) => (
            <td key={p.id} className={cell(i)}>
              {yes}
            </td>
          ))}
        </tr>
        {featureRows.map(([f, from]) => (
          <tr key={f}>
            <th scope="row" className="border-b border-line py-[11px] text-left font-normal text-ink md:py-[13px]">
              {f}
            </th>
            {plans.map((p, i) => (
              <td key={p.id} className={cell(i)}>
                {i >= from ? yes : no}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
