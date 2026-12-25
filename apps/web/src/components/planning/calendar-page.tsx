"use client";
/* Content calendar (wireframe 08): week / month / list, drag to reschedule with a best-time hint, platform and
   campaign filters, status colours, holiday tags from the market calendar, post drawer, "Generate next week". */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, ChevronLeft, ChevronRight, Columns3, Info, List, Sparkles, TrendingDown } from "lucide-react";
import { cn } from "cn";
import Link from "next/link";
import { useEffect, useMemo, useState, type CSSProperties, type DragEvent } from "react";
import { toast } from "sonner";
import { PlatformIcon } from "@/components/platform/platform-icon";
import { PostCard } from "@/components/post/post-card";
import { POST_STATUS_META, StatusBadge } from "@/components/post/status-badge";
import { AiSteps, useSteps } from "@/components/ui/ai-steps";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Chip } from "@/components/ui/misc";
import { NativeSelect } from "@/components/ui/native-select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState, HexLoader } from "@/components/ui/states";
import { api } from "@/lib/api";
import { useAnalytics, useCampaigns, usePosts, useProducts, useRegionFmt, useWorkPlatforms, useWorkspace } from "@/lib/api/hooks";
import { GuardedButton, useWriteGuard } from "@/components/billing/write-guard";
import { businessKind, productKindOf } from "@contentbee/shared/rules/business-kind";
import { bestHour, mondayIndex } from "@contentbee/shared/rules/campaign-plan";
import { planGrid } from "@contentbee/shared/rules/posts";
import { studioArt } from "@/components/studio/post-editor";
import { addDays, weekDates, type RegionFmt } from "@contentbee/shared/rules/region";
import { planNote } from "@contentbee/shared/rules/strategy";
import { useMediaQuery } from "@/lib/use-media";
import { holidaysBetween, type Holiday } from "@contentbee/shared/markets/holidays";
import { languages } from "@contentbee/shared/markets/languages";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { POST_STATUSES, type ContentItem, type PostStatus } from "@contentbee/shared/types";
import { PostSheet } from "./post-sheet";

type View = "week" | "month" | "list";
const HOURS = Array.from({ length: 15 }, (_, i) => i + 8); // 08–22
const pad = (n: number) => String(n).padStart(2, "0");
const LEGEND: Record<PostStatus, string> = {
  idea: "AI idea", draft: "Being written", review: "Waiting for you", approved: "OK’d, not timed", scheduled: "Will publish",
  publishing: "Going out now", published: "Live", failed: "Didn’t go out", reconnect: "Fix the account",
};
const LOCKED: PostStatus[] = ["published", "publishing"];

export function CalendarPage() {
  const fmt = useRegionFmt();
  const ws = useWorkspace();
  const posts = usePosts();
  const products = useProducts();
  const campaigns = useCampaigns();
  const analytics = useAnalytics();
  const qc = useQueryClient();
  const phone = useMediaQuery("(max-width: 760px)");
  const [view, setView] = useState<View>("week");
  const [anchor, setAnchor] = useState<string | null>(null);
  const [off, setOff] = useState<Set<PlatformId>>(new Set());
  const [camp, setCamp] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [hint, setHint] = useState<{ id: string; date: string; hour: number; best: number; less: number } | null>(null);
  const [gen, setGen] = useState<string | null>(null);
  // (B11a fix 2) read-only: Generate looks off and says why; cards don't drag
  const { block, guard } = useWriteGuard();
  const generate = guard((week: string) => setGen(week));
  const [moved, setMoved] = useState<string | null>(null);

  // ?date=YYYY-MM-DD opens that week (links from Home); phones start in the list view
  useEffect(() => {
    const d = new URLSearchParams(window.location.search).get("date");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the URL and screen once after hydration
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) setAnchor(d);
    if (window.matchMedia("(max-width: 760px)").matches) setView("list");
  }, []);

  const today = fmt?.today ?? "";
  const at = anchor ?? today;
  const days = useMemo(() => (fmt ? weekDates(at, fmt.region.weekStart) : []), [fmt, at]);
  const enabled = useWorkPlatforms({ seen: (posts.data ?? []).flatMap((p) => p.platforms) });
  const soon = registry.comingSoon();
  // (A6 fix) One source of truth: the planner's grid (own data, else the starting guess) and its best hour, so the
  // drawer's "best" matches a planned post's reason.
  const wsData = ws.data;
  const kindId = productKindOf(wsData?.category);
  const gridFor = (platforms: readonly PlatformId[]) => planGrid((analytics.data?.bestTime ?? {}) as Partial<Record<string, number[][]>>, platforms.length ? platforms : enabled.map((m) => m.id), wsData?.category ?? "", fmt?.region.country ?? "");
  const grid = gridFor([]);
  const score = (date: string, h: number) => grid?.[mondayIndex(date)]?.[h] ?? 50;
  const bestOf = (date: string, platforms: readonly PlatformId[] = []) => bestHour(gridFor(platforms), date);

  const visible = useMemo(
    () => (posts.data ?? []).filter((p) => p.platforms.some((x) => !off.has(x)) && (!camp || p.campaignId === camp)),
    [posts.data, off, camp],
  );
  const inWeek = days.length ? visible.filter((p) => p.scheduledAt >= days[0] && p.scheduledAt < addDays(days[6], 1)) : [];
  const holidays: Holiday[] = useMemo(() => (fmt ? holidaysBetween(fmt.region, addDays(at, -45), addDays(at, 45), kindId) : []), [fmt, at, kindId]);
  const holidayOn = (d: string) => holidays.find((h) => h.date === d);
  const campaignName = (id: string | null) => (id ? campaigns.data?.find((c) => c.id === id)?.name : undefined);
  const prods = products.data ?? [];

  const refresh = () => void qc.invalidateQueries({ queryKey: ["posts"] });
  const reschedule = useMutation({
    mutationFn: ({ id, when }: { id: string; when: string }) => api.posts.reschedule(id, when),
    onSuccess: (p) => { refresh(); setMoved(p.id); },
    onError: (e) => toast.error(e.message),
  });

  const moveTo = (id: string, date: string, hour: number, withHint: boolean) => {
    const p = posts.data?.find((x) => x.id === id);
    if (!p || !fmt) return;
    const when = `${date}T${pad(hour)}:${p.scheduledAt.slice(14, 16) || "00"}`;
    reschedule.mutate({ id, when }, {
      onSuccess: () => {
        const own = gridFor(p.platforms);
        const sc = (h: number) => own?.[mondayIndex(date)]?.[h] ?? 50;
        const best = bestOf(date, p.platforms);
        const s = sc(hour);
        if (withHint && s < 60 && best !== hour) {
          setHint({ id, date, hour, best, less: Math.round((1 - s / Math.max(1, sc(best))) * 100) });
        } else {
          setHint(null);
          toast(`Moved to ${fmt.weekday(date)} ${fmt.time(when)}`);
        }
      },
    });
  };

  const onDrop = (e: DragEvent, date: string, hour: number) => {
    e.preventDefault();
    const id = drag ?? e.dataTransfer.getData("text/plain");
    setDrag(null);
    setOver(null);
    if (id) moveTo(id, date, hour, true);
  };

  if (!fmt) return <CalSkeleton />;
  const rangeLabel = `${fmt.date(days[0], { day: "numeric", month: "short" })} – ${fmt.date(days[6], { day: "numeric", month: "short", year: "numeric" })}`;
  const weekHolidays = holidays.filter((h) => h.date >= days[0] && h.date <= days[6]);
  const weekCampaigns = (campaigns.data ?? []).filter((c) => c.status !== "finished" && c.start <= days[6] && c.end >= days[0]);
  const sub = [rangeLabel, `${inWeek.length} ${inWeek.length === 1 ? "post" : "posts"}`, ...weekCampaigns.map((c) => c.name), ...weekHolidays.map((h) => `${h.name} week`)].join(" · ");
  const nowKey = fmt.nowWall.slice(0, 13);

  return (
    <div className="animate-[page-in_var(--d-slow)_var(--ease-enter)]">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="type-eyebrow">Plan</div>
          <h1 className="type-page-title mt-1">Content calendar</h1>
          <p className="mt-1 text-sm text-muted-foreground">{sub}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="ghost" className="max-md:hidden"><Info aria-hidden />Status colours</Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-[260px] p-2">
              <ul className="flex flex-col gap-0.5" aria-label="Status colours">
                {POST_STATUSES.map((s) => (
                  <li key={s} className="flex items-center justify-between gap-2 rounded-sm px-1.5 py-1 text-sm">
                    <StatusBadge status={s} /><span className="text-xs text-muted-foreground">{LEGEND[s]}</span>
                  </li>
                ))}
              </ul>
            </PopoverContent>
          </Popover>
          <GuardedButton onClick={() => generate(addDays(at, 7))}><Sparkles aria-hidden />Generate next week</GuardedButton>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2.5">
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon-sm" aria-label="Previous" onClick={() => setAnchor(addDays(at, view === "month" ? -28 : -7))}><ChevronLeft aria-hidden /></Button>
          <Button variant="ghost" size="sm" onClick={() => setAnchor(null)}>Today</Button>
          <Button variant="ghost" size="icon-sm" aria-label="Next" onClick={() => setAnchor(addDays(at, view === "month" ? 28 : 7))}><ChevronRight aria-hidden /></Button>
          <b className="ml-1.5 text-sm" aria-live="polite">{view === "month" ? fmt.date(at, { month: "long", year: "numeric" }) : rangeLabel}</b>
        </div>
        <Segmented
          label="View"
          size="sm"
          value={view}
          onChange={setView}
          options={[
            { value: "week", label: <><Columns3 className="size-4" aria-hidden />Week</> },
            { value: "month", label: <><CalendarDays className="size-4" aria-hidden />Month</> },
            { value: "list", label: <><List className="size-4" aria-hidden />List</> },
          ]}
        />
        <span className="flex-1 max-md:hidden" />
        <div className="flex gap-1.5 max-md:w-full max-md:overflow-x-auto [scrollbar-width:none]" role="group" aria-label="Platforms">
          {enabled.map((m) => (
            <Chip key={m.id} selected={!off.has(m.id)} onClick={() => setOff((s) => { const n = new Set(s); if (n.has(m.id)) n.delete(m.id); else n.add(m.id); return n; })}>
              <PlatformIcon id={m.id} />{m.name}
            </Chip>
          ))}
          {soon.length > 0 && <Chip soon title={soon.map((m) => m.name).join(", ")}>+{soon.length} coming soon</Chip>}
        </div>
        <NativeSelect aria-label="Campaign" value={camp} onChange={(e) => setCamp(e.target.value)} className="h-8 w-auto text-[13px]">
          <option value="">All campaigns</option>
          {(campaigns.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </NativeSelect>
      </div>

      {posts.isError ? (
        <div className="rounded-xl border border-line bg-surface shadow-sm">
          <ErrorState title="The calendar didn't load" body="Scheduled posts still go out on time." onRetry={() => void posts.refetch()} />
        </div>
      ) : posts.isPending ? (
        <CalSkeleton />
      ) : view !== "month" && !inWeek.length && !off.size && !camp ? (
        <section className="overflow-hidden rounded-xl border border-line bg-surface shadow-sm">
          <WeekHead days={days} fmt={fmt} holidayOn={holidayOn} />
          <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
            <svg className="mb-2 h-20 w-24" viewBox="0 0 96 80" aria-hidden><rect x="14" y="14" width="68" height="56" rx="10" fill="var(--sunken)" stroke="var(--line-strong)" strokeWidth="2" /><path d="M14 30h68" stroke="var(--line-strong)" strokeWidth="2" /><path d="M48 38l9 5.2v10.4L48 59l-9-5.4V43.2z" fill="var(--brand-tint-2)" stroke="var(--brand)" strokeWidth="2" /></svg>
            <h2 className="type-section-title">No posts planned for this week</h2>
            <p className="text-sm text-muted-foreground">Let the AI plan it. You approve every post.</p>
            <GuardedButton className="mt-2" onClick={() => generate(at)}><Sparkles aria-hidden />Generate this week</GuardedButton>
          </div>
        </section>
      ) : view === "week" ? (
        <section className="overflow-x-auto rounded-xl border border-line bg-surface shadow-sm" aria-label={`Week of ${rangeLabel}`}>
          <div className="min-w-[760px]">
            <WeekHead days={days} fmt={fmt} holidayOn={holidayOn} sticky />
            <div role="grid" aria-label="Posts by hour" className={cn("grid grid-cols-[56px_repeat(7,minmax(0,1fr))]", reschedule.isPending && "cursor-progress")}>
              {HOURS.map((h) => (
                <div role="row" key={h} className="contents">
                  <div role="rowheader" className="h-[64px] pt-0.5 pr-2 text-right text-[11px] text-muted-foreground tabular-nums">{fmt.time(`${days[0]}T${pad(h)}:00`)}</div>
                  {days.map((d) => {
                    const key = `${d}T${pad(h)}`;
                    const past = key < nowKey;
                    const here = visible.filter((p) => p.scheduledAt.slice(0, 13) === key);
                    const bt = score(d, h);
                    return (
                      <div
                        role="gridcell"
                        key={key}
                        data-slot={key}
                        aria-label={`${fmt.weekday(d, "long")} ${fmt.time(`${key}:00`)}${here.length ? `, ${here.length} ${here.length === 1 ? "post" : "posts"}` : ""}`}
                        onDragOver={(e) => { if (!past && e.dataTransfer.types.includes("text/plain")) { e.preventDefault(); if (over !== key) setOver(key); } }}
                        onDragLeave={() => setOver((o) => (o === key ? null : o))}
                        onDrop={(e) => !past && onDrop(e, d, h)}
                        style={drag && !past ? ({ background: `color-mix(in srgb, var(--brand-500) ${Math.round(bt * 0.32)}%, transparent)` } as CSSProperties) : undefined}
                        className={cn(
                          "relative flex min-h-[64px] flex-col gap-1 border-b border-l border-line/60 p-[3px] transition-colors duration-(--d-fast)",
                          past && "bg-[repeating-linear-gradient(-45deg,transparent_0_7px,color-mix(in_srgb,var(--sunken)_70%,transparent)_7px_8px)]",
                          over === key && "outline-2 -outline-offset-[3px] outline-brand-600 outline-dashed",
                        )}
                      >
                        {key === nowKey && (
                          <span className="pointer-events-none absolute inset-x-0 z-[3] h-0.5 bg-danger before:absolute before:-top-[3px] before:-left-1 before:size-2 before:rounded-full before:bg-danger" style={{ top: `${(Number(fmt.nowWall.slice(14, 16)) / 60) * 100}%` }} aria-hidden />
                        )}
                        {here.map((p) => (
                          <PostCard
                            key={p.id}
                            post={p}
                            products={prods}
                            when={fmt.time(p.scheduledAt)}
                            compact
                            tag={campaignName(p.campaignId)?.split(" ")[0]}
                            onClick={() => setOpen(p.id)}
                            draggable={!block && !LOCKED.includes(p.status)}
                            onDragStart={(e) => { setDrag(p.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", p.id); }}
                            onDragEnd={() => { setDrag(null); setOver(null); }}
                            aria-label={`${p.title}, ${fmt.time(p.scheduledAt)}, ${POST_STATUS_META[p.status].label}`}
                            className={cn("z-[2]", drag === p.id && "-rotate-[1.5deg] scale-[1.02] opacity-90 shadow-lg", moved === p.id && "flash-once")}
                          />
                        ))}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </section>
      ) : view === "month" ? (
        <MonthView fmt={fmt} at={at} posts={visible} products={prods} holidayOn={holidayOn} onOpen={setOpen} onDay={(d) => { setAnchor(d); setView("week"); }} />
      ) : (
        <ListView fmt={fmt} days={days} posts={visible} products={prods} holidayOn={holidayOn} phone={phone} onOpen={setOpen} campaignName={campaignName} />
      )}

      {hint && (
        <div role="status" className="fixed bottom-7 left-1/2 z-[70] w-[min(560px,calc(100vw-32px))] -translate-x-1/2 animate-in rounded-xl border border-line bg-surface p-4 shadow-lg duration-300 fade-in slide-in-from-bottom-4 max-md:bottom-24">
          <div className="flex flex-wrap items-center gap-3">
            <span className="grid size-9 place-items-center rounded-md bg-warn-tint text-warn-ink"><TrendingDown className="size-5" aria-hidden /></span>
            <div className="min-w-0 flex-1 text-sm">
              <b>{fmt.time(`${hint.date}T${pad(hint.hour)}:00`)} gets about {hint.less}% less reach</b>
              <br /><span className="text-muted-foreground">Your audience is most active around {fmt.time(`${hint.date}T${pad(hint.best)}:00`)} on {fmt.weekday(hint.date, "long")}.</span>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setHint(null)}>Keep</Button>
            <GuardedButton size="sm" onClick={() => { moveTo(hint.id, hint.date, hint.best, false); }}>Move to {fmt.time(`${hint.date}T${pad(hint.best)}:00`)}</GuardedButton>
          </div>
        </div>
      )}

      <PostSheet
        id={open}
        fmt={fmt}
        products={prods}
        campaignName={campaignName}
        captionLang={ws.data?.languages.default ?? languages.captionLanguages()[0]?.code}
        bestOf={bestOf}
        onClose={() => setOpen(null)}
        onMove={(id, date, hour) => moveTo(id, date, hour, false)}
      />
      <GenerateDialog date={gen} fmt={fmt} onClose={(done) => { if (done && gen) setAnchor(gen); setGen(null); }} />
    </div>
  );
}

function WeekHead({ days, fmt, holidayOn, sticky }: { days: string[]; fmt: RegionFmt; holidayOn: (d: string) => Holiday | undefined; sticky?: boolean }) {
  return (
    <div className={cn("grid grid-cols-[56px_repeat(7,minmax(0,1fr))] border-b border-line bg-surface/92 backdrop-blur-md", sticky && "sticky top-0 z-[4]")}>
      <div className="grid place-items-end justify-center pb-2.5 text-[11px] text-muted-foreground" title={fmt.tzName()}>{fmt.tzName("short")}</div>
      {days.map((d) => {
        const h = holidayOn(d);
        const isToday = d === fmt.today;
        return (
          <div key={d} className="border-l border-line px-2 py-2.5 text-center" aria-current={isToday ? "date" : undefined}>
            <div className="text-xs text-muted-foreground">{fmt.weekday(d)}</div>
            <div className={cn("mt-0.5 font-display text-[22px] leading-none font-bold", isToday && "mx-auto inline-grid size-[34px] place-items-center rounded-[10px] bg-brand text-brand-on")}>{fmt.dayNumber(d)}</div>
            {h && <span className={cn("mt-1.5 inline-block max-w-full truncate rounded-[6px] px-1.5 py-0.5 text-[11px] font-semibold", TONE_BG[h.tone])}>{h.name}</span>}
          </div>
        );
      })}
    </div>
  );
}

const TONE_BG: Record<Holiday["tone"], string> = {
  ok: "bg-ok-tint text-ok-ink", info: "bg-info-tint text-info-ink", warn: "bg-warn-tint text-warn-ink", danger: "bg-danger-tint text-danger-ink",
  ai: "bg-ai-tint text-ai-ink", teal: "bg-teal-tint text-teal-ink", slate: "bg-slate-tint text-slate-ink", brand: "bg-brand-tint-2 text-brand-text",
};

function MonthView({ fmt, at, posts, products, holidayOn, onOpen, onDay }: {
  fmt: RegionFmt; at: string; posts: ContentItem[]; products: Parameters<typeof PostCard>[0]["products"]; holidayOn: (d: string) => Holiday | undefined;
  onOpen: (id: string) => void; onDay: (d: string) => void;
}) {
  const month = at.slice(0, 7);
  const first = weekDates(`${month}-01`, fmt.region.weekStart)[0];
  const weeks = Math.ceil((Math.round((Date.parse(`${month}-01T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 864e5) + new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).getUTCDate()) / 7);
  const cells = Array.from({ length: weeks * 7 }, (_, i) => addDays(first, i));
  return (
    <section className="overflow-hidden rounded-xl border border-line bg-surface shadow-sm" aria-label={fmt.date(at, { month: "long", year: "numeric" })}>
      <div className="grid grid-cols-7 border-b border-line">
        {cells.slice(0, 7).map((d) => <div key={d} className="px-2.5 py-2.5 text-xs font-semibold text-muted-foreground">{fmt.weekday(d)}</div>)}
      </div>
      <div className="grid grid-cols-7">
        {cells.map((d) => {
          const here = posts.filter((p) => p.scheduledAt.startsWith(d));
          const h = holidayOn(d);
          return (
            <div key={d} className={cn("flex min-h-[118px] min-w-0 flex-col gap-1.5 border-r border-b border-line p-2 transition-colors duration-(--d-fast) hover:bg-sunken max-md:min-h-[84px] max-md:p-1 [&:nth-child(7n)]:border-r-0", !d.startsWith(month) && "opacity-40")}>
              <div className="flex items-center justify-between gap-1">
                <button type="button" onClick={() => onDay(d)} aria-label={`Open the week of ${fmt.longDate(d)}`} className={cn("grid size-6 place-items-center rounded-[7px] text-[13px] font-bold hover:bg-line", d === fmt.today && "bg-brand text-brand-on hover:bg-brand")}>{fmt.dayNumber(d)}</button>
                {h && <span className={cn("truncate rounded-[6px] px-1.5 py-0.5 text-[10px] font-semibold max-md:hidden", TONE_BG[h.tone])}>{h.name}</span>}
              </div>
              <div className="flex flex-wrap gap-1">
                {here.slice(0, 3).map((p) => (
                  <button key={p.id} type="button" onClick={() => onOpen(p.id)} title={`${fmt.time(p.scheduledAt)} · ${p.title}`} aria-label={`${p.title}, ${fmt.time(p.scheduledAt)}`} className="size-[30px] overflow-hidden rounded-[7px] outline-2 -outline-offset-2 max-md:size-5" style={{ outlineColor: POST_STATUS_META[p.status].edge, outlineStyle: "solid" }}>
                    <PostThumb post={p} products={products} />
                  </button>
                ))}
                {here.length > 3 && <span className="self-center text-[11px] text-muted-foreground">+{here.length - 3}</span>}
              </div>
              {here.length > 0 && <span className="mt-auto text-[11px] text-muted-foreground max-md:hidden">{here.length} {here.length === 1 ? "post" : "posts"}</span>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function PostThumb({ post, products }: { post: ContentItem; products: Parameters<typeof PostCard>[0]["products"] }) {
  // (A7 browser test) the image engine's render (its thumbnail) when there is one, like the queue and approvals
  // eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL or the render
  return <img src={studioArt(post, products, 0, undefined, true)} alt="" className="size-full object-cover" />;
}
function ListView({ fmt, days, posts, products, holidayOn, phone, onOpen, campaignName }: {
  fmt: RegionFmt; days: string[]; posts: ContentItem[]; products: Parameters<typeof PostCard>[0]["products"]; holidayOn: (d: string) => Holiday | undefined;
  phone: boolean; onOpen: (id: string) => void; campaignName: (id: string | null) => string | undefined;
}) {
  const [day, setDay] = useState<string | null>(null);
  return (
    <section className="overflow-hidden rounded-xl border border-line bg-surface shadow-sm" aria-label="Posts by day">
      {phone && (
        <div className="flex gap-1.5 overflow-x-auto px-3 pt-3 pb-1 [scrollbar-width:none]" role="group" aria-label="Jump to day">
          {days.map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={(day ?? fmt.today) === d}
              onClick={() => { setDay(d); document.getElementById(`day-${d}`)?.scrollIntoView({ behavior: "smooth", block: "start" }); }}
              className={cn("flex h-[62px] w-[52px] shrink-0 flex-col items-center justify-center rounded-[14px] border border-line bg-surface text-[11px] text-muted-foreground", (day ?? fmt.today) === d && "border-ink bg-ink text-paper")}
            >
              {fmt.weekday(d)}<b className={cn("font-display text-lg leading-tight text-ink", (day ?? fmt.today) === d && "text-paper")}>{fmt.dayNumber(d)}</b>
            </button>
          ))}
        </div>
      )}
      {days.map((d) => {
        const here = posts.filter((p) => p.scheduledAt.startsWith(d));
        const h = holidayOn(d);
        return (
          <div key={d} id={`day-${d}`} className="grid scroll-mt-[calc(var(--topbar-h)+12px)] gap-2 border-b border-line px-3.5 py-3.5 last:border-0 md:grid-cols-[130px_1fr] md:gap-4 md:px-5 md:py-4">
            <div>
              <h2 className="type-card-title">{fmt.date(d, { weekday: "short", day: "numeric", month: "short" })}</h2>
              <div className="text-xs text-muted-foreground">{here.length} {here.length === 1 ? "post" : "posts"}{h ? ` · ${h.name}` : ""}{d === fmt.today ? " · Today" : ""}</div>
            </div>
            <div className="grid gap-2.5 [grid-template-columns:repeat(auto-fill,minmax(260px,1fr))]">
              {here.length ? here.map((p) => (
                <PostCard key={p.id} post={p} products={products} when={fmt.time(p.scheduledAt)} tag={campaignName(p.campaignId)?.split(" ")[0]} onClick={() => onOpen(p.id)} aria-label={`${p.title}, ${fmt.time(p.scheduledAt)}, ${POST_STATUS_META[p.status].label}`} />
              )) : (
                <div className="py-2.5 text-sm text-muted-foreground">Nothing planned. <Link href={`/app/studio/new?date=${d}`} className="font-semibold text-brand-text hover:underline">Add a post</Link></div>
              )}
            </div>
          </div>
        );
      })}
    </section>
  );
}

function GenerateDialog({ date, fmt, onClose }: { date: string | null; fmt: RegionFmt; onClose: (done: boolean) => void }) {
  const qc = useQueryClient();
  const ws = useWorkspace();
  const langs = (ws.data?.languages.captions ?? []).map((c) => (languages.has(c) ? languages.get(c).name : c));
  const steps = ["Reading this week’s research", businessKind(ws.data?.category).words.plan.checking, "Planning the posts", `Making post ideas for ${new Intl.ListFormat("en", { type: "conjunction" }).format(langs.length ? langs : ["your languages"])}`, "Picking the best times"];
  const step = useSteps(steps.length, 700, !!date);
  const gen = useMutation({
    mutationFn: (d: string) => api.posts.generateWeek(d),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["posts"] });
      void qc.invalidateQueries({ queryKey: ["notifications"] });
      const n = r.posts.length;
      // (A5) Say who planned it: the AI, or the simple plan standing in (and why); a paused workspace plans nothing.
      // (I1 fix round 1) "Simple plan" only when the AI planned none; a count when the rules filled some
      const note = planNote(r.posts.map((p) => p.plan ?? { by: r.by, fallback: r.fallback }));
      const how = note ? ` ${note}` : "";
      toast(n ? `The week is planned: ${n} post ideas for you to review.${how}` : r.paused ? "Posting is paused, so no posts were planned for that week." : "That week already has posts planned", { icon: <Sparkles className="size-4" /> });
      onClose(true);
    },
    onError: (e) => { toast.error(e.message); onClose(false); },
  });
  const { mutate, isPending, reset } = gen;
  useEffect(() => {
    if (date && step >= steps.length && !isPending) mutate(date);
  }, [date, step, steps.length, isPending, mutate]);
  useEffect(() => {
    if (!date) reset();
  }, [date, reset]);
  const days = date ? weekDates(date, fmt.region.weekStart) : [];
  return (
    <Dialog open={!!date} onOpenChange={(o) => !o && onClose(false)}>
      <DialogContent className="w-[min(460px,calc(100vw-32px))] p-7" showCloseButton={false}>
        <div className="flex items-center gap-4">
          <HexLoader label="AI is planning" />
          <div>
            <div className="type-eyebrow">AI is planning</div>
            <DialogTitle className="type-section-title">{days.length ? `${fmt.date(days[0], { day: "numeric", month: "short" })} – ${fmt.date(days[6], { day: "numeric", month: "short" })}` : ""}</DialogTitle>
            <DialogDescription className="sr-only">The AI plans posts for this week. You approve every post.</DialogDescription>
          </div>
        </div>
        <AiSteps steps={steps} current={step} className="mt-5" />
      </DialogContent>
    </Dialog>
  );
}

function CalSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading the calendar" className="grid grid-cols-7 gap-2 rounded-xl border border-line bg-surface p-4">
      {Array.from({ length: 28 }, (_, i) => <Skeleton key={i} className="h-16" />)}
    </div>
  );
}
