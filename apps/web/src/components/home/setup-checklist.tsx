"use client";
/* "Finish setting up" checklist for a new workspace (home empty state). Each row is worked out from the workspace data. */
import { ArrowRight, Check } from "lucide-react";
import { cn } from "cn";
import Link from "next/link";
import { GuardedButton } from "@/components/billing/write-guard";
import { Meter } from "@/components/ui/misc";
import { BRAND } from "@contentbee/shared/brand";
import { businessKind } from "@contentbee/shared/rules/business-kind";
import type { Product, SocialAccount, Workspace } from "@contentbee/shared/types";

export function setupSteps(ws: Workspace | undefined, products: Product[], accounts: SocialAccount[], telegram: boolean) {
  return [
    { label: "Tell us about your business", done: !!ws?.name && !!ws.about },
    { label: "Pick your tone of voice", done: !!ws?.brand.tone },
    { label: `Add 3 ${businessKind(ws?.category).words.many}`, done: products.length >= 3 },
    { label: "Connect your social accounts", done: accounts.length > 0 },
    { label: "Link Telegram for approvals", done: telegram },
    { label: "Choose Approval or Autopilot", done: !!ws && Object.keys(ws.modes).length > 0 && accounts.length > 0 },
    { label: "Get your first plan", done: false },
  ];
}

/** `note` replaces "About 6 minutes" while setup can't go on (the plan ended). */
export function SetupChecklist({ workspace, products, accounts, telegram, note }: { workspace: Workspace | undefined; products: Product[]; accounts: SocialAccount[]; telegram: boolean; note?: string | null }) {
  const steps = setupSteps(workspace, products, accounts, telegram);
  const done = steps.filter((s) => s.done).length;
  const next = steps.findIndex((s) => !s.done);
  return (
    <>
      <div aria-hidden className="pointer-events-none absolute -top-40 -right-32 h-[300px] w-[360px] rounded-full opacity-[.18] blur-[70px]" style={{ background: "var(--dawn)" }} />
      <div className="relative">
        <span className="type-eyebrow">Welcome to {BRAND.name}</span>
        <h2 className="type-h3 mt-1.5">Finish setting up to get your first week of posts</h2>
        <p className="mt-1 text-sm text-muted-foreground">{note ?? "About 6 minutes. You can stop and come back any time."}</p>
        <div className="mt-4 flex items-center gap-3">
          <Meter value={(done / steps.length) * 100} label="Setup progress" className="h-1.5 flex-1" />
          <span className="text-sm font-semibold tabular-nums">{done} of {steps.length} done</span>
        </div>
        <ol className="mt-4 flex flex-col">
          {steps.map((s, i) => (
            <li key={s.label} className={cn("flex items-center gap-3 border-t border-line py-2.5 text-sm first:border-t-0", s.done && "text-muted-foreground")}>
              <span className={cn("grid size-6 shrink-0 place-items-center rounded-full border-[1.5px] border-line-strong text-xs font-bold", s.done && "border-ok bg-ok text-white", i === next && "border-brand")}>
                {s.done ? <Check className="size-3.5" strokeWidth={3} aria-label="Done" /> : i + 1}
              </span>
              <span className={cn("flex-1", s.done && "line-through decoration-line-strong", i === next && "font-semibold text-ink")}>{s.label}</span>
              {i === next && (
                <GuardedButton asChild size="sm">
                  <Link href={`/onboarding?step=${i + 1}`}>Continue<ArrowRight aria-hidden /></Link>
                </GuardedButton>
              )}
            </li>
          ))}
        </ol>
      </div>
    </>
  );
}
