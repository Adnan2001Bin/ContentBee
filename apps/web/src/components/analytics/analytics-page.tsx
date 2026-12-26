"use client";
/* Analytics & learning (wireframe 17): period + platform filters, KPIs, reach / engagement over time, what the AI
   learned (Why? drawer with Undo; A9: each insight's explanation and a Refresh), the lessons from the team's edits and
   rejections (A9, with evidence and Undo), the weekly report, top posts, (R2) "Your audience" from the page's own
   insights read in the browser, and best time to post. */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownRight, ArrowRight, ArrowUpRight, BadgeCheck, CalendarDays, Download, Eye, FileText, RefreshCw, Sparkles, Undo2 } from "lucide-react";
import { cn } from "cn";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { PlatformIcon, PlatformStack } from "@/components/platform/platform-icon";
import { ResearchLabel } from "@/components/post/status-badge";
import { studioArt } from "@/components/studio/post-editor";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Alert, Chip } from "@/components/ui/misc";
import { Segmented } from "@/components/ui/segmented";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { api, type Period } from "@/lib/api";
import { useGate, usePosts, useProducts, useRegionFmt, useWorkPlatforms, useWorkspace } from "@/lib/api/hooks";
import { PlanBadge } from "@/components/billing/plan-lock";
import { BRAND } from "@contentbee/shared/brand";
import { addDays, inSentence, type RegionFmt } from "@contentbee/shared/rules/region";
import type { Kpi } from "@contentbee/shared/types";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { AudienceCard } from "./audience-card";
import { insightsTexts } from "@contentbee/shared/rules/insights";
import { Heatmap, LineChart } from "./charts";
import { Explanation, LessonsCard, useLearn, WeeklyReportCard } from "./learning-panels";

const WHY = { verified: "From your own posts' results on the platforms.", estimated: "An estimate from a small sample. Likely, not certain.", ai: "An idea the AI suggests. Not proven for your business yet." };
/** Monday-first data rows → the region's week order. */
const ROW_OFFSET = { monday: 0, sunday: 6, saturday: 5 } as const;
const MONDAY = "2026-04-06"; // any Monday, only used to name weekdays

export function AnalyticsPage() {
  const qc = useQueryClient();
  const fmt = useRegionFmt();
  const ws = useWorkspace();
  const products = useProducts();
  const posts = usePosts({});
  const [period, setPeriod] = useState<Period>(30);
  const [sel, setSel] = useState<Set<PlatformId>>(new Set());
  const [metric, setMetric] = useState<"reach" | "er">("reach");
  const enabled = useWorkPlatforms({ seen: (posts.data ?? []).flatMap((p) => p.platforms) });
  const [heatPick, setHeatPf] = useState<PlatformId | null>(null);
  const heatPf = (enabled.find((m) => m.id === heatPick) ?? enabled.find((m) => m.id === "instagram") ?? enabled[0]).id;
  const [why, setWhy] = useState<number | null>(null);
  const picked = [...sel].sort();
  const res = useQuery({ queryKey: ["analytics", "period", period, picked], queryFn: () => api.analytics.period(period, picked), placeholderData: keepPreviousData });
  const base = useQuery({ queryKey: ["analytics"], queryFn: api.analytics.get });
  const first = useQuery({ queryKey: ["analytics", "first-week"], queryFn: api.analytics.firstWeek });
  const undo = useMutation({
    mutationFn: (a: { i: number; undone: boolean }) => api.analytics.undoInsight(a.i, a.undone),
    onSuccess: (ins) => { void qc.invalidateQueries({ queryKey: ["analytics"] }); void qc.invalidateQueries({ queryKey: ["audit"] }); toast(ins.undone ? `Undone: ${ins.change}` : `Back in the plan: ${ins.change}`, { icon: <Undo2 className="size-4" /> }); },
    onError: (e) => toast.error(e.message),
  });

  const shown = enabled.filter((m) => !sel.size || sel.has(m.id));
  const toggle = (id: PlatformId) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n.size === enabled.length ? new Set() : n; });
  const data = res.data;

  const save = (f: { blob: Blob; filename: string }) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(f.blob);
    a.download = f.filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const exportCsv = useMutation({
    mutationFn: () => api.analytics.exportCsv(period, picked),
    onSuccess: (f) => { save(f); toast("Results exported", { description: f.filename, icon: <Download className="size-4" /> }); },
    onError: (e) => toast.error(e.message),
  });
  const learn = useLearn();
  // (B11a) the learning report is a Growth feature
  const learnGate = useGate("learning_report");
  const reportPdf = useMutation({
    mutationFn: () => api.analytics.reportPdf(),
    onSuccess: (f) => { save(f); toast("Weekly report ready", { description: f.filename, icon: <FileText className="size-4" /> }); },
    onError: (e) => toast.error(e.message),
  });

  const head = (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <div className="text-xs font-semibold tracking-[.08em] text-brand-text uppercase">Learn</div>
        <h1 className="mt-1 font-heading text-[30px] leading-tight font-semibold tracking-tight max-md:text-2xl">Analytics &amp; learning</h1>
        <p className="mt-1 text-muted-foreground">How your posts did, and what the AI learned.</p>
      </div>
      <div className="flex gap-2">
        <Button variant="ghost" disabled={!data?.kpis.length || reportPdf.isPending} onClick={() => reportPdf.mutate()}><FileText aria-hidden />Weekly report</Button>
        <Button variant="ghost" disabled={!data?.kpis.length || exportCsv.isPending} onClick={() => exportCsv.mutate()}><Download aria-hidden />Export</Button>
      </div>
    </div>
  );

  if (res.isError || base.isError) return <div className="flex flex-col gap-5">{head}<Card pad="lg"><ErrorState title="We couldn't load your results" body="Your posts and plan are not affected." onRetry={() => { void res.refetch(); void base.refetch(); }} /></Card></div>;
  if (!data || !base.data || !fmt || !ws.data || !products.data || !posts.data) return <div className="flex flex-col gap-5">{head}<div role="status" aria-busy="true" aria-label="Loading results" className="flex flex-col gap-4"><Skeleton className="h-11" /><div className="grid grid-cols-2 gap-3 lg:grid-cols-5">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-32" />)}</div><Skeleton className="h-80" /></div></div>;
  if (!data.kpis.length) {
    const fw = first.data ?? { day: 1, published: 0 };
    return (
      <div className="flex flex-col gap-5">{head}
        <Card pad="lg" className="berry-bg">
          <h2 className="font-heading text-2xl font-semibold">Results appear after your first week</h2>
          <p className="mt-2 max-w-[440px] text-muted-foreground">{BRAND.name} needs about 7 days of posts to start learning.</p>
          <div className="mt-5 max-w-[420px]">
            <div className="flex justify-between text-sm"><b>Day {fw.day} of 7</b><span className="text-muted-foreground">{fw.published} post{fw.published === 1 ? "" : "s"} published</span></div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-sunken" role="progressbar" aria-label="First week" aria-valuemin={0} aria-valuemax={7} aria-valuenow={fw.day}><span className="block h-full rounded-full bg-brand" style={{ width: `${(fw.day / 7) * 100}%` }} /></div>
          </div>
          <Button className="mt-6" asChild><Link href="/app/calendar"><CalendarDays aria-hidden />See this week&apos;s plan</Link></Button>
        </Card>
        {/* (R2) the business's own insights don't need a week of posts: show them from the first read */}
        {(base.data.audience ?? []).some((a) => shown.some((m) => m.id === a.platform)) && (
          <AudienceCard rows={(base.data.audience ?? []).filter((a) => shown.some((m) => m.id === a.platform))} fmt={fmt} lang={ws.data.languages?.default} />
        )}
      </div>
    );
  }

  const labels = data.points.map((p) => (data.step === "day" ? fmt.weekday(p) : fmt.date(p, { day: "numeric", month: "short" })));
  const series = shown.map((m) => ({ id: m.id, name: m.name, color: m.color, values: (metric === "reach" ? data.reach[m.id] : data.engagement[m.id]) ?? [] }));
  const tops = posts.data.filter((p) => p.metrics && p.status === "published" && p.platforms.some((id) => shown.some((m) => m.id === id))).sort((a, b) => b.metrics!.engagementRate - a.metrics!.engagementRate).slice(0, 5);
  const off = ROW_OFFSET[ws.data.region.weekStart];
  const grid = base.data.bestTime[heatPf] ?? [];
  const order = Array.from({ length: 7 }, (_, i) => (i + off) % 7);
  const dayName = (d: number) => fmt.weekday(addDays(MONDAY, d), "long");
  const cells = grid.flatMap((r, d) => r.map((v, h) => ({ d, h, v }))).sort((a, b) => b.v - a.v);
  const best: typeof cells = [];
  for (const c of cells) if (best.length < 3 && !best.some((b) => b.d === c.d)) best.push(c);
  // (R2 fix) the grid includes the followers' online hours (read in the browser): those slots are ESTIMATED
  const audienceRow = (base.data.audience ?? []).find((a) => a.platform === heatPf && a.hours);
  const ownResults = posts.data.some((p) => p.metrics && p.status === "published" && p.platforms.includes(heatPf));
  const slotsFrom: "own" | "mixed" | "audience" = !audienceRow ? "own" : ownResults ? "mixed" : "audience";
  const audienceTexts = insightsTexts(ws.data.languages?.default);
  const hourLabel = (h: number) => fmt.time(`${MONDAY}T${String(h).padStart(2, "0")}:00`);
  const hours = Array.from({ length: 18 }, (_, i) => i + 6);
  const ins = why !== null ? base.data.insights[why] : null;

  return (
    <div className="flex flex-col gap-5">
      {head}
      <div className="sticky top-[var(--topbar-h,64px)] z-[5] -mx-1 flex flex-wrap items-center gap-3 rounded-lg bg-paper/85 px-1 py-2 backdrop-blur max-md:static">
        <Segmented label="Period" value={String(period)} onChange={(v) => setPeriod(Number(v) as Period)} options={[{ value: "7", label: "7 days" }, { value: "30", label: "30 days" }, { value: "90", label: "90 days" }]} />
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Platforms">
          <Chip selected={!sel.size} onClick={() => setSel(new Set())}>All</Chip>
          {enabled.map((m) => <Chip key={m.id} selected={sel.has(m.id)} onClick={() => toggle(m.id)}><PlatformIcon id={m.id} />{m.name}</Chip>)}
        </div>
        <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground"><BadgeCheck className="size-4 text-ok" aria-hidden />Updated {inSentence(fmt.when(data.updatedAt))}</span>
      </div>

      <div className={cn("flex flex-col gap-5 transition-opacity", res.isPlaceholderData && "opacity-60")} aria-busy={res.isFetching}>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5" role="list" aria-label="Key numbers">
          {data.kpis.map((k) => (
            <Card key={k.key} pad="md" className="flex flex-col gap-2" role="listitem">
              <div className="flex items-start justify-between gap-2"><span className="text-sm text-muted-foreground">{k.label}</span>
                <span className={cn("flex shrink-0 items-center rounded-full px-1.5 text-[11px] font-semibold whitespace-nowrap tabular-nums", k.up ? "bg-ok-tint text-ok-ink" : "bg-sunken text-ink-2")}>{k.up ? <ArrowUpRight className="size-3" aria-hidden /> : <ArrowDownRight className="size-3" aria-hidden />}{kpiDelta(k, fmt)}</span></div>
              <span className="font-heading text-[28px] leading-none font-semibold tabular-nums">{kpiValue(k, fmt)}</span>
              <Spark values={k.spark} up={k.up} />
              <span className="text-xs text-muted-foreground">vs previous {period} days</span>
            </Card>
          ))}
        </div>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <Card pad="lg" role="region" aria-labelledby="chart-h" className="min-w-0">
            <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
              <div><h2 id="chart-h" className="text-[17px] font-semibold">{metric === "reach" ? "Reach over time" : "Engagement rate over time"}</h2><p className="text-sm text-muted-foreground">{metric === "reach" ? `People reached each ${data.step}` : `Likes, comments, saves and shares per person reached, each ${data.step}`}</p></div>
              <Segmented label="Chart metric" size="sm" value={metric} onChange={setMetric} options={[{ value: "reach", label: "Reach" }, { value: "er", label: "Engagement" }]} />
            </div>
            {series.length ? (
              <LineChart series={series} labels={labels} markers={data.markers} label={`${metric === "reach" ? "Reach" : "Engagement rate"} per ${data.step}, last ${period} days`}
                fmtValue={(v) => (metric === "reach" ? fmt.compact(v * 1000) : fmt.percent(v))} />
            ) : <p className="py-10 text-center text-sm text-muted-foreground">Pick a platform to see the chart.</p>}
          </Card>

          <Card pad="lg" role="region" aria-labelledby="learn-h" className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2"><h2 id="learn-h" className="text-[17px] font-semibold">What the AI learned</h2>{learnGate ? <Button size="sm" variant="quiet" loading={learn.isPending} onClick={() => learn.mutate()} aria-label="Refresh what the AI learned"><RefreshCw aria-hidden />Refresh</Button> : <PlanBadge gate="learning_report" />}</div>
            <ul className="flex flex-col gap-2.5">
              {base.data.insights.slice(0, 3).map((x, i) => (
                <li key={x.title} className={cn("rounded-md border border-line p-3", x.undone && "bg-sunken")}>
                  <div className="flex items-center justify-between gap-2"><ResearchLabel kind={x.label} /><Button size="sm" variant="quiet" onClick={() => setWhy(i)} aria-label={`Why? ${x.title}`}>Why?</Button></div>
                  <b className="mt-1.5 block text-sm">{x.title}</b>
                  {!x.undone && <Explanation e={x.explanation} compact />}
                  <span className={cn("mt-1 block text-xs", x.undone ? "text-muted-foreground line-through" : "text-ai-ink")}>{x.change}</span>
                </li>
              ))}
            </ul>
            <Button size="sm" variant="ghost" className="mt-auto self-start" asChild><Link href="/app/calendar"><CalendarDays aria-hidden />See plan changes</Link></Button>
          </Card>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <LessonsCard lessons={base.data.lessons ?? []} fmt={fmt} />
          <WeeklyReportCard onPdf={() => reportPdf.mutate()} pdfBusy={reportPdf.isPending} />
        </div>

        <section aria-labelledby="tops-h">
          <div className="mb-3 flex items-end justify-between gap-2"><div><h2 id="tops-h" className="text-[17px] font-semibold">Top posts</h2><p className="text-sm text-muted-foreground">By engagement rate</p></div><Button size="sm" variant="quiet" asChild><Link href="/app/queue?tab=published">All published<ArrowRight aria-hidden /></Link></Button></div>
          {tops.length ? (
            <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {tops.map((p, i) => (
                <li key={p.id}>
                  <Link href={`/app/studio/${p.id}`} className="group block overflow-hidden rounded-lg border border-line bg-surface hover:border-line-strong">
                    <span className="relative block">
                      {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
                      <img src={studioArt(p, products.data, 0, undefined, true)} alt="" className="aspect-square w-full object-cover" />
                      <span className={cn("absolute top-2 left-2 grid size-7 place-items-center rounded-full text-xs font-bold", i === 0 ? "bg-brand text-brand-on" : "bg-surface text-ink")}>{i + 1}</span>
                      <span className="absolute top-2 right-2"><PlatformStack ids={p.platforms} /></span>
                    </span>
                    <span className="block p-2.5">
                      <span className="block truncate text-sm font-semibold">{p.title}</span>
                      <span className="mt-1 flex items-center justify-between text-xs"><b className="text-ok-ink">{fmt.percent(p.metrics!.engagementRate)}</b><span className="flex items-center gap-1 text-muted-foreground"><Eye className="size-3.5" aria-hidden />{fmt.compact(p.metrics!.reach)}</span></span>
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          ) : <p className="text-sm text-muted-foreground">No published posts on this platform yet.</p>}
        </section>

        <AudienceCard rows={(base.data.audience ?? []).filter((a) => shown.some((m) => m.id === a.platform))} fmt={fmt} lang={ws.data.languages?.default} />

        <section aria-labelledby="best-h">
          <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
            <div><h2 id="best-h" className="text-[17px] font-semibold">Best time to post</h2><p className="text-sm text-muted-foreground">When your followers are online ({fmt.tzName()})</p></div>
            <Segmented label="Best time platform" size="sm" value={heatPf} onChange={setHeatPf} options={enabled.map((m) => ({ value: m.id, label: <><PlatformIcon id={m.id} />{m.name}</> }))} />
          </div>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <Card pad="lg" className="min-w-0">
              {grid.length ? <Heatmap rows={order.map((d) => grid[d])} rowLabels={order.map(dayName)} hours={hours} hourLabel={hourLabel} label={`When ${registry.manifest(heatPf).name} followers are online, by day and hour`} /> : <p className="text-sm text-muted-foreground">Not enough data yet.</p>}
            </Card>
            <Card pad="lg">
              <div className="mb-3 flex items-center justify-between"><h3 className="font-semibold">Your best slots</h3><ResearchLabel kind={slotsFrom === "own" ? "verified" : "estimated"} /></div>
              {slotsFrom !== "own" && <p className="mb-2 text-xs text-muted-foreground">{slotsFrom === "mixed" ? audienceTexts.bestSlotsMixed : audienceTexts.bestSlotsAudience}</p>}
              <ol className="flex flex-col gap-2">
                {best.map((c, i) => (
                  <li key={`${c.d}-${c.h}`} className="flex items-center gap-3 rounded-md bg-sunken p-2.5">
                    <span className="grid size-7 place-items-center rounded-full bg-surface text-xs font-bold">{i + 1}</span>
                    <span className="min-w-0 flex-1"><b className="block text-sm">{dayName(c.d)} {hourLabel(c.h)}</b><span className="text-xs text-muted-foreground">{registry.manifest(heatPf).name}</span></span>
                    <Badge tone="ok">{i === 0 ? "Best" : "Great"}</Badge>
                  </li>
                ))}
              </ol>
              <p className="mt-3 text-sm text-muted-foreground">The calendar uses these times.</p>
            </Card>
          </div>
        </section>
      </div>

      <Sheet open={why !== null} onOpenChange={(o) => !o && setWhy(null)}>
        <SheetContent side="right" className="w-full gap-0 p-0 data-[side=right]:sm:max-w-[440px]">
          {ins && why !== null && (
            <>
              <SheetHeader className="border-b border-line p-5"><span className="text-xs font-semibold tracking-[.08em] text-brand-text uppercase">Why?</span><SheetTitle className="text-lg">{ins.title}</SheetTitle><SheetDescription className="sr-only">The evidence for this insight and the plan change it made.</SheetDescription></SheetHeader>
              <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-5 text-sm">
                <div className="flex items-center gap-2"><ResearchLabel kind={ins.label} /><span className="text-muted-foreground">{WHY[ins.label]}</span></div>
                <div className="rounded-md bg-sunken p-3.5"><b>Evidence</b><p className="mt-1">{ins.evidence}</p></div>
                <Explanation e={ins.explanation} />
                <Alert tone={ins.undone ? "info" : "ai"} icon={ins.undone ? <Undo2 /> : <Sparkles />}><b>{ins.undone ? "Undone:" : "Plan change:"}</b> {ins.change}</Alert>
              </div>
              <SheetFooter className="flex-row justify-end gap-2 border-t border-line p-4">
                <Button variant={ins.undone ? "ink" : "ghost"} loading={undo.isPending} onClick={() => undo.mutate({ i: why, undone: !ins.undone })}><Undo2 aria-hidden />{ins.undone ? "Bring it back" : "Undo this change"}</Button>
                <Button variant="ink" asChild><Link href="/app/calendar">See plan changes</Link></Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function kpiValue(k: Kpi, fmt: RegionFmt) {
  if (k.unit === "percent") return fmt.percent(k.value);
  if (k.unit === "signed") return `${k.value >= 0 ? "+" : "−"}${fmt.number(Math.abs(k.value))}`;
  return k.value >= 10000 ? fmt.compact(k.value) : fmt.number(k.value);
}
function kpiDelta(k: Kpi, fmt: RegionFmt) {
  const sign = k.delta.value >= 0 ? "+" : "−";
  const v = Math.abs(k.delta.value);
  return k.delta.unit === "percent" ? `${sign}${fmt.percent(v, 0)}` : k.delta.unit === "points" ? `${sign}${fmt.number(v)} pts` : `${sign}${fmt.number(v)}`;
}

function Spark({ values, up }: { values: number[]; up: boolean }) {
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const pts = values.map((v, i) => `${(i / Math.max(1, values.length - 1)) * 100},${30 - ((v - min) / span) * 26 - 2}`).join(" ");
  return (
    <svg viewBox="0 0 100 32" preserveAspectRatio="none" className="h-8 w-full" aria-hidden>
      <polyline points={pts} fill="none" stroke={up ? "var(--brand)" : "var(--muted-text)"} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
