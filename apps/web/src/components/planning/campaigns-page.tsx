"use client";
/* Campaigns list (wireframe 09): a hint for the next holiday with a draft, Active / Draft / Finished tabs,
   campaign cards, ready-made ideas, and the "new campaign" drawer (?new=Type opens it). */
import { BadgeCheck, CalendarHeart, CalendarRange, Clock, Plus, Target } from "lucide-react";
import { cn } from "cn";
import Link from "next/link";
import { useEffect, useState } from "react";
import { PlatformStack } from "@/components/platform/platform-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCampaigns, useGate, usePosts, useProducts, useRegionFmt, useResearch } from "@/lib/api/hooks";
import { PlanLock } from "@/components/billing/plan-lock";
import { GuardedButton, useWriteGuard } from "@/components/billing/write-guard";
import { CAMPAIGN_TYPES, daysBetween, TEMPLATE_SUMMARY, type CampaignType } from "@contentbee/shared/rules/campaign-plan";
import { useKind, type Kind } from "@/lib/kind";
import { productArt, type ArtProduct } from "@/lib/product-art";
import type { RegionFmt } from "@contentbee/shared/rules/region";
import type { Campaign, CampaignStatus, ContentItem, Product } from "@contentbee/shared/types";
import { NewCampaignSheet, TYPE_ICON } from "./new-campaign";
import { isOutOfStock } from "@contentbee/shared/rules/brand-kit";

export const CAMPAIGN_STATUS: Record<CampaignStatus, { label: string; tone: "ok" | "neutral" | "slate" }> = {
  active: { label: "Active", tone: "ok" },
  draft: { label: "Draft", tone: "neutral" },
  finished: { label: "Finished", tone: "slate" },
};
/** The idea cards are the first types of what the business sells (BT1). */
const IDEA_COUNT = 4;
const IDEA_COLOR: Partial<Record<CampaignType, string>> = {
  Sale: "text-danger", "New arrivals": "text-ai", Holiday: "text-teal", Giveaway: "text-brand-600",
  Launch: "text-brand-600", "New feature": "text-ai", "Free trial": "text-teal", Discount: "text-danger",
};

export function CampaignsPage() {
  // (B11a) campaigns are a Growth feature
  const campaignsGate = useGate("campaigns");
  const kind = useKind();
  const campaigns = useCampaigns();
  const products = useProducts();
  const posts = usePosts();
  const research = useResearch();
  const fmt = useRegionFmt();
  const [tab, setTab] = useState<CampaignStatus>("active");
  const [drawer, setDrawer] = useState<{ type?: CampaignType; name?: string } | null>(null);
  // (B11a fix 2) read-only: a new campaign says why instead of opening (also from a ?new= link)
  const { block, guard } = useWriteGuard();
  const newCampaign = guard((d: { type?: CampaignType; name?: string }) => setDrawer(d));

  // ?new=Holiday&name=… opens the drawer (from Research and the calendar)
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const t = q.get("new");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the URL once after hydration
    if (t != null) setDrawer({ type: (CAMPAIGN_TYPES as readonly string[]).includes(t) ? (t as CampaignType) : undefined, name: q.get("name") ?? undefined });
  }, []);

  const list = campaigns.data ?? [];
  const prods = products.data ?? [];
  const event = research.data?.events.find((e) => e.campaignId && list.find((c) => c.id === e.campaignId)?.status === "draft");
  const hintCampaign = event ? list.find((c) => c.id === event.campaignId) : undefined;
  const empty = hintCampaign ? hintCampaign.slots - (posts.data ?? []).filter((p) => p.campaignId === hintCampaign.id).length : 0;

  return (
    <div className="animate-[page-in_var(--d-slow)_var(--ease-enter)]">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="type-eyebrow">Plan</div>
          <h1 className="type-page-title mt-1">Campaigns</h1>
          <p className="mt-1 text-sm text-muted-foreground">A short series of posts with one goal.</p>
        </div>
        <GuardedButton onClick={() => newCampaign({})} disabled={!campaignsGate}><Plus aria-hidden />New campaign</GuardedButton>
      </div>
      {!campaignsGate && <PlanLock gate="campaigns" className="mb-5" body="Campaigns plan a short series of posts with one goal. Upgrade to create them; your week plans keep working." />}

      {campaigns.isError ? (
        <div className="rounded-xl border border-line bg-surface shadow-sm">
          <ErrorState title="We couldn't load your campaigns" body="Scheduled campaign posts still publish on time." onRetry={() => void campaigns.refetch()} />
        </div>
      ) : campaigns.isPending ? (
        <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading campaigns">
          <Skeleton className="h-16 rounded-xl" />
          {[0, 1].map((i) => <Skeleton key={i} className="h-[180px] rounded-xl" />)}
        </div>
      ) : !list.length ? (
        <section className="flex flex-col items-center gap-2 rounded-xl border border-line bg-surface px-6 py-12 text-center shadow-sm">
          <svg className="mb-2 h-20 w-24" viewBox="0 0 96 80" aria-hidden><path d="M48 8l20 11.5v23L48 54 28 42.5v-23z" fill="var(--brand-tint-2)" stroke="var(--brand)" strokeWidth="2" /><path d="M38 34 l14 -7 v16 l-14 -7z M38 30 h-3 v8 h3" fill="var(--surface)" stroke="var(--ink-2)" strokeWidth="1.8" strokeLinejoin="round" /><path d="M24 50l10 6v12l-10 6-10-6V56z" fill="var(--sunken)" stroke="var(--line-strong)" strokeWidth="2" /><path d="M72 50l10 6v12l-10 6-10-6V56z" fill="var(--sunken)" stroke="var(--line-strong)" strokeWidth="2" /></svg>
          <h2 className="type-section-title">No campaigns yet</h2>
          <p className="text-sm text-muted-foreground">Pick an idea below. You approve every post.</p>
          <GuardedButton className="mt-2" onClick={() => newCampaign({})} disabled={!campaignsGate}><Plus aria-hidden />New campaign</GuardedButton>
        </section>
      ) : (
        <>
          {hintCampaign && event && fmt && (
            <div className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border border-brand-tint-2 bg-brand-tint p-4">
              <span className="grid size-10 place-items-center rounded-md bg-surface text-danger"><CalendarHeart aria-hidden /></span>
              <div className="min-w-0 flex-1">
                <div className="type-card-title">{event.name} is {inTime(fmt.today, event.date)}</div>
                <div className="text-sm text-muted-foreground">Your draft “{hintCampaign.name}” has {Math.max(0, empty)} empty {empty === 1 ? "slot" : "slots"}.</div>
              </div>
              <Button variant="ink" size="sm" asChild><Link href={`/app/campaigns/${hintCampaign.id}`}>Finish draft</Link></Button>
            </div>
          )}
          <Tabs value={tab} onValueChange={(v) => setTab(v as CampaignStatus)}>
            <TabsList className="mb-5">
              {(Object.keys(CAMPAIGN_STATUS) as CampaignStatus[]).map((s) => (
                <TabsTrigger key={s} value={s}>
                  {CAMPAIGN_STATUS[s].label}
                  <span className="ml-1.5 rounded-full bg-sunken px-1.5 text-xs text-muted-foreground tabular-nums">{list.filter((c) => c.status === s).length}</span>
                </TabsTrigger>
              ))}
            </TabsList>
            {(Object.keys(CAMPAIGN_STATUS) as CampaignStatus[]).map((s) => {
              const here = list.filter((c) => c.status === s);
              return (
                <TabsContent key={s} value={s} className="flex flex-col gap-4">
                  {here.length ? here.map((c, i) => <CampaignCard key={c.id} c={c} i={i} kind={kind} products={prods} posts={posts.data ?? []} fmt={fmt} />) : (
                    <p className="rounded-xl border border-dashed border-line-strong px-6 py-10 text-center text-sm text-muted-foreground">No {CAMPAIGN_STATUS[s].label.toLowerCase()} campaigns.</p>
                  )}
                </TabsContent>
              );
            })}
          </Tabs>
        </>
      )}

      {!campaigns.isError && (
        <section className={cn("mt-8", !kind.known && "invisible")} aria-labelledby="ideas-h">
          <h2 id="ideas-h" className="type-section-title mb-4">Start from an idea</h2>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {kind.campaigns.types.slice(0, IDEA_COUNT).map((t) => {
              const Icon = TYPE_ICON[t];
              return (
                <button key={t} type="button" aria-disabled={block ? true : undefined} title={block ?? undefined} onClick={() => newCampaign({ type: t })} className={cn("flex items-center gap-3 rounded-lg border border-line bg-surface p-3.5 text-left shadow-xs", block ? "cursor-not-allowed opacity-50" : "transition-[transform,box-shadow] duration-(--d-base) hover:-translate-y-0.5 hover:shadow-md")}>
                  <span className={cn("grid size-10 shrink-0 place-items-center rounded-md bg-sunken", IDEA_COLOR[t])}><Icon className="size-5" aria-hidden /></span>
                  <span className="min-w-0"><b className="block text-sm">{t}</b><span className="block text-xs text-muted-foreground">{TEMPLATE_SUMMARY[t]}</span></span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      <NewCampaignSheet open={!!drawer && !block} type={drawer?.type} name={drawer?.name} onClose={() => setDrawer(null)} />
    </div>
  );
}

function CampaignCard({ c, i, kind, products, posts, fmt }: { c: Campaign; i: number; kind: Kind; products: Product[]; posts: ContentItem[]; fmt: RegionFmt | null }) {
  const st = CAMPAIGN_STATUS[c.status];
  const pct = c.slots ? Math.round((c.published / c.slots) * 100) : 0;
  const mine = posts.filter((p) => p.campaignId === c.id);
  const next = fmt ? mine.filter((p) => p.scheduledAt > fmt.nowWall && p.status !== "published" && p.status !== "publishing").sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))[0] : undefined;
  const best = mine.filter((p) => p.metrics).sort((a, b) => (b.metrics?.reach ?? 0) - (a.metrics?.reach ?? 0))[0];
  const empty = Math.max(0, c.slots - mine.length);
  const camp = products.filter((p) => c.productIds.includes(p.id));
  return (
    <Link
      href={`/app/campaigns/${c.id}`}
      className="grid animate-in overflow-hidden rounded-xl border border-line bg-surface shadow-sm fill-mode-both duration-500 fade-in slide-in-from-bottom-2 hover:-translate-y-0.5 hover:shadow-md md:grid-cols-[200px_1fr_240px]"
      style={{ animationDelay: `${i * 60}ms`, transitionProperty: "transform, box-shadow", transitionDuration: "var(--d-base)" }}
    >
      <CampaignCover c={c} products={products} badge={<Badge tone={st.tone} dot className="absolute top-3 left-3 z-[2]">{c.paused ? "Paused" : st.label}</Badge>} />
      <span className="flex min-w-0 flex-col gap-1.5 p-5">
        <span className="type-card-title text-[17px]">{c.name}</span>
        <span className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><CalendarRange className="size-4" aria-hidden />{fmt ? `${fmt.date(c.start, { day: "numeric", month: "short" })} – ${fmt.date(c.end, { day: "numeric", month: "short" })}` : ""} · {daysBetween(c.start, c.end)} days</span>
          <span className="inline-flex items-center gap-1.5"><Target className="size-4" aria-hidden />{c.goal}</span>
        </span>
        <span className="mt-1.5 flex flex-wrap items-center gap-3">
          <PlatformStack ids={c.platforms} size="md" />
          <span className="h-5 w-px bg-line" aria-hidden />
          <span className="flex -space-x-2">
            {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
            {camp.slice(0, 5).map((p) => <img key={p.id} src={productArt(p)} alt="" title={p.name} className="size-7 rounded-full border-2 border-surface object-cover" />)}
          </span>
          <span className="text-xs text-muted-foreground">{c.productIds.length} {kind.words.many}</span>
        </span>
        <span className="mt-2">
          <span className="flex justify-between text-sm"><span><b className="tabular-nums">{c.published}</b> <span className="text-muted-foreground">of {c.slots} posts published</span></span><span className="text-muted-foreground tabular-nums">{pct}%</span></span>
          <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-sunken" role="meter" aria-label="Posts published" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <span className={cn("block h-full rounded-full", c.status === "finished" ? "bg-ok" : "bg-brand")} style={{ width: `${Math.max(pct, 2)}%` }} />
          </span>
        </span>
      </span>
      <span className="flex flex-col justify-center gap-3 border-line bg-sunken/50 p-5 max-md:border-t md:border-l">
        {c.status === "draft" ? (
          <>
            <span className="text-sm text-muted-foreground">{fmt ? `Starts ${fmt.date(c.start, { day: "numeric", month: "short" })}` : "Not started yet"}. {c.slots} slots planned, {empty} still empty.</span>
            <span className="inline-flex h-8 items-center gap-1 self-start rounded-sm bg-ink px-3 text-sm font-semibold text-paper">Finish draft</span>
          </>
        ) : (
          <>
            <span className="flex gap-6">
              <span><b className="block font-display text-xl tabular-nums">{fmt?.compact(c.reach)}</b><span className="text-xs text-muted-foreground">people reached</span></span>
              <span><b className="block font-display text-xl tabular-nums">{fmt?.compact(c.clicks)}</b><span className="text-xs text-muted-foreground">link clicks</span></span>
            </span>
            <span className="flex items-start gap-1.5 text-xs text-muted-foreground">
              {c.status === "active" ? <><Clock className="size-4 shrink-0" aria-hidden />{next && fmt ? `Next: ${fmt.when(next.scheduledAt)} · ${next.title}` : "No more posts planned"}</>
                : <><BadgeCheck className="size-4 shrink-0" aria-hidden />{best && fmt ? `Best: ${best.title} · ${fmt.compact(best.metrics?.reach ?? 0)} reach` : "All posts published"}</>}
            </span>
          </>
        )}
      </span>
    </Link>
  );
}

export function CampaignCover({ c, products, badge, className }: { c: Campaign; products: (Product & ArtProduct)[]; badge?: React.ReactNode; className?: string }) {
  const inStock = c.productIds.map((id) => products.find((p) => p.id === id)).filter((p): p is Product => !!p);
  const pick = [...inStock.filter((p) => !isOutOfStock(p)), ...inStock.filter(isOutOfStock)].slice(0, 3);
  const bg = products.find((p) => p.id === c.coverProductId)?.color ?? "var(--brand)";
  return (
    <span className={cn("relative flex min-h-[150px] items-center justify-center overflow-hidden", className)} style={{ background: `linear-gradient(160deg, color-mix(in srgb, ${bg} 30%, var(--surface)), color-mix(in srgb, ${bg} 12%, var(--surface)))` }}>
      {badge}
      {pick.map((p, i) => (
        // eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL
        <img key={p.id} src={productArt(p)} alt="" className="-mx-3 w-[72px] rounded-md border-2 border-surface object-cover shadow-md first:z-[1] [&:nth-child(3)]:z-[1]" style={{ transform: `rotate(${[-6, 0, 6][i]}deg) translateY(${i === 1 ? -6 : 4}px)`, aspectRatio: "4/5" }} />
      ))}
    </span>
  );
}

function inTime(today: string, date: string): string {
  const d = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 864e5);
  if (d <= 0) return "today";
  if (d === 1) return "tomorrow";
  if (d < 14) return `in ${d} days`;
  return `in ${Math.round(d / 7)} weeks`;
}
