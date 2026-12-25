"use client";
/* Publishing queue (wireframe 16): summary tiles, then Upcoming / Publishing / Published / Failed with a platform
   filter. Publishing rows run the six steps per platform; failed posts show what happened, the attempts and Retry. */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, BarChart3, Bookmark, CalendarClock, CalendarDays, CheckCircle2, ExternalLink, Eye, Heart, Image as ImageIcon, ImagePlus, Inbox, Link2, Link2Off, MessageCircle, PenLine, RotateCw, Send, Workflow, X } from "lucide-react";
import { cn } from "cn";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { PlatformIcon, PlatformStack } from "@/components/platform/platform-icon";
import { StatusBadge } from "@/components/post/status-badge";
import { studioArt } from "@/components/studio/post-editor";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Alert, Chip } from "@/components/ui/misc";
import { PublishTracker } from "@/components/ui/score-ring";
import { MissedChoices, missedOf } from "@/components/publish/missed-choices";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { useCampaigns, useJobs, usePosts, useProducts, useRegionFmt, useWorkPlatforms, useWorkspace } from "@/lib/api/hooks";
import { imageEngineOn, needOf } from "@/lib/own-photo";
import { needAction } from "@contentbee/shared/rules/own-photo";
import { failedJobsOf, platformOutcome } from "@contentbee/shared/rules/publishing";
import { addDays, type RegionFmt, inSentence } from "@contentbee/shared/rules/region";
import type { ContentItem, Product, PublishJob } from "@contentbee/shared/types";
import { registry } from "@contentbee/shared/platforms/registry";
import { FORMAT_LABEL, type PlatformId } from "@contentbee/shared/platforms/types";

type Tab = "upcoming" | "publishing" | "published" | "failed";
const TABS: Array<[Tab, string]> = [["upcoming", "Upcoming"], ["publishing", "Publishing"], ["published", "Published"], ["failed", "Failed"]];
const STEPS = 6;
const names = (ids: PlatformId[]) => new Intl.ListFormat("en", { type: "conjunction" }).format(ids.map((id) => registry.manifest(id).name));

export function QueuePage() {
  const qc = useQueryClient();
  const posts = usePosts({});
  const jobs = useJobs();
  const ws = useWorkspace();
  const products = useProducts();
  const campaigns = useCampaigns();
  const fmt = useRegionFmt();
  const [tab, setTab] = useState<Tab>("upcoming");
  const [pf, setPf] = useState<PlatformId | "">("");
  const [move, setMove] = useState<ContentItem | null>(null);
  const refresh = () => { void qc.invalidateQueries({ queryKey: ["posts"] }); void qc.invalidateQueries({ queryKey: ["jobs"] }); void qc.invalidateQueries({ queryKey: ["audit"] }); };

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the tab from the URL after hydration
    if (t && TABS.some(([id]) => id === t)) setTab(t as Tab);
  }, []);
  const go = (t: Tab) => { setTab(t); window.history.replaceState(null, "", `?tab=${t}`); };

  const start = useMutation({
    mutationFn: (id: string) => api.publishing.start(id),
    onSuccess: (p) => { markPublishing(qc, p.id); refresh(); go("publishing"); toast(`Publishing “${p.title}” now`, { icon: <Send className="size-4" /> }); },
    onError: (e) => toast.error(e.message),
  });

  const all = posts.data ?? [];
  const platforms = useWorkPlatforms({ seen: all.flatMap((p) => p.platforms) });
  useServerOutcomes(all, refresh);
  const byPf = (p: ContentItem) => !pf || p.platforms.includes(pf);
  const upcoming = all.filter((p) => ["scheduled", "approved"].includes(p.status)).sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
  const publishing = all.filter((p) => p.status === "publishing");
  const weekAgo = fmt ? addDays(fmt.today, -7) : "";
  const published = all.filter((p) => p.status === "published").sort((a, b) => b.scheduledAt.localeCompare(a.scheduledAt));
  const failed = all.filter((p) => p.status === "failed" || p.status === "reconnect");
  const lists = { upcoming, publishing, published, failed };
  const counts = { upcoming: upcoming.length, publishing: publishing.length, published: published.length, failed: failed.length };
  const hold = failed.find((p) => p.status === "reconnect");
  const next = upcoming.find((p) => fmt && p.scheduledAt >= fmt.nowWall);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-xs font-semibold tracking-[.08em] text-brand-text uppercase">Publish</div>
          <h1 className="mt-1 font-heading text-[30px] leading-tight font-semibold tracking-tight max-md:text-2xl">Publishing queue</h1>
          <p className="mt-1 text-muted-foreground">Scheduled, live and published posts. Times in {fmt ? fmt.tzName() : "your time zone"}.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" asChild><Link href="/app/accounts"><Link2 aria-hidden />Accounts</Link></Button>
          <Button variant="ghost" asChild><Link href="/app/calendar"><CalendarDays aria-hidden />Calendar</Link></Button>
        </div>
      </div>

      {posts.isError || jobs.isError ? (
        <Card pad="lg"><ErrorState title="We couldn't load the queue" body="Scheduled posts still go out on time." onRetry={() => { void posts.refetch(); void jobs.refetch(); }} /></Card>
      ) : !posts.data || !jobs.data || !fmt || !ws.data || !products.data ? (
        <div role="status" aria-busy="true" aria-label="Loading the queue" className="flex flex-col gap-4"><div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-28" />)}</div><Skeleton className="h-96" /></div>
      ) : !upcoming.length && !publishing.length && !published.length && !failed.length ? (
        <Card pad="lg"><EmptyState title="Nothing in the queue yet" body="Approved posts show up here with their time." action={<div className="flex flex-wrap justify-center gap-2"><Button asChild><Link href="/app/approvals"><Inbox aria-hidden />Go to approvals</Link></Button><Button variant="ghost" asChild><Link href="/app/calendar">Open calendar</Link></Button></div>} /></Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat onClick={() => go("publishing")} icon={<Send />} tone="bg-info-tint text-info-ink" corner={counts.publishing ? <Badge tone="info" dot className="publishing-stripe">Live</Badge> : null} big={String(counts.publishing)} label="Publishing now" />
            <Stat onClick={() => go("upcoming")} icon={<CalendarClock />} tone="bg-brand-tint-2 text-brand-text" corner={<span className="text-xs text-muted-foreground">{counts.upcoming} queued</span>} big={next ? fmt.when(next.scheduledAt) : "Nothing yet"} small={next ? `Next: ${next.title}` : "Approve posts to fill the queue"} label="" />
            <Stat onClick={() => go("published")} icon={<CheckCircle2 />} tone="bg-ok-tint text-ok-ink" corner={<span className="text-xs text-muted-foreground">last 7 days</span>} big={String(published.filter((p) => p.scheduledAt >= weekAgo).length)} label="Published" />
            <Stat onClick={() => go("failed")} icon={<AlertTriangle />} tone="bg-danger-tint text-danger-ink" corner={counts.failed ? <span className="text-xs font-semibold text-danger-ink">Needs you</span> : null} big={String(counts.failed)} label="Failed or on hold" danger={counts.failed > 0} />
          </div>

          <Card pad="none" className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 pt-2">
              <div role="tablist" aria-label="Queue" className="-mb-px flex overflow-x-auto [scrollbar-width:none]">
                {TABS.map(([id, label]) => (
                  <button key={id} type="button" role="tab" id={`tab-${id}`} aria-selected={tab === id} aria-controls="queue-panel" onClick={() => go(id)}
                    className={cn("flex h-11 shrink-0 items-center gap-1.5 border-b-2 px-3 text-sm font-semibold", tab === id ? "border-ink text-ink" : "border-transparent text-muted-foreground hover:text-ink")}>
                    {label}<span className={cn("rounded-full px-1.5 text-[11px] tabular-nums", id === "failed" && counts.failed ? "bg-danger-tint text-danger-ink" : "bg-sunken text-ink-2")}>{counts[id]}</span>
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-1.5 pb-2" role="group" aria-label="Platform">
                <Chip selected={!pf} onClick={() => setPf("")}>All</Chip>
                {platforms.map((m) => <Chip key={m.id} selected={pf === m.id} onClick={() => setPf(pf === m.id ? "" : m.id)}><PlatformIcon id={m.id} />{m.name}</Chip>)}
              </div>
            </div>
            <div id="queue-panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
              {tab === "upcoming" && hold && (
                <Alert tone="warn" icon={<Link2Off />} className="mx-4 mt-4" action={<Button size="sm" variant="ghost" onClick={() => go("failed")}>See why</Button>}><b>“{hold.title}” is on hold.</b> {hold.failReason}</Alert>
              )}
              {lists[tab].filter(byPf).length === 0 ? (
                <div className="px-4 py-12 text-center">
                  <h3 className="font-semibold">{pf ? "Nothing here for this platform" : tab === "publishing" ? "Nothing publishing right now" : tab === "failed" ? "No failed posts 🎉" : tab === "published" ? "Nothing published yet" : "Nothing scheduled"}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{pf ? "Try another platform or All." : tab === "publishing" && next ? `Next post: ${inSentence(fmt.when(next.scheduledAt))}.` : tab === "failed" ? "Everything went out as planned." : ""}</p>
                </div>
              ) : tab === "failed" ? (
                <div className="flex flex-col gap-4 p-4">{failed.filter(byPf).map((p) => <FailCard key={p.id} p={p} jobs={jobs.data!.filter((j) => j.postId === p.id)} fmt={fmt} products={products.data!} onMove={() => setMove(p)} onDone={refresh} />)}</div>
              ) : tab === "publishing" ? (
                <ul>{publishing.filter(byPf).map((p) => <LiveRow key={p.id} p={p} jobs={jobs.data!.filter((j) => j.postId === p.id)} fmt={fmt} products={products.data!} onDone={refresh} />)}</ul>
              ) : (
                <ul>
                  {groupByDay(lists[tab].filter(byPf)).map(([day, items]) => (
                    <li key={day}>
                      <div className="sticky top-0 z-[1] border-b border-line bg-sunken/80 px-4 py-1.5 text-xs font-semibold text-ink-2 backdrop-blur">{dayLabel(day, fmt)}</div>
                      <ul>
                        {items.map((p) => (
                          <Row key={p.id} p={p} fmt={fmt} products={products.data!} campaign={campaigns.data?.find((c) => c.id === p.campaignId)?.name}
                            badge={tab === "upcoming" ? (p.status === "approved" ? <Badge tone="teal" dot>Approved</Badge> : <Badge tone="info" dot>Scheduled</Badge>) : <StatusBadge status="published" />}
                            extra={tab === "upcoming" ? <>
                              {p.platforms.some((id) => ws.data!.modes[id] === "autopilot") && <span className="flex items-center gap-1 text-ai-ink"><Workflow className="size-3.5" aria-hidden />Autopilot</span>}
                              {/* (I1) an upcoming post still missing the owner's photo or video: add it before its time */}
                              {needOf(p, ws.data) && <Link href={`/app/studio/${p.id}`} className="flex items-center gap-1 font-semibold text-warn-ink hover:underline" data-testid="need-link"><ImagePlus className="size-3.5" aria-hidden />{needAction(needOf(p, ws.data)!)}</Link>}
                            </> : null}
                            below={tab === "published" ? <Published p={p} jobs={jobs.data!.filter((j) => j.postId === p.id)} fmt={fmt} /> : null}
                            actions={tab === "upcoming" ? (
                              <>
                                <Button size="sm" variant="ghost" onClick={() => start.mutate(p.id)} loading={start.isPending && start.variables === p.id}><Send aria-hidden /><span className="max-sm:sr-only">Publish now</span></Button>
                                <Button size="icon-sm" variant="quiet" asChild><Link href={`/app/studio/${p.id}`} aria-label={`Edit ${p.title}`}><PenLine aria-hidden /></Link></Button>
                              </>
                            ) : <Button size="sm" variant="quiet" asChild><Link href="/app/analytics"><BarChart3 aria-hidden /><span className="max-sm:sr-only">Results</span></Link></Button>} />
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Card>
        </>
      )}
      {move && fmt && <MoveDialog p={move} fmt={fmt} onClose={() => setMove(null)} onDone={refresh} />}
    </div>
  );
}

function groupByDay(list: ContentItem[]) {
  const out: Array<[string, ContentItem[]]> = [];
  for (const p of list) {
    const d = p.scheduledAt.slice(0, 10);
    if (out.at(-1)?.[0] !== d) out.push([d, []]);
    out.at(-1)![1].push(p);
  }
  return out;
}
function dayLabel(d: string, fmt: RegionFmt) {
  const day = fmt.date(d, { weekday: "short", day: "numeric", month: "short" });
  return d === fmt.today ? `Today · ${day}` : d === addDays(fmt.today, 1) ? `Tomorrow · ${day}` : d === addDays(fmt.today, -1) ? `Yesterday · ${day}` : day;
}

function Stat({ icon, tone, corner, big, small, label, onClick, danger }: { icon: React.ReactNode; tone: string; corner: React.ReactNode; big: string; small?: string; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button type="button" onClick={onClick} className={cn("flex flex-col gap-3 rounded-lg border border-line bg-surface p-4 text-left shadow-xs transition-colors hover:border-line-strong", danger && "border-[color-mix(in_srgb,var(--danger)_30%,var(--line))]")}>
      <span className="flex items-center justify-between"><span className={cn("grid size-9 place-items-center rounded-md [&_svg]:size-[18px]", tone)} aria-hidden>{icon}</span>{corner}</span>
      <span><span className={cn("block font-heading font-semibold tabular-nums", big.length > 4 ? "text-lg leading-tight" : "text-[28px] leading-none")}>{big}</span><span className="mt-1 block truncate text-sm text-muted-foreground">{small ?? label}</span></span>
    </button>
  );
}

function Row({ p, fmt, products, campaign, badge, extra, below, actions }: { p: ContentItem; fmt: RegionFmt; products: Product[]; campaign?: string; badge: React.ReactNode; extra?: React.ReactNode; below?: React.ReactNode; actions: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3 border-b border-line px-4 py-3 last:border-0 max-sm:flex-wrap">
      <span className="w-12 shrink-0 pt-0.5 text-sm font-semibold tabular-nums">{fmt.time(p.scheduledAt)}</span>
      {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
      <img src={studioArt(p, products, 0, undefined, true)} alt="" className="size-12 shrink-0 rounded-sm object-cover" />
      <div className="min-w-0 flex-1">
        <div className="truncate font-semibold">{p.title}</div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <PlatformStack ids={p.platforms} /><span>{FORMAT_LABEL[p.format]}</span>{campaign && <Badge tone="brand" className="h-5 text-[11px]">{campaign}</Badge>}{extra}
        </div>
        {below}
      </div>
      <div className="flex shrink-0 items-center gap-2 max-sm:ml-[60px]">{badge}{actions}</div>
    </li>
  );
}

function Published({ p, jobs, fmt }: { p: ContentItem; jobs: PublishJob[]; fmt: RegionFmt }) {
  const m = p.metrics;
  return (
    <>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {p.platforms.map((id) => {
          const j = jobs.find((x) => x.platform === id && x.state === "published");
          return j?.url ? (
            <a key={id} href={j.url} target="_blank" rel="noreferrer" className="inline-flex h-7 items-center gap-1.5 rounded-full border border-line px-2.5 text-xs font-semibold hover:border-line-strong"><PlatformIcon id={id} />View on {registry.manifest(id).name}<ExternalLink className="size-3" aria-hidden /></a>
          ) : <span key={id} className="inline-flex h-7 items-center gap-1.5 rounded-full border border-line px-2.5 text-xs text-muted-foreground"><PlatformIcon id={id} />Live on {registry.manifest(id).name}</span>;
        })}
      </div>
      {m && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-2 [&_svg]:size-3.5 [&_svg]:text-muted-foreground">
          <span className="flex items-center gap-1"><Eye aria-hidden /><b>{fmt.number(m.reach)}</b> reach</span>
          <span className="flex items-center gap-1"><Heart aria-hidden /><b>{fmt.number(m.likes)}</b><span className="sr-only">likes</span></span>
          <span className="flex items-center gap-1"><MessageCircle aria-hidden /><b>{fmt.number(m.comments)}</b><span className="sr-only">comments</span></span>
          <span className="flex items-center gap-1"><Bookmark aria-hidden /><b>{fmt.number(m.saves)}</b><span className="sr-only">saves</span></span>
          <span><b>{fmt.percent(m.engagementRate)}</b> engagement</span>
          <span className="text-muted-foreground">first 24 h</span>
        </div>
      )}
    </>
  );
}

/** A live post: each platform job runs its steps; when every job is through, the publish is confirmed. With the mock the
 *  page runs the steps; with the real API the worker does and this row shows where each job is. */
function LiveRow({ p, jobs, fmt, products, onDone }: { p: ContentItem; jobs: PublishJob[]; fmt: RegionFmt; products: Product[]; onDone: () => void }) {
  const server = api.publishing.serverRuns;
  const [tick, setTick] = useState(0);
  const fired = useRef(false);
  const steps = (j: PublishJob) => (server ? (j.state === "published" ? STEPS : j.step) : Math.min(STEPS, j.step + tick));
  const ready = jobs.length > 0 && jobs.every((j) => steps(j) >= STEPS);
  const finish = useMutation({
    mutationFn: () => api.publishing.publishNow(p.id),
    onSuccess: ({ status }) => {
      onDone();
      if (status === "published") toast(`“${p.title}” is live on ${names(p.platforms)}`, { icon: <CheckCircle2 className="size-4" /> });
      else toast.error(`“${p.title}” didn't publish. See Failed.`);
    },
  });
  useEffect(() => {
    if (server) return;
    if (ready) {
      if (!fired.current) { fired.current = true; finish.mutate(); }
      return;
    }
    const t = window.setTimeout(() => setTick((n) => n + 1), 1100);
    return () => window.clearTimeout(t);
  }, [tick, ready, finish, server]);
  const NOTES = ["Checking the account", "Preparing the media", "Uploading", "Processing", "Publishing", "Confirming"];
  return (
    <li className="border-b border-line last:border-0">
      <div className="flex items-start gap-3 px-4 py-3">
        <span className="w-12 shrink-0 pt-0.5 text-sm font-semibold tabular-nums">{fmt.time(p.scheduledAt)}</span>
        {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
        <img src={studioArt(p, products, 0, undefined, true)} alt="" className="size-12 shrink-0 rounded-sm object-cover" />
        <div className="min-w-0 flex-1"><div className="truncate font-semibold">{p.title}</div><div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground"><PlatformStack ids={p.platforms} />{FORMAT_LABEL[p.format]}{jobs[0]?.startedAt && <span>· started {fmt.time(jobs[0].startedAt)}</span>}</div></div>
        <Badge tone={ready ? "ok" : "info"} dot className={cn(!ready && "publishing-stripe")}>{ready ? (finish.isSuccess || server ? "Published" : "Confirming") : "Publishing"}</Badge>
      </div>
      <div className="mx-4 mb-4 flex flex-col gap-3 rounded-md bg-sunken p-3.5">
        {jobs.map((j) => {
          const s = steps(j);
          return (
            <div key={j.id} role="group" aria-label={`${registry.manifest(j.platform).name} progress`}>
              <div className="flex items-center gap-2 text-sm"><PlatformIcon id={j.platform} /><b>{registry.manifest(j.platform).name}</b><span className="flex-1 truncate text-xs text-muted-foreground" aria-live="polite">{s >= STEPS ? "Done" : j.state === "queued" ? (j.attempts.length ? "Waiting to try again" : "Waiting its turn") : j.note && (server || tick === 0) ? j.note : NOTES[s]}</span><span className="text-xs text-muted-foreground tabular-nums">Step {Math.min(STEPS, s + 1)} of {STEPS}</span></div>
              <PublishTracker step={s} state={s >= STEPS ? "published" : "publishing"} className="mt-2" />
            </div>
          );
        })}
        <p className="text-xs text-muted-foreground">Each platform publishes on its own.</p>
      </div>
    </li>
  );
}

function FailCard({ p, jobs, fmt, products, onMove, onDone }: { p: ContentItem; jobs: PublishJob[]; fmt: RegionFmt; products: Product[]; onMove: () => void; onDone: () => void }) {
  const recon = p.status === "reconnect";
  // Every platform that failed is retried; the card names the newest failure's platform (the post's reason is its).
  const failedJobs = failedJobsOf(jobs, recon ? "reconnect" : "failed", p.failReason);
  const job = failedJobs.latest ?? jobs.find((j) => j.state !== "published") ?? jobs[0];
  // (X1 round 9) A browser post we pressed Publish on but couldn't confirm is never retried by "Retry now": the person
  // says "It's there" or "Post again" for it.
  const unsure = failedJobs.all.filter((j) => j.needsCheck);
  // (R0) no browser was online through the waiting time: Post now / next good time / Skip instead of Retry
  const missed = recon ? [] : missedOf(p, jobs);
  const toRetry = (failedJobs.all.length ? failedJobs.all : job ? [job] : []).filter((j) => !j.needsCheck);
  const pid = job?.platform ?? p.platforms[0];
  const name = registry.manifest(pid).name;
  const retryNames = names(toRetry.map((j) => j.platform));
  // Live 2026-12-22: Facebook published, Instagram failed, and the card only said "Failed".
  const outcome = platformOutcome(jobs, (id) => registry.manifest(id as PlatformId).name, (n) => new Intl.ListFormat("en", { type: "conjunction" }).format(n));
  const qc = useQueryClient();
  // (I1) "Smaller image" makes a smaller copy: only while the image engine is on (the owner's photos go as uploaded)
  const engineOn = imageEngineOn(useWorkspace().data);
  const retry = useMutation({
    mutationFn: (smallerImage: boolean) => Promise.all(toRetry.map((j) => api.publishing.retry(j.id, { smallerImage }))),
    onSuccess: (all) => {
      const queued = all.some((res) => res.state === "queued" || res.state === "publishing");
      if (queued) markPublishing(qc, p.id);
      onDone();
      const again = all.find((res) => res.state === "failed" || res.state === "reconnect");
      if (queued) {
        retried.add(p.id);
        toast(`Trying “${p.title}” again on ${retryNames}`, { icon: <RotateCw className="size-4" /> });
      } else if (all.every((res) => res.state === "published")) toast(`“${p.title}” is live on ${retryNames}`, { icon: <CheckCircle2 className="size-4" /> });
      else toast.error(`It failed again: ${again?.attempts.at(-1)?.result ?? "the platform said no"}`);
    },
    onError: (e) => toast.error(e.message),
  });
  const atts = job?.attempts ?? [];
  return (
    <article className={cn("overflow-hidden rounded-lg border bg-surface", recon ? "border-[color-mix(in_srgb,var(--warn)_40%,var(--line))]" : "border-[color-mix(in_srgb,var(--danger)_35%,var(--line))]")} aria-label={p.title}>
      <div className={cn("flex items-center gap-3 px-4 py-3", recon ? "bg-warn-tint/60" : "bg-danger-tint/60")}>
        {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
        <img src={studioArt(p, products, 0, undefined, true)} alt="" className="size-11 shrink-0 rounded-sm object-cover" />
        <div className="min-w-0 flex-1"><div className="truncate font-semibold">{p.title}</div><div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground"><PlatformIcon id={pid} />{toRetry.length > 1 ? retryNames : name} · {FORMAT_LABEL[p.format]} · {fmt.when(p.scheduledAt)}</div>{outcome && <div className="mt-0.5 text-xs font-medium text-ok-ink" data-testid="platform-outcome">{outcome}</div>}</div>
        <StatusBadge status={retry.isPending ? "publishing" : p.status} />
      </div>
      <div className="grid gap-5 p-4 md:grid-cols-2">
        <div className="flex flex-col gap-2">
          <div className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">What happened</div>
          <p className="font-semibold">{recon ? `${name} access is ending, so we're holding this post.` : p.failReason}</p>
          <p className="text-sm text-muted-foreground">{recon ? "Reconnect and it goes out on time." : "This usually fixes itself. Your post is saved."}</p>
          <PublishTracker step={job?.step ?? 0} state={retry.isPending ? "publishing" : "failed"} className="mt-2" />
        </div>
        <div>
          <div className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Attempt history</div>
          <ol className="flex flex-col gap-2.5 text-sm" aria-label="Attempts">
            {atts.length ? atts.map((a) => (
              <li key={a.n} className="flex gap-2.5"><span className="grid size-6 shrink-0 place-items-center rounded-full bg-danger-tint text-danger-ink"><X className="size-3.5" aria-hidden /></span><div><b>Attempt {a.n}</b> <span className="text-muted-foreground">· {fmt.when(a.at)}</span><div className="text-muted-foreground">{a.result}</div></div></li>
            )) : (
              <li className="flex gap-2.5"><span className="grid size-6 shrink-0 place-items-center rounded-full bg-warn-tint text-warn-ink"><Link2Off className="size-3.5" aria-hidden /></span><div><b>Not tried yet</b><div className="text-muted-foreground">On hold until {name} is reconnected.</div></div></li>
            )}
            {retry.isPending && <li className="flex gap-2.5" role="status"><span className="grid size-6 shrink-0 place-items-center rounded-full bg-info-tint text-info-ink"><RotateCw className="size-3.5 animate-spin" aria-hidden /></span><div><b>Attempt {atts.length + 1}</b><div className="text-muted-foreground">Retrying now…</div></div></li>}
          </ol>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 border-t border-line px-4 py-3">
        {recon ? (
          <>
            <Button size="sm" asChild><Link href="/app/accounts"><Link2 aria-hidden />Reconnect {name}</Link></Button>
            <Button size="sm" variant="ghost" onClick={onMove}><CalendarClock aria-hidden />Change time</Button>
          </>
        ) : (
          <>
            {unsure.map((j) => <Unconfirmed key={j.id} job={j} title={p.title} onDone={onDone} />)}
            {missed.length > 0 && <MissedChoices p={p} onDone={onDone} />}
            {toRetry.length > 0 && !missed.length && <Button size="sm" onClick={() => retry.mutate(false)} loading={retry.isPending && retry.variables === false} disabled={retry.isPending}><RotateCw aria-hidden />Retry now</Button>}
            {engineOn && toRetry.length > 0 && !missed.length && p.format !== "text" && <Button size="sm" variant="ghost" onClick={() => retry.mutate(true)} loading={retry.isPending && retry.variables === true} disabled={retry.isPending}><ImageIcon aria-hidden />Smaller image</Button>}
            <Button size="sm" variant="quiet" asChild><Link href={`/app/studio/${p.id}`}><PenLine aria-hidden />Edit post</Link></Button>
          </>
        )}
      </div>
    </article>
  );
}

/** (X1 round 9) A browser post we pressed Publish on but couldn't confirm: the person checks the page, then says
 *  "It's there" (with the link when they have it) or "Post again" (after a confirm: it may make a second post). */
function Unconfirmed({ job, title, onDone }: { job: PublishJob; title: string; onDone: () => void }) {
  const name = registry.manifest(job.platform).name;
  const qc = useQueryClient();
  const [ask, setAsk] = useState<"there" | "again" | null>(null);
  const [link, setLink] = useState("");
  const there = useMutation({
    mutationFn: () => api.publishing.confirm(job.id, link.trim() || undefined),
    onSuccess: () => {
      setAsk(null);
      onDone();
      toast(`“${title}” is marked as published on ${name}`, { icon: <CheckCircle2 className="size-4" /> });
    },
    onError: (e) => toast.error(e.message),
  });
  const again = useMutation({
    mutationFn: () => api.publishing.retry(job.id, { repost: true }),
    onSuccess: () => {
      setAsk(null);
      markPublishing(qc, job.postId);
      onDone();
      toast(`Posting “${title}” again on ${name}`, { icon: <RotateCw className="size-4" /> });
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <div className="flex w-full flex-col gap-2 rounded-md border border-line bg-warn-tint/40 p-3" data-testid="unconfirmed">
      <p className="text-sm font-semibold">We pressed Publish on {name} but couldn&apos;t confirm the post. Check your page, then choose “It&apos;s there” or “Post again”.</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => setAsk("there")}><CheckCircle2 aria-hidden />It&apos;s there</Button>
        <Button size="sm" variant="ghost" onClick={() => setAsk("again")}><RotateCw aria-hidden />Post again…</Button>
      </div>
      <Dialog open={ask !== null} onOpenChange={(o) => !o && setAsk(null)}>
        <DialogContent>
          {ask === "there" ? (
            <>
              <DialogHeader><DialogTitle>Is it on {name}?</DialogTitle><DialogDescription>Mark “{title}” as published on {name}. Paste the post&apos;s link if you have it (optional).</DialogDescription></DialogHeader>
              <Input aria-label="Post link (optional)" placeholder="https://…" value={link} onChange={(e) => setLink(e.target.value)} />
              <DialogFooter><Button variant="ghost" onClick={() => setAsk(null)}>Cancel</Button><Button onClick={() => there.mutate()} loading={there.isPending}>It&apos;s there</Button></DialogFooter>
            </>
          ) : (
            <>
              <DialogHeader><DialogTitle>Post again on {name}?</DialogTitle><DialogDescription>Only if the post is NOT on your {name} page. If it is there, this makes a second post.</DialogDescription></DialogHeader>
              <DialogFooter><Button variant="ghost" onClick={() => setAsk(null)}>Cancel</Button><Button variant="danger" onClick={() => again.mutate()} loading={again.isPending}>Post again</Button></DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** The server took the post (publish now or a retry): show it as publishing at once, so the page sees it go from
 *  publishing to its outcome even when the worker is faster than the next refetch. */
function markPublishing(qc: ReturnType<typeof useQueryClient>, id: string) {
  if (!api.publishing.serverRuns) return;
  qc.setQueriesData({ queryKey: ["posts"] }, (old: unknown) => (Array.isArray(old) ? (old as ContentItem[]).map((x) => (x.id === id ? { ...x, status: "publishing" as const } : x)) : old));
}

/** Posts retried from a Failed card: when the server's answer comes back failed, the toast says "It failed again". */
const retried = new Set<string>();

/** Real API: while anything is publishing, refresh every 1.5 s (the event stream usually comes first), and tell the
 *  owner when a post the worker was publishing comes out published, failed or on hold. The mock tells it itself. */
function useServerOutcomes(all: ContentItem[], refresh: () => void) {
  const server = api.publishing.serverRuns;
  const last = useRef(new Map<string, ContentItem["status"]>());
  const again = useRef(refresh);
  useEffect(() => {
    again.current = refresh;
  });
  const busy = all.some((p) => p.status === "publishing");
  useEffect(() => {
    if (!server || !busy) return;
    const t = window.setInterval(() => again.current(), 1500);
    return () => window.clearInterval(t);
  }, [server, busy]);
  useEffect(() => {
    if (!server) return;
    const seen = last.current;
    let changed = false;
    for (const p of all) {
      const was = seen.get(p.id);
      seen.set(p.id, p.status);
      if (was !== "publishing" || p.status === "publishing") continue;
      changed = true;
      const retry = retried.delete(p.id);
      if (p.status === "published") toast(`“${p.title}” is live on ${names(p.platforms)}`, { icon: <CheckCircle2 className="size-4" /> });
      else if (p.status === "failed") toast.error(retry ? `It failed again: ${p.failReason ?? "the platform said no"}` : `“${p.title}” didn't publish. See Failed.`);
      else if (p.status === "reconnect") toast.warning(`“${p.title}” is on hold: ${p.failReason ?? "reconnect the account"}`);
    }
    // the jobs (attempts, links) may have been read a moment before the outcome: read them once more
    if (changed) again.current();
  }, [server, all]);
}

function MoveDialog({ p, fmt, onClose, onDone }: { p: ContentItem; fmt: RegionFmt; onClose: () => void; onDone: () => void }) {
  const [day, setDay] = useState(p.scheduledAt.slice(0, 10) < fmt.today ? addDays(fmt.today, 1) : p.scheduledAt.slice(0, 10));
  const [time, setTime] = useState(p.scheduledAt.slice(11, 16));
  const at = `${day}T${time}`;
  const move = useMutation({
    mutationFn: () => api.posts.reschedule(p.id, at),
    onSuccess: () => { onDone(); onClose(); toast(`Moved to ${fmt.when(at)}`, { icon: <CalendarClock className="size-4" /> }); },
    onError: (e) => toast.error(e.message),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-[400px]">
        <DialogHeader><DialogTitle>Change time</DialogTitle><DialogDescription>“{p.title}” waits on hold until you reconnect. Pick a new time.</DialogDescription></DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-sm font-semibold">Day<input type="date" min={fmt.today} value={day} onChange={(e) => setDay(e.target.value)} className="h-10 rounded-md border border-line-strong bg-surface px-2.5 font-normal" /></label>
          <label className="flex flex-col gap-1 text-sm font-semibold">Time<input type="time" value={time} onChange={(e) => setTime(e.target.value)} className="h-10 rounded-md border border-line-strong bg-surface px-2.5 font-normal" /></label>
        </div>
        {at <= fmt.nowWall && <p className="text-sm text-danger-ink" role="alert">Pick a time that hasn&apos;t passed.</p>}
        <DialogFooter><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={() => move.mutate()} loading={move.isPending} disabled={!day || !time || at <= fmt.nowWall}>Move</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}


