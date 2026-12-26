"use client";
/* Home dashboard (pages.md #5, wireframe 05): Needs you, Publishing now + Next up, This week, Last 30 days. While nothing
   goes out (the plan ended, no card yet, suspended) it says so instead of "everything is on track" and promises no times. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDownRight, ArrowRight, ArrowUpRight, BadgeCheck, CalendarPlus, Check, ChevronRight, CloudOff, ImagePlus, PenLine, Play, Pause, RotateCw, Sparkles, Wrench,
} from "lucide-react";
import { cn } from "cn";
import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { toast } from "sonner";
import { GuardedButton, useHalt, useWriteGuard } from "@/components/billing/write-guard";
import { PageHeader } from "@/components/layout/app-shell";
import { PlatformStack } from "@/components/platform/platform-icon";
import { POST_STATUS_META } from "@/components/post/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PublishTracker, ScoreRing } from "@/components/ui/score-ring";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { useAccounts, useClock, useJobs, useMe, useMembers, usePause, usePosts, useProducts, useResume, useStopped, useWorkspace } from "@/lib/api/hooks";
import { BRAND } from "@contentbee/shared/brand";
import { kpiDelta, kpiValue } from "@contentbee/shared/rules/kpi";
import { studioArt } from "@/components/studio/post-editor";
import { needOf } from "@/lib/own-photo";
import { needAction, needText } from "@contentbee/shared/rules/own-photo";
import { greeting, pauseOptions, pauseUntil, regionFmt, weekDates, type PauseKind, type RegionFmt } from "@contentbee/shared/rules/region";
import { can } from "@contentbee/shared/rules/roles";
import { stoppedHomeText } from "@contentbee/shared/rules/workspace-state";
import { registry } from "@contentbee/shared/platforms/registry";
import { FORMAT_LABEL } from "@contentbee/shared/platforms/types";
import type { ContentItem, Kpi, Product, Workspace } from "@contentbee/shared/types";
import { BrainNudge } from "./brain-nudge";
import { SetupChecklist } from "./setup-checklist";

export function HomePage() {
  const ws = useWorkspace();
  const clock = useClock();
  const members = useMembers();
  const posts = usePosts();
  const products = useProducts();
  const analytics = useQuery({ queryKey: ["analytics"], queryFn: api.analytics.get });
  const ob = useQuery({ queryKey: ["onboarding"], queryFn: api.onboarding.get, staleTime: 30_000 });

  const fmt = ws.data && clock.data ? regionFmt(ws.data.region, clock.data.wall) : null;
  const me = members.data?.find((m) => m.role === "owner") ?? members.data?.[0];
  const waiting = posts.data?.filter((p) => p.status === "review") ?? [];
  const failed = posts.isError || analytics.isError;
  const loading = !fmt || posts.isPending || analytics.isPending;
  const empty = !loading && !failed && posts.data?.length === 0;

  // why nothing goes out (null: it does), said to the person who can fix it or to the others
  const stopped = useStopped();
  const role = useMe().data?.role;
  const halt = useHalt();
  const { fix } = useWriteGuard();

  const sub = stopped && role
    ? stoppedHomeText(stopped, can(role, "manage"))
    : stopped || loading || failed
      ? "Here is what's happening today."
      : empty
        ? "Let's get your first week of posts ready."
        : waiting.length
          ? `${waiting.length} ${waiting.length === 1 ? "post needs" : "posts need"} you today. Everything else is on track.`
          : "Nothing needs you right now. Everything is on track.";

  return (
    <div className="animate-[page-in_var(--d-base)_var(--ease-enter)]">
      <div className="type-eyebrow mb-1">{fmt ? `${fmt.longDate(fmt.nowWall)} · ${fmt.time(fmt.nowWall)} ${fmt.tzName()}` : " "}</div>
      <PageHeader
        title={fmt ? `${greeting(fmt.hour())}${me ? `, ${me.name.split(" ")[0]}` : ""}` : "Home"}
        sub={sub}
        actions={!ws.data || !fmt ? <Button variant="ghost" disabled><Pause aria-hidden />Pause</Button>
          : stopped && fix ? <Button asChild><Link href={fix.href}>{fix.label}<ArrowRight aria-hidden /></Link></Button>
            : <PauseControl ws={ws.data} fmt={fmt} />}
      />
      {ob.data?.draft && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-brand-tint-2 bg-brand-tint px-4 py-3 text-sm">
          <Sparkles className="size-4 text-brand-text" aria-hidden />
          <span className="flex-1"><b>Finish setting up.</b> You stopped at step {ob.data.draft.step} of 7.</span>
          <GuardedButton asChild size="sm"><Link href={`/onboarding?step=${ob.data.draft.step}`}>Continue setup<ArrowRight aria-hidden /></Link></GuardedButton>
        </div>
      )}
      {!loading && !failed && !empty && <BrainNudge />}
      {failed ? (
        <Card className="flex flex-col items-center gap-2 px-6 py-12 text-center" role="alert">
          <span className="grid size-12 place-items-center rounded-[14px] bg-sunken text-muted-foreground"><CloudOff aria-hidden /></span>
          <h2 className="type-section-title">We couldn&apos;t load your dashboard</h2>
          <p className="max-w-[420px] text-sm text-muted-foreground">Your posts are safe{halt ? "" : " and still publishing on time"}. This only affects this page.</p>
          <Button variant="ink" className="mt-2" onClick={() => { void posts.refetch(); void analytics.refetch(); }}>
            <RotateCw aria-hidden />
            Try again
          </Button>
        </Card>
      ) : empty && fmt ? (
        <EmptyHome halt={halt} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-12" aria-busy={loading || undefined}>
          <Tile i={0} className="lg:col-span-7">
            <NeedsYou loading={loading} posts={posts.data ?? []} products={products.data ?? []} fmt={fmt} lang={ws.data?.languages.default} ws={ws.data} halt={halt} />
          </Tile>
          <Tile i={1} className="lg:col-span-5">
            <PublishingNow loading={loading} posts={posts.data ?? []} products={products.data ?? []} fmt={fmt} halt={halt} />
          </Tile>
          <Tile i={2} className="lg:col-span-12">
            <ThisWeek loading={loading} posts={posts.data ?? []} fmt={fmt} />
          </Tile>
          <Tile i={3} className="lg:col-span-12">
            <LastThirty loading={loading} kpis={analytics.data?.kpis ?? []} insight={analytics.data?.insights[0]} locale={ws.data?.region.locale ?? "en"} />
          </Tile>
        </div>
      )}
    </div>
  );
}

function Tile({ i, className, children }: { i: number; className?: string; children: ReactNode }) {
  return (
    <section className={cn("min-w-0 animate-[page-in_var(--d-slow)_var(--ease-enter)_backwards] rounded-xl border border-line bg-surface p-5 shadow-sm md:p-6", className)} style={{ animationDelay: `${i * 60}ms` }}>
      {children}
    </section>
  );
}

function TileHead({ title, count, action, badge }: { title: string; count?: number; action?: ReactNode; badge?: ReactNode }) {
  return (
    <div className="mb-4 flex items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <h2 className="type-section-title">{title}</h2>
        {count != null && <span className="grid h-[22px] min-w-[22px] place-items-center rounded-full bg-brand px-1.5 text-xs font-bold text-brand-on tabular-nums">{count}</span>}
        {badge}
      </div>
      {action}
    </div>
  );
}

function MoreLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Button asChild variant="quiet" size="sm">
      <Link href={href}>{children}<ArrowRight aria-hidden /></Link>
    </Button>
  );
}

/* ---------- pause ---------- */
function PauseControl({ ws, fmt }: { ws: Workspace; fmt: RegionFmt }) {
  const [open, setOpen] = useState(false);
  const options = pauseOptions(ws.region, fmt.nowWall);
  const [kind, setKind] = useState<PauseKind>("tomorrow");
  const pause = usePause();
  const resume = useResume();
  if (ws.pausedUntil)
    return (
      <GuardedButton variant="ok" onClick={() => resume.mutate(undefined, { onSuccess: () => toast("Posting resumed", { icon: <Play className="size-4" /> }) })} loading={resume.isPending}>
        <Play aria-hidden />
        Resume posting
      </GuardedButton>
    );
  const label = options.find((o) => o.kind === kind)?.label ?? "";
  return (
    <>
      <GuardedButton variant="ghost" onClick={() => setOpen(true)}>
        <Pause aria-hidden />
        Pause
      </GuardedButton>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>Pause all posting?</DialogTitle>
            <DialogDescription>Nothing will be published while paused. Drafts and approvals keep working.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2" role="radiogroup" aria-label="Pause for how long">
            {options.map((o) => (
              <button key={o.kind} type="button" role="radio" aria-checked={kind === o.kind} onClick={() => setKind(o.kind)} className={cn("flex items-center gap-3 rounded-md border border-line px-3.5 py-3 text-left text-sm font-medium hover:border-line-strong", kind === o.kind && "border-brand bg-brand-tint")}>
                <span aria-hidden className={cn("grid size-[18px] place-items-center rounded-full border-[1.5px] border-line-strong", kind === o.kind && "border-brand")}>{kind === o.kind && <span className="size-2 rounded-full bg-brand" />}</span>
                {o.label}
              </button>
            ))}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              variant="ink"
              loading={pause.isPending}
              onClick={() =>
                pause.mutate(pauseUntil(kind, fmt.nowWall, ws.region), {
                  onSuccess: () => {
                    setOpen(false);
                    toast(`Posting paused ${label.toLowerCase().replace(/^for /, "for ")}`, { icon: <Pause className="size-4" /> });
                  },
                })
              }
            >
              Pause posting
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/* ---------- needs you ---------- */
/** `halt`: why nothing goes out now ("Nothing goes out until you resubscribe."), or null. */
function NeedsYou({ loading, posts, products, fmt, lang, ws, halt }: { loading: boolean; posts: ContentItem[]; products: Product[]; fmt: RegionFmt | null; lang?: string; ws?: Workspace; halt: string | null }) {
  const qc = useQueryClient();
  const [gone, setGone] = useState<string[]>([]);
  const list = posts.filter((p) => p.status === "review");
  const visible = list.filter((p) => !gone.includes(p.id));
  const next = posts.find((p) => p.status === "scheduled" && fmt && p.scheduledAt > fmt.nowWall);
  const approve = useMutation({
    mutationFn: (id: string) => api.posts.approve(id),
    onSuccess: (p) => {
      setGone((g) => [...g, p.id]);
      toast(`Approved. It will publish ${fmt ? fmt.when(p.scheduledAt).toLowerCase() : "on time"}`, { icon: <Check className="size-4" /> });
      // let the card slide out before the list refreshes
      window.setTimeout(() => void qc.invalidateQueries({ queryKey: ["posts"] }), 260);
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <>
      <TileHead title="Needs you" count={loading ? undefined : visible.length} action={<MoreLink href="/app/approvals">View all</MoreLink>} />
      {loading ? (
        <div className="flex flex-col gap-2.5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-[102px]" />)}</div>
      ) : !visible.length ? (
        <div className="flex flex-col items-center gap-1.5 py-8 text-center">
          {halt ? (
            <>
              <h3 className="type-card-title">No posts are waiting</h3>
              <p className="text-sm text-muted-foreground">{halt}</p>
            </>
          ) : (
            <>
              <svg viewBox="0 0 96 80" className="mb-2 h-20 w-24" aria-hidden><circle cx="48" cy="35.5" r="25" fill="var(--ok-tint)" stroke="var(--ok)" strokeWidth="2" /><path d="M38 36l7 7 13-14" fill="none" stroke="var(--ok)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>
              <h3 className="type-card-title">All caught up 🎉</h3>
              {next && fmt && <p className="text-sm text-muted-foreground">Next up: “{next.title}” goes out {fmt.when(next.scheduledAt).toLowerCase()}.</p>}
            </>
          )}
        </div>
      ) : (
        <ul className="-mx-5 flex snap-x snap-mandatory gap-2.5 overflow-x-auto px-5 pb-1.5 [scrollbar-width:none] md:mx-0 md:flex-col md:overflow-visible md:px-0 md:pb-0" aria-label="Posts waiting for you">
          {list.map((p) => {
            const out = gone.includes(p.id);
            const issues = p.issues?.length ?? 0;
            // (I1) a post that waits for the owner's photo or video: add it (or approve it as text in Approvals)
            const anyNeed = needOf(p, ws);
            const need = anyNeed && anyNeed.kind !== "video" ? anyNeed : null;
            return (
              <li
                key={p.id}
                className={cn(
                  "flex flex-[0_0_86%] snap-center flex-col gap-3 rounded-lg border border-line bg-surface p-3 transition-[opacity,transform,max-height,padding,margin] duration-(--d-base) ease-(--ease-exit) md:max-h-[160px] md:flex-none md:flex-row md:items-center md:gap-3.5",
                  out && "pointer-events-none opacity-0 max-md:hidden md:my-[-5px] md:max-h-0 md:translate-x-6 md:border-0 md:py-0"
                )}
                aria-hidden={out || undefined}
              >
                <Link href={`/app/studio/${p.id}`} className="block h-[150px] shrink-0 overflow-hidden rounded-[12px] md:size-[76px]" tabIndex={-1} aria-hidden>
                  {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
                  <img src={studioArt(p, products, 0, undefined, true)} alt="" className="size-full object-cover" />
                </Link>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <PlatformStack ids={p.platforms} />
                    {FORMAT_LABEL[p.format]} · {fmt?.when(p.scheduledAt)}
                  </div>
                  <div className="type-card-title mt-1 truncate">{p.title}</div>
                  <p className="line-clamp-2 text-sm text-muted-foreground">
                    {need ? <span className="text-warn-ink">{needText(need)}</span> : issues ? <span className="text-danger-ink">{issues} {issues === 1 ? "problem" : "problems"} found: {p.issues!.join(", ").toLowerCase()}.</span> : (lang && p.captions[lang]) || Object.values(p.captions)[0]}
                  </p>
                </div>
                <div className="flex items-center gap-2 md:flex-col md:items-end">
                  {p.score != null && <ScoreRing score={p.score} size="sm" />}
                  <div className="flex flex-1 justify-end gap-1.5">
                    {need ? (
                      <GuardedButton asChild size="sm" variant="ok"><Link href={`/app/studio/${p.id}`}><ImagePlus aria-hidden />{needAction(need)}</Link></GuardedButton>
                    ) : issues ? (
                      <GuardedButton asChild size="sm" variant="ghost"><Link href={`/app/studio/${p.id}`}><Wrench aria-hidden />Fix</Link></GuardedButton>
                    ) : (
                      <GuardedButton size="sm" variant="ok" onClick={() => approve.mutate(p.id)} loading={approve.isPending && approve.variables === p.id} aria-label={`Approve “${p.title}”`}>
                        <Check aria-hidden />
                        Approve
                      </GuardedButton>
                    )}
                    <Button asChild size="sm" variant="quiet"><Link href={`/app/studio/${p.id}`} aria-label={`Edit “${p.title}”`}><PenLine aria-hidden />Edit</Link></Button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

/* ---------- publishing now ---------- */
const DONE_STEP = 6;

function PublishingNow({ loading, posts, products, fmt, halt }: { loading: boolean; posts: ContentItem[]; products: Product[]; fmt: RegionFmt | null; halt: string | null }) {
  const jobs = useJobs();
  const live = posts.find((p) => p.status === "publishing");
  const job = jobs.data?.find((j) => live && j.postId === live.id);
  const [step, setStep] = useState<number | null>(null);
  const shown = step ?? job?.step ?? 0;
  // demo: the live post moves through the publish steps on its own
  useEffect(() => {
    if (!job || shown >= DONE_STEP) return;
    const t = window.setTimeout(() => setStep(shown + 1), 1600);
    return () => window.clearTimeout(t);
  }, [job, shown]);
  const upcoming = posts.filter((p) => (p.status === "scheduled" || p.status === "approved") && fmt && p.scheduledAt > fmt.nowWall).slice(0, 2);
  const names = live ? live.platforms.map((id) => registry.manifest(id).name) : [];
  const done = shown >= DONE_STEP;

  return (
    <>
      <TileHead title="Publishing now" badge={live && !loading ? <Badge tone={done ? "ok" : "info"} dot className={cn(!done && "publishing-stripe")}>{done ? "Done" : "Live"}</Badge> : undefined} />
      {loading || jobs.isPending ? (
        <div className="flex flex-col gap-3"><Skeleton className="h-11" /><Skeleton className="h-14" /></div>
      ) : live ? (
        <>
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
            <img src={studioArt(live, products, 0, undefined, true)} alt="" className="size-11 rounded-[10px] object-cover" />
            <div className="min-w-0 flex-1">
              <div className="type-card-title truncate">{live.title}</div>
              <div className="flex items-center gap-1.5 text-sm text-muted-foreground"><PlatformStack ids={live.platforms} />{FORMAT_LABEL[live.format]} · {names.join(" + ")}</div>
            </div>
          </div>
          <PublishTracker step={shown} state={done ? "published" : "publishing"} className="mt-4" />
          <p className={cn("mt-2 text-sm transition-colors duration-(--d-base)", done ? "font-semibold text-ok-ink" : "text-muted-foreground")} role="status">
            {done ? `✓ Published on ${new Intl.ListFormat("en", { type: "conjunction" }).format(names)}` : job?.note ?? "Publishing…"}
          </p>
        </>
      ) : (
        <p className="py-3 text-sm text-muted-foreground">Nothing is publishing right now.</p>
      )}
      <hr className="my-4 border-line" />
      <div className="mb-2 text-sm font-semibold text-muted-foreground">{halt ? "Planned, on hold" : "Next up"}</div>
      {halt && !loading && upcoming.length > 0 && <p className="mb-2 text-sm text-muted-foreground">{halt}</p>}
      {loading ? (
        <Skeleton className="h-24" />
      ) : upcoming.length ? (
        <ul className="flex flex-col gap-2">
          {upcoming.map((p) => (
            <li key={p.id}>
              <Link href={`/app/studio/${p.id}`} className="flex items-center gap-3 rounded-md border border-line p-2.5 transition-colors hover:border-line-strong hover:bg-sunken">
                {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
                <img src={studioArt(p, products, 0, undefined, true)} alt="" className="size-10 rounded-[8px] object-cover" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{p.title}</span>
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><PlatformStack ids={p.platforms} />{fmt?.when(p.scheduledAt)}</span>
                </span>
                <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Nothing scheduled yet.</p>
      )}
    </>
  );
}

/* ---------- this week ---------- */
const DOT_STATUS = { published: "published", scheduled: "scheduled", approved: "scheduled", publishing: "scheduled", review: "review" } as const;

function ThisWeek({ loading, posts, fmt }: { loading: boolean; posts: ContentItem[]; fmt: RegionFmt | null }) {
  const days = fmt ? weekDates(fmt.today, fmt.region.weekStart) : [];
  return (
    <>
      <TileHead title="This week" action={<MoreLink href="/app/calendar">Calendar</MoreLink>} />
      {loading || !fmt ? (
        <div className="grid grid-cols-7 gap-1.5">{Array.from({ length: 7 }, (_, i) => <Skeleton key={i} className="h-[74px]" />)}</div>
      ) : (
        <ol className="grid grid-cols-7 gap-1.5" aria-label="Posts this week">
          {days.map((d) => {
            const ps = posts.filter((p) => p.scheduledAt.startsWith(d) && p.status in DOT_STATUS);
            const today = d === fmt.today;
            const desc = ps.length ? `${ps.length} ${ps.length === 1 ? "post" : "posts"}` : "no posts";
            return (
              <li key={d}>
                <Link
                  href={`/app/calendar?date=${d}`}
                  aria-label={`${fmt.weekday(d, "long")} ${fmt.dayNumber(d)}, ${desc}${today ? ", today" : ""}`}
                  aria-current={today ? "date" : undefined}
                  className={cn("block rounded-[12px] bg-sunken px-1.5 py-2.5 text-center transition-transform duration-(--d-base) hover:-translate-y-0.5", today && "bg-ink text-paper")}
                >
                  <span className={cn("type-micro block text-muted-foreground", today && "text-paper/70")}>{fmt.weekday(d)}</span>
                  <b className="font-display text-lg leading-tight">{fmt.dayNumber(d)}</b>
                  <span className="mt-2 flex min-h-2 flex-wrap justify-center gap-[3px]" aria-hidden>
                    {ps.map((p) => <i key={p.id} className="size-[7px] rounded-full" style={{ background: POST_STATUS_META[DOT_STATUS[p.status as keyof typeof DOT_STATUS]].edge }} />)}
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
      )}
      <div className="type-micro mt-3 flex flex-wrap gap-3 text-muted-foreground">
        {(["published", "scheduled", "review"] as const).map((s) => (
          <span key={s} className="flex items-center gap-1"><i className="size-[7px] rounded-full" style={{ background: POST_STATUS_META[s].edge }} aria-hidden />{s === "review" ? "Needs you" : POST_STATUS_META[s].label}</span>
        ))}
      </div>
    </>
  );
}

/* ---------- last 30 days ---------- */
function LastThirty({ loading, kpis, insight, locale }: { loading: boolean; kpis: Kpi[]; insight?: { label: string; title: string; evidence: string; change: string }; locale: string }) {
  const [why, setWhy] = useState(false);
  const shown = kpis.filter((k) => k.key !== "link_clicks").slice(0, 3);
  return (
    <>
      <TileHead title="Last 30 days" action={<MoreLink href="/app/analytics">Analytics</MoreLink>} />
      {loading ? (
        <div className="grid gap-2.5 md:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-[86px]" />)}</div>
      ) : shown.length ? (
        <div className="grid gap-2.5 md:grid-cols-3">
          {shown.map((k) => <KpiTile key={k.key} k={k} locale={locale} />)}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Results show up here after your first posts go out.</p>
      )}
      {!loading && insight && (
        <button type="button" onClick={() => setWhy(true)} className="mt-3 flex w-full items-center gap-2 rounded-md border border-line bg-brand-tint px-3.5 py-3 text-left text-[13.5px] transition-colors hover:border-line-strong md:w-auto">
          <Sparkles className="size-4 text-brand-text" aria-hidden />
          <span className="flex-1">{insight.title}</span>
          <span className="text-xs font-semibold text-brand-text">Why?</span>
          <ChevronRight className="size-4" aria-hidden />
        </button>
      )}
      <Sheet open={why} onOpenChange={setWhy}>
        <SheetContent side="right" className="w-[min(420px,100vw)] sm:max-w-[420px]">
          <SheetHeader>
            <span className="type-eyebrow">Why?</span>
            <SheetTitle>{insight?.title}</SheetTitle>
            <SheetDescription className="sr-only">How {BRAND.name} found this insight and what it changed.</SheetDescription>
          </SheetHeader>
          <div className="flex flex-col gap-4 px-4">
            <span className="inline-flex w-fit items-center gap-1.5 rounded-xs bg-ok-tint px-2 py-1 text-[11px] font-bold tracking-[.04em] text-ok-ink uppercase">
              <BadgeCheck className="size-3.5" aria-hidden />
              {insight?.label === "verified" ? "Verified · from your own results" : "Estimated"}
            </span>
            <p className="text-sm">{insight?.evidence}</p>
            <div className="flex items-start gap-2.5 rounded-md bg-brand-tint p-3 text-sm">
              <CalendarPlus className="mt-0.5 size-4 shrink-0 text-brand-text" aria-hidden />
              {insight?.change}
            </div>
          </div>
          <SheetFooter className="flex-row justify-end">
            <Button asChild variant="ghost"><Link href="/app/analytics">See all insights</Link></Button>
            <Button asChild variant="ink"><Link href="/app/calendar">See plan changes</Link></Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </>
  );
}

function KpiTile({ k, locale }: { k: Kpi; locale: string }) {
  const n = useCountUp(k.value);
  return (
    <div className="rounded-md bg-sunken px-4 py-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm text-muted-foreground">{k.label}</span>
        <span className={cn("inline-flex items-center gap-0.5 rounded-[6px] px-1.5 py-0.5 text-xs font-semibold", k.up ? "bg-ok-tint text-ok-ink" : "bg-danger-tint text-danger-ink")}>
          {k.up ? <ArrowUpRight className="size-3" aria-hidden /> : <ArrowDownRight className="size-3" aria-hidden />}
          <span className="sr-only">{k.up ? "up" : "down"} </span>
          {kpiDelta(k, locale)}
        </span>
      </div>
      <div className="mt-1 flex items-end justify-between gap-2">
        <span className="font-display text-[28px] leading-tight font-semibold tabular-nums">{kpiValue({ ...k, value: n }, locale)}</span>
        <Spark values={k.spark} up={k.up} />
      </div>
    </div>
  );
}

/** Counts a number up from 0 (900 ms, ease-out); shows the value at once with reduced motion. */
function useCountUp(target: number) {
  const [v, setV] = useState(target);
  const started = useRef(false);
  useEffect(() => {
    if (started.current || typeof window.matchMedia !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    started.current = true;
    const t0 = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / 900);
      const e = 1 - Math.pow(1 - p, 3);
      setV(p >= 1 ? target : Math.round(target * e * 10) / 10);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  return v;
}

function Spark({ values, up }: { values: number[]; up: boolean }) {
  const min = Math.min(...values), max = Math.max(...values);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 80},${26 - ((v - min) / (max - min || 1)) * 22}`).join(" ");
  return (
    <svg viewBox="0 0 80 28" className="h-7 w-20 shrink-0 overflow-visible" aria-hidden>
      <polyline points={pts} fill="none" stroke={up ? "var(--ok)" : "var(--danger)"} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" pathLength={1} className="spark-draw" style={{ strokeDasharray: 1 } as CSSProperties} />
    </svg>
  );
}

/* ---------- empty (new workspace) ---------- */
function EmptyHome({ halt }: { halt: string | null }) {
  const ws = useWorkspace();
  const products = useProducts();
  const accounts = useAccounts();
  const members = useMembers();
  return (
    <div className="grid gap-4 lg:grid-cols-12">
      <Tile i={0} className="relative overflow-hidden lg:col-span-7">
        <SetupChecklist workspace={ws.data} products={products.data ?? []} accounts={accounts.data ?? []} telegram={!!members.data?.some((m) => m.telegramLinked)} note={halt} />
      </Tile>
      <Tile i={1} className="flex flex-col items-center justify-center gap-2 text-center lg:col-span-5">
        <svg viewBox="0 0 96 80" className="h-20 w-24" aria-hidden><circle cx="48" cy="35.5" r="25" fill="var(--brand-tint)" stroke="var(--brand)" strokeWidth="2" /><path d="M40 35h16M40 42h10" stroke="var(--brand)" strokeWidth="3" strokeLinecap="round" /></svg>
        <h2 className="type-section-title">No posts yet</h2>
        <p className="max-w-[320px] text-sm text-muted-foreground">{halt ?? "When your accounts are connected, your weekly plan, approvals and results show up here."}</p>
      </Tile>
    </div>
  );
}
