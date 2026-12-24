"use client";
/* The "business brain" card: what the AI knows about a business. It only draws what it is given: onboarding fills it from
   the draft (onboarding/brain-preview.tsx), the Business brain page from the saved workspace (workspace-brain.tsx). */
import { Brain, Check, Send, Store, Users } from "lucide-react";
import { cn } from "cn";
import type { ReactNode } from "react";
import { TONE_ICONS } from "@/components/onboarding/tones";
import { PlatformIcon } from "@/components/platform/platform-icon";
import { Badge } from "@/components/ui/badge";
import { Meter, WorkspaceLogo } from "@/components/ui/misc";
import { brainRows, type BrainRow, type BrainRowId } from "@/lib/brain";
import { kindOf } from "@/lib/kind";
import { languages } from "@contentbee/shared/markets/languages";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { priceText } from "@contentbee/shared/rules/business-kind";
import type { AccountHealth, BillingPeriod, PublishMode } from "@contentbee/shared/types";

/** Caption languages that have a sample (at most two side by side). */
export function sampleLangs(samples: Record<string, string> | undefined, langs: string[]): string[] {
  const l = langs.filter((c) => samples?.[c]).slice(0, 2);
  return l.length ? l : Object.keys(samples ?? {}).slice(0, 1);
}

export type BrainCardData = {
  /** `type`: the business type's id (BT1: what it sells decides the words of the products row); `kind`: its name. */
  business: { name: string; initials: string; color: string; type?: string; kind?: string; city: string; country: string; about: ReactNode; audience: string };
  captions: string[];
  money: { currency: string; locale: string };
  tone: string;
  /** Sample captions of the chosen tone, per language. */
  samples?: Record<string, string>;
  products: { id: string; name: string; category: string; price: number | null; billingPeriod?: BillingPeriod | null; src: string | null }[];
  /** How many photos (BT1: screenshots and videos) the products have (null: not worth saying). */
  photos: number | null;
  accounts: { id: string; platform: PlatformId; name: string; health: AccountHealth }[];
  /** Whose Telegram is linked ("Nadia"), empty when nobody's name is known. */
  approver: string;
  modes: Partial<Record<PlatformId, PublishMode>>;
  filled: Record<BrainRowId, boolean>;
  pct: number;
};

const HEALTH: Record<AccountHealth, { tone: "ok" | "warn" | "danger"; label: string }> = {
  connected: { tone: "ok", label: "Connected" },
  expiring: { tone: "warn", label: "Expiring soon" },
  needs_reconnect: { tone: "danger", label: "Needs reconnect" },
};

export function BrainCard({ data: d, label, header, missing, action, live = false, productsLabel, bodyId, className, bodyClassName }: {
  data: BrainCardData;
  label: string;
  header: ReactNode;
  /** What a row says while it has nothing yet. */
  missing: (row: BrainRow) => ReactNode;
  /** A filled row's link (outside onboarding: Edit); without one, or null, it shows a tick. */
  action?: (row: BrainRow) => ReactNode;
  /** Onboarding: a row flashes once when its step is first filled. */
  live?: boolean;
  productsLabel?: string;
  bodyId?: string;
  className?: string;
  bodyClassName?: string;
}) {
  const b = d.business;
  const { id: kind, words, product: item } = kindOf(b.type);
  // a price that must be typed is asked for; a plan or feature without one simply has none
  const priceOf = (p: BrainCardData["products"][number]) => (p.price == null ? (item.price === "required" ? "No price" : "") : priceText({ price: p.price, billingPeriod: p.billingPeriod }, d.money, kind));
  const rows: Record<BrainRowId, () => ReactNode> = {
    tone: () => (
      <>
        <Badge tone="brand">{TONE_ICONS[d.tone]}{d.tone}</Badge>
        {d.samples && sampleLangs(d.samples, d.captions).map((l) => (
          <div key={l} lang={l} className="mt-2 rounded-[12px_12px_12px_4px] bg-sunken px-3 py-2 text-[13px] leading-snug">{d.samples![l]}</div>
        ))}
      </>
    ),
    products: () => (
      <>
        <ul className="flex flex-col gap-2" aria-label={productsLabel}>
          {d.products.slice(0, 3).map((p) => (
            <li key={p.id} className="flex items-center gap-2.5 text-sm">
              {/* eslint-disable-next-line @next/next/no-img-element -- owner's photo or generated art */}
              {p.src ? <img src={p.src} alt="" className="size-9 shrink-0 rounded-[9px] object-cover" /> : <span className="size-9 shrink-0 rounded-[9px] bg-sunken" />}
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{p.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{p.category || "No category"}</span>
              </span>
              <span className={cn("text-xs tabular-nums", p.price == null ? "text-warn-ink" : "text-ink-2")}>{priceOf(p)}</span>
            </li>
          ))}
        </ul>
        <div className="mt-2 text-xs text-muted-foreground">
          {d.products.length} {d.products.length === 1 ? words.one : words.many}
          {d.photos != null && ` · ${d.photos} ${d.photos === 1 ? words.step.unit.one : words.step.unit.many}`}
          {d.products.length > 3 && ` · ${d.products.length - 3} more`}
        </div>
      </>
    ),
    accounts: () => (
      <div className="flex flex-col gap-2">
        {d.accounts.map((a) => (
          <div key={a.id} className="flex items-center gap-2 text-sm">
            <PlatformIcon id={a.platform} size="sm" title={registry.manifest(a.platform).name} />
            <span className="min-w-0 flex-1 truncate">{a.name}</span>
            <Badge tone={HEALTH[a.health].tone} dot>{HEALTH[a.health].label}</Badge>
          </div>
        ))}
      </div>
    ),
    telegram: () => (
      <div className="flex items-center gap-2 text-sm">
        <Send className="size-4" aria-hidden />
        <span className="flex-1">Telegram linked{d.approver ? ` · ${d.approver}` : ""}</span>
        {Object.keys(d.modes).length > 0 && <ModeBadge modes={d.modes} />}
      </div>
    ),
  };

  return (
    <section aria-label={label} className={cn("overflow-hidden rounded-xl border border-line bg-surface shadow-md", className)}>
      {header}
      <div id={bodyId} className={cn("border-t border-line", bodyClassName)}>
        <div className="relative p-5">
          <div aria-hidden className="absolute inset-x-0 top-0 h-16 bg-[linear-gradient(120deg,var(--brand-tint),var(--sunken))]" />
          {b.name ? (
            <WorkspaceLogo initials={b.initials} color={b.color} className="relative mt-3.5 size-[60px] rounded-[18px] text-[22px] shadow-[0_0_0_4px_var(--surface)]" />
          ) : (
            <span aria-hidden className="relative mt-3.5 grid size-[60px] place-items-center rounded-[18px] border-[1.5px] border-dashed border-line-strong bg-sunken text-faint shadow-[0_0_0_4px_var(--surface)]"><Store className="size-5" /></span>
          )}
          <div className="mt-3 font-display text-[22px] leading-7 font-semibold tracking-[-0.01em] break-words">{b.name || <span className="text-muted-foreground">{words.setup.nameEmpty}</span>}</div>
          <div className="text-sm text-muted-foreground">{[b.kind, b.city, b.country].filter(Boolean).join(" · ")}</div>
          {b.about && <p className="mt-2 line-clamp-2 text-sm text-ink-2">{b.about}</p>}
          {b.audience && (
            <p className="mt-1 flex items-start gap-1 text-xs text-muted-foreground">
              <Users className="mt-px size-3.5 shrink-0" aria-hidden />
              <span className="line-clamp-2">{b.audience}</span>
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-1.5">
            {d.captions.map((c) => (
              <LangTag key={c} title={languages.has(c) ? languages.get(c).name : c}>{c.toUpperCase()}</LangTag>
            ))}
            <LangTag title="Currency">{d.money.currency}</LangTag>
          </div>
        </div>
        {brainRows(b.type).map((r) => {
          const done = d.filled[r.id];
          return (
            <div key={r.id} className="border-t border-line px-5 py-3.5">
              <div className="mb-2 flex items-center justify-between text-[11px] font-bold tracking-[.06em] text-muted-foreground uppercase">
                {r.label}
                {done && (action?.(r) ?? <Check className="size-3.5 text-ok" strokeWidth={2.5} aria-label="Done" />)}
              </div>
              {done ? (
                <div className={cn(live && "ob-fill -mx-2 rounded-md px-2")}>{rows[r.id]()}</div>
              ) : (
                <div className="flex h-[30px] items-center rounded-sm border-[1.5px] border-dashed border-line-strong px-2.5 text-xs text-muted-foreground">{missing(r)}</div>
              )}
            </div>
          );
        })}
        <div className="border-t border-line bg-sunken px-5 pt-3.5 pb-4">
          <div className="flex justify-between text-sm"><b>Brain {d.pct}% ready</b><span className="text-muted-foreground">{d.pct === 100 ? "All set" : "Keep going"}</span></div>
          <Meter value={Math.max(d.pct, 4)} label="Business brain ready" className="mt-2 h-1.5" />
        </div>
      </div>
    </section>
  );
}

/** The card's icon tile. */
export function BrainMark({ className }: { className?: string }) {
  return <span className={cn("grid size-[30px] shrink-0 place-items-center rounded-[9px] bg-brand-tint-2 text-brand-text", className)}><Brain className="size-4" aria-hidden /></span>;
}

function ModeBadge({ modes }: { modes: Partial<Record<PlatformId, string>> }) {
  const vals = new Set(Object.values(modes));
  if (vals.size > 1) return <Badge tone="neutral">Mixed</Badge>;
  return vals.has("autopilot") ? <Badge tone="ai">Autopilot</Badge> : <Badge tone="brand">Approval</Badge>;
}

function LangTag({ children, title }: { children: ReactNode; title: string }) {
  return <span title={title} className="rounded-[5px] bg-sunken px-1.5 py-[3px] text-[10px] leading-none font-bold tracking-[.06em] text-muted-foreground">{children}</span>;
}
