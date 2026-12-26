"use client";
/* (B11a) The app-wide billing line: days left in the free trial, a payment that didn't go through, or read-only after
   the plan ended (look and export only). A new owner without a card yet is sent to the plan page. */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { AlertTriangle, Lock, Sparkles } from "lucide-react";
import { useCan, useWorkspace } from "@/lib/api/hooks";
import { READ_ONLY_TEXT } from "@contentbee/shared/rules/billing";

export function BillingBanner() {
  const access = useWorkspace().data?.access;
  const owner = useCan("manage");
  const router = useRouter();
  useEffect(() => {
    if (access?.state === "checkout" && owner) router.replace("/start");
  }, [access?.state, owner, router]);
  if (!access) return null;
  const link = owner ? <Link href="/app/billing" className="font-semibold underline underline-offset-2">Open Billing</Link> : null;
  if (access.state === "trialing" && access.trialDaysLeft !== null)
    return (
      <div role="status" className="mb-4 flex flex-wrap items-center gap-2.5 rounded-md border border-brand-tint-2 bg-brand-tint px-3.5 py-2.5 text-sm">
        <Sparkles className="size-4 shrink-0 text-brand-strong" aria-hidden />
        <span className="flex-1"><b>Free trial: {access.trialDaysLeft} day{access.trialDaysLeft === 1 ? "" : "s"} left.</b> <span className="text-muted-foreground">Every Growth feature is on. Your first charge is at the end of the trial; cancel any time before.</span></span>
        {link}
      </div>
    );
  if (access.state === "past_due")
    return (
      <div role="alert" className="mb-4 flex flex-wrap items-center gap-2.5 rounded-md border border-warn/40 bg-warn-tint px-3.5 py-2.5 text-sm">
        <AlertTriangle className="size-4 shrink-0 text-warn-ink" aria-hidden />
        <span className="flex-1"><b>Your last payment didn&apos;t go through.</b> <span className="text-muted-foreground">Update your card to keep posting.</span></span>
        {link}
      </div>
    );
  if (access.state === "read_only")
    return (
      <div role="alert" className="mb-4 flex flex-wrap items-center gap-2.5 rounded-md border border-line-strong bg-sunken px-3.5 py-2.5 text-sm">
        <Lock className="size-4 shrink-0" aria-hidden />
        <span className="flex-1"><b>Read-only.</b> <span className="text-muted-foreground">{READ_ONLY_TEXT}</span></span>
        {owner ? <Link href="/app/billing?resubscribe=1" className="font-semibold underline underline-offset-2">Resubscribe</Link> : null}
      </div>
    );
  return null;
}
