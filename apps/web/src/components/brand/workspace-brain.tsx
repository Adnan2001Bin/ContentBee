"use client";
/* "What the AI knows about you" on the Business brain page (owner 2026-12-24): the card from onboarding, filled from the
   saved workspace. Each row links to where it is changed; a missing one says "Not added yet · Add". Beside the tabs on
   large screens; above them on smaller ones, where it starts as one line so the tabs stay in reach. While changes are off
   (read-only) the rows have no links. */
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, RotateCw } from "lucide-react";
import { cn } from "cn";
import Link from "next/link";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { useAccounts, useMe, useMembers, useProducts, useWorkspace, useWriteBlock } from "@/lib/api/hooks";
import { workspaceBrain, type BrainRow } from "@/lib/brain";
import { productArt } from "@/lib/product-art";
import { can } from "@contentbee/shared/rules/roles";
import type { Member } from "@contentbee/shared/types";
import { BrainCard, BrainMark, type BrainCardData } from "./brain-card";
import { useWorkspaceToneSamples } from "./use-tone-samples";

const TITLE = "What the AI knows about you";
const FRAME = "overflow-hidden rounded-xl border border-line bg-surface shadow-md";

/** Who approves on Telegram: the owner first, then how many others. */
function approverText(members: Member[]): string {
  const linked = members.filter((m) => m.telegramLinked);
  const first = linked.find((m) => m.role === "owner") ?? linked[0];
  if (!first) return "";
  const rest = linked.length - 1;
  return `${first.name.split(" ")[0]}${rest ? ` and ${rest} more` : ""}`;
}

export function WorkspaceBrain({ openTab, className }: { openTab: (tab: NonNullable<BrainRow["tab"]>) => void; className?: string }) {
  const ws = useWorkspace();
  const products = useProducts();
  const accounts = useAccounts();
  const members = useMembers();
  const role = useMe().data?.role;
  const block = useWriteBlock();
  // the business types' names (the same list as onboarding)
  const types = useQuery({ queryKey: ["onboarding"], queryFn: api.onboarding.get, staleTime: Infinity });
  const { tones } = useWorkspaceToneSamples(ws.data);
  const [open, setOpen] = useState(false);
  const bodyId = useId();

  // the workspace itself didn't load: the page already says so
  if (ws.isError && !ws.data) return null;
  const parts = [products, accounts, members];
  // never say "not added yet" about something that didn't load
  if (parts.some((q) => q.isError && !q.data))
    return (
      <section aria-label={TITLE} className={cn(FRAME, "flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-4 text-sm", className)}>
        <BrainMark />
        <span role="alert" className="flex-1">We couldn&apos;t load this summary.</span>
        <Button variant="ghost" size="sm" onClick={() => parts.forEach((q) => q.isError && void q.refetch())}><RotateCw aria-hidden />Try again</Button>
      </section>
    );
  if (!ws.data || !products.data || !accounts.data || !members.data)
    return <div aria-busy="true" className={className}><Skeleton className="h-16 rounded-xl xl:h-[560px]" /></div>;

  const w = ws.data;
  const { filled, pct } = workspaceBrain(w, products.data, accounts.data, members.data);
  const tone = tones.data?.find((t) => t.key.toLowerCase() === w.brand.tone.toLowerCase());
  const photos = products.data.reduce((n, p) => n + (p.images?.length ?? 0), 0);
  const data: BrainCardData = {
    business: { name: w.name, initials: w.initials, color: w.color, type: w.category, kind: types.data?.starters.find((s) => s.id === w.category)?.label, city: w.city, country: w.region.country, about: w.about, audience: w.audience },
    captions: w.languages.captions,
    money: { currency: w.region.currency, locale: w.region.locale },
    tone: tone?.key ?? w.brand.tone,
    samples: tone?.samples,
    products: products.data.map((p) => ({ id: p.id, name: p.name, category: p.category, price: p.priceKnown === false ? null : p.price, billingPeriod: p.billingPeriod, src: productArt(p) })),
    photos: photos || null,
    accounts: accounts.data.map((a) => ({ id: a.id, platform: a.platform, name: a.name, health: a.health })),
    approver: approverText(members.data),
    modes: w.modes,
    filled,
    pct,
  };

  const link = (r: BrainRow, text: "Edit" | "Add") => (
    <Link
      href={r.href}
      aria-label={text === "Add" ? r.add : `Edit ${r.label.toLowerCase()}`}
      className={cn("rounded-xs font-semibold text-brand-text outline-none focus-visible:shadow-focus", text === "Edit" ? "-my-1 px-1 py-1 text-xs tracking-normal normal-case underline-offset-2 hover:underline" : "underline underline-offset-2")}
      onClick={(e) => {
        // this page's own tabs switch in place; opening in a new tab or window still follows the address
        if (!r.tab || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        openTab(r.tab);
      }}
    >
      {text}
    </Link>
  );
  const allowed = (r: BrainRow) => !block && can(role, r.needs);

  return (
    <BrainCard
      data={data}
      label={TITLE}
      bodyId={bodyId}
      className={className}
      bodyClassName={cn(!open && "max-xl:hidden")}
      action={(r) => (allowed(r) ? link(r, "Edit") : null)}
      missing={(r) => <span>Not added yet{allowed(r) && <> · {link(r, "Add")}</>}</span>}
      header={
        <div className="flex items-center gap-2.5 px-5 py-4">
          <BrainMark />
          <div className="min-w-0 flex-1">
            <h2 className="type-card-title">{TITLE}</h2>
            <div className="type-micro text-muted-foreground xl:hidden">Brain {pct}% ready</div>
          </div>
          <Button variant="ghost" size="sm" className="xl:hidden" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}>
            {open ? "Hide" : "Show"}
            <ChevronDown className={cn("transition-transform duration-(--d-fast)", open && "rotate-180")} aria-hidden />
          </Button>
        </div>
      }
    />
  );
}
