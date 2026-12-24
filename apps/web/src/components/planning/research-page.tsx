"use client";
/* Research (wireframe 07): top opportunity with idea chips, this week's findings with Why? and Use in plan, Run again.
   (A4) Run again starts the research agent as a job right away while the steps play; the Why? drawer lists the
   sources code could read back (link, title, date, quote) and what the label is based on; a simple-version report
   says why the AI didn't write it. (R1) Platform signals: what the business's own browser read on the platforms.
   (R3) Each finding says where it came from ("From your browser", "From the web", your results, the holiday calendar),
   and the trend check card shows the twice-weekly check: its last result (an extra post waiting in Approvals, or why
   none), the next check and "Check now". */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CalendarCheck, CalendarPlus, Check, CircleHelp, CloudOff, Link2, Megaphone, Plus, RefreshCw, RotateCw, Telescope, TrendingUp } from "lucide-react";
import { cn } from "cn";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ResearchLabel } from "@/components/post/status-badge";
import { AiSteps, useSteps } from "@/components/ui/ai-steps";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/misc";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { HexLoader } from "@/components/ui/states";
import { api } from "@/lib/api";
import { qk, useCampaigns, useCan, useRegionFmt, useResearch } from "@/lib/api/hooks";
import { GuardedButton, useWriteGuard } from "@/components/billing/write-guard";
import { useKind } from "@/lib/kind";
import { useMediaQuery } from "@/lib/use-media";
import { howSure, ORIGIN_TEXT, originsOf, researchFallbackText, researchRunToast } from "@contentbee/shared/rules/research";
import { trendCheckTexts } from "@contentbee/shared/rules/trend-check";
import type { ResearchCheck, ResearchReport, ResearchSource } from "@contentbee/shared/types";
import { formatWord, trendTexts } from "@contentbee/shared/rules/trends";
import { PlatformIcon } from "@/components/platform/platform-icon";

/** (A4 fix) What code saw when it opened a web source itself. */
const CHECKED: Record<ResearchCheck, string> = {
  found: "We found these words on the page.",
  not_found: "We opened the page but couldn’t find the quoted words on it.",
  unreachable: "We couldn’t open the page to check it.",
  not_checked: "We didn’t open this page to check it.",
};

export function ResearchPage() {
  const research = useResearch();
  const campaigns = useCampaigns();
  const kind = useKind();
  const fmt = useRegionFmt();
  const qc = useQueryClient();
  const router = useRouter();
  const [running, setRunning] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  const [flash, setFlash] = useState(false);
  const r = research.data;

  const runSteps = useMemo(() => {
    const country = fmt ? fmt.region.country : "your region";
    // (A4 fix) The first step says only that the run started: when the AI is off the answer comes back at once and no
    // "reading trends" step is shown for work that never happened.
    return ["Starting this week’s research", `Reading trends in ${country}`, "Looking for similar businesses", "Reading your results", "Writing findings"];
  }, [fmt]);
  const step = useSteps(runSteps.length, 900, running);

  // The run starts right away (a job on the server) while the steps play. An AI report shows once the steps are done;
  // a run that didn't write one (AI off, budget, failure) shows at once and says so.
  const run = useMutation({
    mutationFn: async () => {
      const t0 = Date.now();
      const data = await api.research.run();
      const left = runSteps.length * 900 - (Date.now() - t0);
      if (!data.fallback && left > 0) await new Promise((ok) => setTimeout(ok, left));
      return data;
    },
    onSuccess: (data) => {
      const before = qc.getQueryData<ResearchReport>(qk.research);
      const t = researchRunToast(before ?? null, data);
      qc.setQueryData(qk.research, data);
      setFlash(t.changed > 0);
      toast(t.text, { icon: <Telescope className="size-4" /> });
    },
    onError: (e) => toast.error(e.message),
    onSettled: () => setRunning(false),
  });
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(false), 1300);
    return () => clearTimeout(t);
  }, [flash]);

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: qk.research });
    void qc.invalidateQueries({ queryKey: ["posts"] });
  };
  const toggleFinding = useMutation({
    mutationFn: api.research.toggleFinding,
    onSuccess: (on) => { invalidate(); toast(on ? "Added to next week’s plan" : "Removed from the plan", { icon: <CalendarPlus className="size-4" /> }); },
    onError: (e) => toast.error(e.message),
  });
  const toggleIdea = useMutation({
    mutationFn: api.research.toggleIdea,
    onSuccess: (on, idea) => { invalidate(); toast(on ? `Added “${idea}” to the plan` : `Removed “${idea}” from the plan`, { icon: <CalendarPlus className="size-4" /> }); },
    onError: (e) => toast.error(e.message),
  });
  const addTop = useMutation({
    mutationFn: api.research.addTopIdeas,
    onSuccess: (n) => {
      invalidate();
      toast(n ? `${n} ${n === 1 ? "post" : "posts"} added to the plan` : "These ideas are already in the plan", {
        icon: <CalendarPlus className="size-4" />,
        action: { label: "See calendar", onClick: () => router.push("/app/calendar") },
      });
    },
    onError: (e) => toast.error(e.message),
  });

  // (B11a fix 2) read-only: Run again and everything that changes the plan look off and say why
  const { block, guard } = useWriteGuard();
  const start = () => {
    setRunning(true);
    run.mutate();
  };
  const pickIdea = guard((idea: string) => toggleIdea.mutate(idea));
  const inPlan = (key: string) => !!r?.inPlan?.[key];
  const event = r?.events.find((e) => e.campaignId) ?? r?.events[0];
  const eventCampaign = event?.campaignId ? campaigns.data?.find((c) => c.id === event.campaignId) : undefined;
  // opening the campaign only looks; creating one is a change
  const CampaignButton = eventCampaign ? Button : GuardedButton;
  const mult = r?.top.title.match(/([\d.]+)×/)?.[1];
  // (A6 fix) A fresh workspace has no report yet: no week number and no "Updated" time.
  const hasReport = !!r && (r.week > 0 || r.findings.length > 0);
  const every = fmt ? `runs every ${fmt.weekday(firstWeekday(fmt.today, fmt.region.weekStart), "long")}` : "";

  return (
    <div className="animate-[page-in_var(--d-slow)_var(--ease-enter)]">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="type-eyebrow">
            Research{r && hasReport ? ` · week ${r.week}` : ""}{fmt ? ` · ${fmt.region.country}` : ""}
          </div>
          <h1 className={cn("type-page-title mt-1", !kind.known && "invisible")}>{kind.words.research.title}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{r && fmt ? (hasReport ? `Updated ${ago(r.updatedAt, fmt.nowWall)} · ${every}` : `No report yet · ${every}`) : " "}</p>
        </div>
        <GuardedButton variant="ink" onClick={start} disabled={running || research.isPending} loading={running}>
          {!running && <RefreshCw aria-hidden />}
          {running ? "Running…" : "Run again"}
        </GuardedButton>
      </div>

      {running && (
        <section className="mb-6 grid animate-in gap-5 rounded-xl border border-line bg-surface p-6 shadow-sm duration-300 fade-in slide-in-from-top-2 md:grid-cols-[auto_1fr_240px] md:items-center" aria-label="Running research">
          <HexLoader label="Running research" />
          <div>
            <h2 className="type-section-title">Running this week&apos;s research…</h2>
            <AiSteps steps={runSteps} current={step} className="mt-2" />
          </div>
          <div>
            <div className="mb-2 flex justify-between text-xs text-muted-foreground"><span>Usually under a minute</span><span className="tabular-nums">{Math.round((step / runSteps.length) * 100)}%</span></div>
            <div className="h-1.5 overflow-hidden rounded-full bg-sunken"><span className="block h-full rounded-full bg-(image:--dawn) transition-[width] duration-700" style={{ width: `${Math.max(4, (step / runSteps.length) * 100)}%` }} /></div>
          </div>
        </section>
      )}

      {research.isError ? (
        <section role="alert" className="flex flex-col items-start gap-2 rounded-xl border border-line bg-surface p-6 shadow-sm">
          <span className="grid size-12 place-items-center rounded-[14px] bg-danger-tint text-danger-ink"><CloudOff aria-hidden /></span>
          <h2 className="type-section-title">This week&apos;s research couldn&apos;t load</h2>
          <p className="max-w-[420px] text-sm text-muted-foreground">Your plan still uses last week&apos;s research. We&apos;ll retry in 1 hour.</p>
          <Button variant="ink" className="mt-2" onClick={() => void research.refetch()}><RotateCw aria-hidden />Try again now</Button>
        </section>
      ) : research.isPending || !r ? (
        <div aria-busy="true" aria-label="Loading research" className="flex flex-col gap-6">
          <Skeleton className="h-[280px] rounded-xl" />
          <Skeleton className="h-[360px] rounded-xl" />
        </div>
      ) : !r.findings.length ? (
        <section className="flex flex-col items-center gap-2 rounded-xl border border-line bg-surface px-6 py-14 text-center shadow-sm">
          <svg className="mb-2 h-20 w-24" viewBox="0 0 96 80" aria-hidden><path d="M48 8l20 11.5v23L48 54 28 42.5v-23z" fill="var(--brand-tint-2)" stroke="var(--brand)" strokeWidth="2" /><circle cx="46" cy="29" r="8" fill="none" stroke="var(--ink-2)" strokeWidth="2" /><path d="M52 35l6 6" stroke="var(--ink-2)" strokeWidth="2.4" strokeLinecap="round" /><path d="M24 50l10 6v12l-10 6-10-6V56z" fill="var(--sunken)" stroke="var(--line-strong)" strokeWidth="2" /><path d="M72 50l10 6v12l-10 6-10-6V56z" fill="var(--sunken)" stroke="var(--line-strong)" strokeWidth="2" /></svg>
          <h2 className="type-section-title">Your first research runs tonight</h2>
          <p className="text-sm text-muted-foreground">{kind.words.research.empty}</p>
          <GuardedButton className="mt-2" onClick={start} disabled={running}><Telescope aria-hidden />Run it now</GuardedButton>
        </section>
      ) : (
        <div className={cn("transition-opacity duration-300", running && "opacity-45")}>
          {r.fallback && (
            <Alert tone="warn" icon={<CloudOff />} className="mb-4" data-testid="research-fallback">
              {r.by === "ai"
                ? r.fallback === "off"
                  ? "The AI is off, so this is still this week’s report."
                  : r.fallback === "cap"
                    ? "The AI budget is used up, so this is still this week’s report."
                    : "The AI couldn’t run the research again just now, so this is still this week’s report. Try Run again later."
                : researchFallbackText(r.fallback, kind.words.many)}
            </Alert>
          )}
          <section className="grid overflow-hidden rounded-xl border border-line bg-surface shadow-sm lg:grid-cols-[1fr_340px]" aria-label="Top opportunity">
            <div className="flex flex-col gap-1 p-6 md:p-7">
              <div className="flex flex-wrap items-center gap-2.5"><span className="type-eyebrow">Top opportunity</span><ResearchLabel kind={r.top.label} /></div>
              <h2 className="mt-1 font-display text-[22px] leading-tight font-bold tracking-[-0.01em] text-balance md:text-[26px]">{r.top.title}</h2>
              <div className="mt-4 text-sm font-semibold">Post ideas</div>
              <ul className="mt-1 flex flex-wrap gap-2" aria-label="Post ideas">
                {r.top.ideas.map((idea) => {
                  const on = inPlan(`idea:${idea}`);
                  return (
                    <li key={idea}>
                      <button
                        type="button"
                        aria-pressed={on}
                        aria-disabled={block ? true : undefined}
                        title={block ?? undefined}
                        onClick={() => pickIdea(idea)}
                        className={cn("inline-flex h-9 items-center gap-2 rounded-full border px-3.5 text-sm font-medium transition-colors duration-(--d-fast)", block && "cursor-not-allowed opacity-45", on ? "border-transparent bg-ok-tint text-ok-ink" : "border-line-strong bg-surface hover:border-ink-2")}
                      >
                        {idea}
                        {on ? <Check className="size-4" aria-hidden /> : <Plus className="size-4" aria-hidden />}
                      </button>
                    </li>
                  );
                })}
              </ul>
              <div className="mt-6 flex flex-wrap gap-2.5">
                <GuardedButton size="lg" onClick={() => addTop.mutate()} loading={addTop.isPending}><CalendarPlus aria-hidden />Add {r.top.ideas.length} posts to the plan</GuardedButton>
                <Button size="lg" variant="ghost" onClick={() => setWhy("top")}><CircleHelp aria-hidden />Why?</Button>
              </div>
            </div>
            {event && fmt && (
              <div className="flex flex-col gap-4 border-line bg-sunken p-6 max-lg:border-t lg:border-l">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm text-muted-foreground">{event.name} · {fmt.date(event.date, { day: "numeric", month: "short" })}</span>
                  <Badge tone={event.tone} dot>Seasonal</Badge>
                </div>
                <div className="flex items-baseline gap-2">
                  <b className="font-display text-[44px] leading-none font-bold tabular-nums">{daysBetweenWall(fmt.today, event.date)}</b>
                  <span className="text-muted-foreground">days to go</span>
                </div>
                {mult && (
                  <div>
                    <div className="flex items-center justify-between text-sm">
                      <span>{event.name} searches in your region</span>
                      <span className="inline-flex items-center gap-1 font-semibold text-ok-ink"><TrendingUp className="size-4" aria-hidden />{mult}×</span>
                    </div>
                    {r.top.trend && <Trend values={r.top.trend} />}
                  </div>
                )}
                <CampaignButton variant="ghost" size="sm" className="self-start" asChild>
                  <Link href={eventCampaign ? `/app/campaigns/${eventCampaign.id}` : `/app/campaigns?new=Holiday&name=${encodeURIComponent(event.name)}`}>
                    <Megaphone aria-hidden />
                    {eventCampaign ? `Open the ${eventCampaign.name} campaign${eventCampaign.status === "draft" ? " (draft)" : ""}` : "Create a campaign for it"}
                  </Link>
                </CampaignButton>
              </div>
            )}
          </section>

          <section className="mt-6 rounded-xl border border-line bg-surface p-5 shadow-sm md:p-6" aria-labelledby="findings-h">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 id="findings-h" className="type-section-title">This week&apos;s findings</h2>
              <span className="text-sm text-muted-foreground">{r.findings.length} this week</span>
            </div>
            <ul className="flex flex-col" aria-label="Findings">
              {r.findings.map((f, i) => {
                const on = inPlan(f.id);
                return (
                  <li
                    key={f.id}
                    className={cn("flex animate-in flex-wrap items-center gap-x-3 gap-y-2 border-b border-line py-3 fill-mode-both duration-500 fade-in slide-in-from-bottom-2 last:border-0", flash && i < 2 && "flash-once rounded-md")}
                    style={{ animationDelay: `${i * 50}ms` }}
                  >
                    <span className="w-[136px] shrink-0"><ResearchLabel kind={f.label} /></span>
                    <span className="min-w-0 flex-1 basis-[220px] text-sm font-semibold">
                      {f.title}
                      {/* (R3) where the finding came from (only what code could read back) */}
                      {originsOf(f.sources, f.label).length > 0 && (
                        <span className="mt-1 flex flex-wrap gap-1.5 font-normal" data-testid="finding-origin">
                          {originsOf(f.sources, f.label).map((o) => <Badge key={o} tone={o === "browser" ? "ai" : "neutral"}>{ORIGIN_TEXT[o]}</Badge>)}
                        </span>
                      )}
                    </span>
                    <span className="flex gap-1.5 max-md:w-full max-md:justify-end">
                      <Button variant="quiet" size="sm" onClick={() => setWhy(f.id)} aria-label={`Why? ${f.title}`}><CircleHelp aria-hidden /><span className="max-md:sr-only">Why?</span></Button>
                      <GuardedButton variant={on ? "ok-ghost" : "ghost"} size="sm" aria-pressed={on} onClick={() => toggleFinding.mutate(f.id)} aria-label={`${on ? "In plan" : "Use in plan"}: ${f.title}`}>
                        {on ? <><Check aria-hidden />In plan</> : <><CalendarPlus aria-hidden />Use in plan</>}
                      </GuardedButton>
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>

          {r.competitors.some((c) => c.url) && (
            <section className="mt-6 rounded-xl border border-line bg-surface p-5 shadow-sm md:p-6" aria-labelledby="competitors-h">
              <div className="mb-1 flex items-center justify-between gap-2">
                <h2 id="competitors-h" className="type-section-title">Similar businesses</h2>
                <ResearchLabel kind="estimated" />
              </div>
              <p className="mb-3 text-sm text-muted-foreground">From their public pages only.</p>
              <ul className="flex flex-col" aria-label="Competitor notes">
                {r.competitors.filter((c) => c.url).map((c) => (
                  <li key={c.url} className="flex flex-col gap-0.5 border-b border-line py-3 text-sm last:border-0">
                    <span><b>{c.name}</b> <a href={c.url} target="_blank" rel="noopener noreferrer nofollow" className="text-brand-text hover:underline">{c.handle}</a></span>
                    <span className="text-muted-foreground">{[c.formats, c.themes, c.postsPerWeek ? `about ${c.postsPerWeek} posts a week` : ""].filter(Boolean).join(" · ")}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <TrendCheckCard report={r} fmt={fmt} />
          <PlatformSignals report={r} fmt={fmt} />
        </div>
      )}

      <WhySheet id={why} report={r} mult={mult} fmtDate={(d) => (fmt ? fmt.date(d.slice(0, 10), { day: "numeric", month: "short", year: "numeric" }) : d)} eventCampaignName={eventCampaign ? `${eventCampaign.name}` : null} onClose={() => setWhy(null)} onUse={(id) => toggleFinding.mutate(id)} />
    </div>
  );
}

/** (R3) The twice-weekly trend check: the last result (an extra post for approval, or why none), the next check and
 *  "Check now" (a window already checked answers with its result: never a second extra post). */
function TrendCheckCard({ report, fmt }: { report: ResearchReport; fmt: ReturnType<typeof useRegionFmt> }) {
  const qc = useQueryClient();
  const canEdit = useCan("edit");
  const t = trendCheckTexts;
  const c = report.trendCheck;
  const check = useMutation({
    mutationFn: () => api.trends.check(),
    onSuccess: (v) => {
      void qc.invalidateQueries({ queryKey: qk.research });
      void qc.invalidateQueries({ queryKey: ["posts"] });
      toast(v.last?.text ?? t.never, { icon: <TrendingUp className="size-4" /> });
    },
    onError: (e) => toast.error(e.message),
  });
  if (!c || !fmt) return null;
  return (
    <section className="mt-6 rounded-xl border border-line bg-surface p-5 shadow-sm md:p-6" aria-labelledby="trend-check-h" data-testid="trend-check">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h2 id="trend-check-h" className="type-section-title">{t.title}</h2>
        {c.on && canEdit && <GuardedButton size="sm" variant="ghost" onClick={() => check.mutate()} loading={check.isPending}><TrendingUp aria-hidden />{t.checkNow}</GuardedButton>}
      </div>
      <p className="mb-3 text-sm text-muted-foreground">{t.sub}</p>
      {!c.on ? (
        <p className="text-sm text-muted-foreground">{t.off} <Link href="/app/settings?tab=trends" className="text-brand-text underline">{trendTexts().title}</Link></p>
      ) : (
        <div className="flex flex-col gap-1 text-sm">
          <p data-testid="trend-check-last">
            <b>{t.last}:</b> {c.last ? <>{fmt.when(c.last.at)} · {c.last.text}</> : t.never}
            {c.last?.postId && <> <Link href={`/app/approvals?post=${c.last.postId}`} className="text-brand-text underline">{t.open}</Link></>}
          </p>
          {c.next && <p className="text-muted-foreground"><b>{t.next}:</b> {fmt.when(c.next)}</p>}
        </div>
      )}
    </section>
  );
}

/** (R1) What the business's own browser read on the platforms this week: public top posts and their counts per page,
 *  with the date of the read. Estimates, never a promise of reach. */
function PlatformSignals({ report, fmt }: { report: ResearchReport; fmt: ReturnType<typeof useRegionFmt> }) {
  const t = trendTexts();
  const list = report.signals ?? [];
  if (!fmt) return null;
  return (
    <section className="mt-6 rounded-xl border border-line bg-surface p-5 shadow-sm md:p-6" aria-labelledby="signals-h">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h2 id="signals-h" className="type-section-title">{t.signalsTitle}</h2>
        <ResearchLabel kind="estimated" />
      </div>
      <p className="mb-3 text-sm text-muted-foreground">{t.signalsSub}</p>
      {list.length ? (
        <ul className="flex flex-col" aria-label={t.signalsTitle}>
          {list.map((g) => (
            <li key={`${g.platform}:${g.kind}:${g.target}`} className="flex flex-col gap-0.5 border-b border-line py-3 text-sm last:border-0">
              <span className="flex flex-wrap items-center gap-2">
                <PlatformIcon id={g.platform} />
                {g.url ? <a href={g.url} target="_blank" rel="noopener noreferrer nofollow" className="font-semibold text-brand-text hover:underline">{g.title}</a> : <b>{g.title}</b>}
                <Badge tone="neutral">{t.fromBrowser}</Badge>
                <span className="text-xs text-muted-foreground">{fmt.date(g.readAt, { day: "numeric", month: "short" })}</span>
              </span>
              <span className="text-muted-foreground">
                {[
                  `${g.posts} top ${g.posts === 1 ? "post" : "posts"}: ${g.formats.map((f) => `${f.count} ${formatWord(f.format, f.count)}`).join(", ")}`,
                  g.medianLikes !== null ? `typically ${fmt.compact(g.medianLikes)} likes` : "",
                  g.medianViews !== null ? `${fmt.compact(g.medianViews)} views` : "",
                ].filter(Boolean).join(" · ")}
              </span>
              {g.hooks.length > 0 && <span className="text-xs text-muted-foreground">Opening lines: {g.hooks.map((h) => `“${h}”`).join(" · ")}</span>}
              {g.sounds.length > 0 && <span className="text-xs text-muted-foreground">Sounds: {g.sounds.join(" · ")}</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{t.noSignals} <Link href="/app/settings?tab=trends" className="text-brand-text underline">{trendTexts().title}</Link></p>
      )}
    </section>
  );
}

function WhySheet({ id, report, mult, fmtDate, eventCampaignName, onClose, onUse }: { id: string | null; report?: ResearchReport; mult?: string; fmtDate: (d: string) => string; eventCampaignName: string | null; onClose: () => void; onUse: (id: string) => void }) {
  const wide = useMediaQuery("(min-width: 761px)");
  const f = id && id !== "top" ? report?.findings.find((x) => x.id === id) : null;
  const top = id === "top" ? report?.top : null;
  const label = f?.label ?? top?.label ?? "ai";
  // (A4) Reports from the research agent carry checked sources and a basis; older ones a one-line source.
  // (A5 fix) An AI suggestion shows no source as backing it (older reports may still carry one).
  const raw: ResearchSource[] | undefined = f ? f.sources : top ? top.sources : undefined;
  const checked = label === "ai" && raw ? [] : raw;
  const basis = f?.basis ?? top?.basis ?? "";
  const title = f?.title ?? (top ? (checked ? top.title : `Searches are up${mult ? ` ${mult}×` : ""}`) : "");
  const body = f?.detail ?? (top ? (checked ? top.ideas.length ? `Post ideas: ${top.ideas.join(", ")}.` : "" : `${top.title} We compared this week with the 8 weeks before.`) : "");
  const sources = label === "ai" ? [] : (f ? [f.source] : top ? [top.source] : []).filter(Boolean);
  const used = f ? !!report?.inPlan?.[f.id] : false;
  const change = top
    ? eventCampaignName ? `Your campaign “${eventCampaignName}” already uses this. Adding the ideas puts posts in the coming days.` : "Adding the ideas puts posts in the coming days."
    : used ? "Already used in next week’s plan." : "Not in your plan yet. “Use in plan” lets the AI draft posts from it tonight.";
  const trend = top?.trend?.slice(-4) ?? [];
  const max = Math.max(1, ...trend);
  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side={wide ? "right" : "bottom"} className="w-full gap-0 p-0 data-[side=right]:w-[min(460px,100vw)] data-[side=right]:sm:max-w-[460px]">
        <SheetHeader className="border-b border-line px-5 py-4">
          <span className="type-eyebrow">Why?</span>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription className="sr-only">Where this finding comes from and how sure we are</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-5">
          <div><ResearchLabel kind={label} /></div>
          <p className="text-sm">{body}</p>
          {trend.length > 0 && (
            <div className="rounded-md bg-sunken p-4">
              <div className="mb-3 flex justify-between text-xs text-muted-foreground"><span>Search interest, last 4 weeks</span>{mult && <span className="inline-flex items-center gap-1 font-semibold text-ok-ink"><TrendingUp className="size-3.5" aria-hidden />{mult}×</span>}</div>
              <ul className="flex flex-col gap-2" aria-label="Search interest by week">
                {trend.map((v, i) => (
                  <li key={i} className="grid grid-cols-[72px_1fr_28px] items-center gap-2 text-xs">
                    <span className="text-muted-foreground">{["3 wk ago", "2 wk ago", "Last wk", "This wk"][i]}</span>
                    <span className="h-2 overflow-hidden rounded-full bg-surface"><span className="block h-full rounded-full bg-ok" style={{ width: `${(v / max) * 100}%` }} /></span>
                    <span className="text-right tabular-nums">{v}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="rounded-md bg-sunken p-4 text-sm"><b>How sure are we?</b><p className="mt-1 text-muted-foreground">{howSure(label, checked)}</p>{basis && <p className="mt-1" data-testid="research-basis">{basis}</p>}</div>
          <div>
            <div className="mb-2 text-sm font-semibold">Sources</div>
            {checked ? (
              checked.length ? (
                <ul className="flex flex-col gap-3" aria-label="Sources">
                  {checked.map((s, i) => (
                    <li key={`${s.url ?? s.title}-${i}`} className="flex items-start gap-2.5 text-sm">
                      <Link2 className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="min-w-0">
                        {s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer nofollow" className="font-semibold break-words text-brand-text hover:underline">{s.title}</a> : <b>{s.title}</b>}
                        <span className="block text-xs text-muted-foreground">{[s.url ? hostOf(s.url) : "", s.date ? fmtDate(s.date) : s.kind === "web" ? "Date not given" : ""].filter(Boolean).join(" · ")}</span>
                        {s.quote && <q className="mt-1 block text-xs text-muted-foreground italic">{s.quote}</q>}
                        {s.kind === "web" && s.check && <span className="mt-1 block text-xs text-muted-foreground" data-testid="source-check">{CHECKED[s.check]}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No source: this is the AI&apos;s idea.</p>
              )
            ) : (
              <ul className="flex flex-col gap-2">
                {sources.map((s) => (
                  <li key={s} className="flex items-start gap-2.5 text-sm"><Link2 className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden /><span><b>{s.split(/[·,]/)[0].trim()}</b><span className="block text-xs text-muted-foreground">{s}</span></span></li>
                ))}
              </ul>
            )}
          </div>
          <Alert tone="brand" icon={<CalendarCheck />}><b>What this means for your plan:</b> {change}</Alert>
        </div>
        <SheetFooter className="flex-row justify-end gap-2 border-t border-line px-5 py-3.5">
          <Button variant="ghost" onClick={onClose}>Close</Button>
          {f && (
            <GuardedButton onClick={() => { onUse(f.id); onClose(); }}>
              {used ? <><Check aria-hidden />Remove from plan</> : <><CalendarPlus aria-hidden />Use in plan</>}
            </GuardedButton>
          )}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

function Trend({ values }: { values: number[] }) {
  const min = Math.min(...values), max = Math.max(...values);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 300},${52 - ((v - min) / (max - min || 1)) * 46}`).join(" ");
  return (
    <svg viewBox="0 0 300 56" preserveAspectRatio="none" className="mt-2 h-14 w-full overflow-visible" aria-hidden>
      <polyline points={`0,56 ${pts} 300,56`} fill="color-mix(in srgb, var(--ok) 14%, transparent)" stroke="none" />
      <polyline points={pts} fill="none" stroke="var(--ok)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
const wallMs = (w: string) => Date.parse(`${w.length === 10 ? `${w}T00:00` : w}:00Z`);
const daysBetweenWall = (from: string, to: string) => Math.round((wallMs(to.slice(0, 10)) - wallMs(from.slice(0, 10))) / 864e5);
function ago(then: string, now: string): string {
  const mins = Math.max(0, Math.round((wallMs(now) - wallMs(then)) / 6e4));
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}
function firstWeekday(today: string, weekStart: "monday" | "sunday" | "saturday"): string {
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay();
  const first = { sunday: 0, monday: 1, saturday: 6 }[weekStart];
  return new Date(wallMs(today) - ((dow - first + 7) % 7) * 864e5).toISOString().slice(0, 10);
}
