"use client";
/* Automation (wireframe 14): Approval or Autopilot per platform (from the registry), the Autopilot rules (formats,
   minimum quality, max posts a day, topics that always come to you), a live "this week" projection, and Pause all. */
import { PlanLock } from "@/components/billing/plan-lock";
import { GuardedButton, GuardedFields, useWriteGuard } from "@/components/billing/write-guard";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Check, ChevronDown, Gauge, Hand, Hash, LayoutGrid, Link2, Pause, Play, RotateCcw, ShieldAlert, Sparkles, Workflow, X } from "lucide-react";
import { cn } from "cn";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { PlatformIcon } from "@/components/platform/platform-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Alert, Chip } from "@/components/ui/misc";
import { ScoreRing } from "@/components/ui/score-ring";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { EmptyState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { useAccounts, usePause, usePosts, useResume, useRegionFmt, useWorkPlatforms, useWorkspace, useGate } from "@/lib/api/hooks";
import { BRAND } from "@contentbee/shared/brand";
import { projectWeek } from "@contentbee/shared/rules/automation";
import { platformNames } from "@contentbee/shared/rules/registry-text";
import { addDays, pauseOptions, pauseUntil, type PauseKind, inSentence, weekDates } from "@contentbee/shared/rules/region";
import type { AutomationRules, PublishMode } from "@contentbee/shared/types";
import { registry } from "@contentbee/shared/platforms/registry";
import { FORMAT_LABEL, type Format, type PlatformId } from "@contentbee/shared/platforms/types";

export function AutomationPage() {
  const qc = useQueryClient();
  const rules = useQuery({ queryKey: ["automation"], queryFn: api.automation.get });
  const ws = useWorkspace();
  const accounts = useAccounts();
  const fmt = useRegionFmt();
  const posts = usePosts(fmt ? { from: fmt.nowWall, to: addDays(fmt.today, 7) } : {});
  const pause = usePause();
  const resume = useResume();
  const [topic, setTopic] = useState("");
  const { block } = useWriteGuard();
  const enabled = useWorkPlatforms();
  const soon = registry.list().filter((m) => m.status !== "enabled");

  const save = useMutation({
    mutationFn: (patch: Partial<AutomationRules>) => api.automation.update(patch),
    onMutate: (patch) => { const prev = qc.getQueryData<AutomationRules>(["automation"]); if (prev) qc.setQueryData(["automation"], { ...prev, ...patch }); return { prev }; },
    onError: (e, _p, ctx) => { if (ctx?.prev) qc.setQueryData(["automation"], ctx.prev); toast.error(`We couldn't save your last change. Your previous rules still apply. ${e.message}`); },
    onSettled: () => void qc.invalidateQueries({ queryKey: ["automation"] }),
  });
  const reset = useMutation({ mutationFn: api.automation.resetRules, onSuccess: (r) => { qc.setQueryData(["automation"], r); toast("Rules reset to the recommended ones", { icon: <RotateCcw className="size-4" /> }); } });
  const setMode = useMutation({
    mutationFn: async (a: { ids: PlatformId[]; mode: PublishMode }) => { for (const id of a.ids) await api.workspace.setMode(id, a.mode); },
    onSuccess: (_r, a) => { void qc.invalidateQueries({ queryKey: ["workspace"] }); toast(a.ids.length > 1 ? `${a.mode === "autopilot" ? "Autopilot" : "Approval"} is on for every platform` : `${registry.manifest(a.ids[0]).name}: ${a.mode === "autopilot" ? "Autopilot" : "Approval"}`, { icon: <Check className="size-4" /> }); },
    onError: (e) => toast.error(e.message),
  });

  // (B11a) Autopilot is a Growth feature
  const autopilotOn = useGate("autopilot");
  const connected = (accounts.data ?? []).filter((a) => enabled.some((m) => m.id === a.platform));
  if (rules.isError) return <Shell><Alert tone="danger" action={<Button size="sm" variant="danger-ghost" onClick={() => void rules.refetch()}>Try again</Button>}><b>The rules didn&apos;t load.</b> Your previous rules still apply.</Alert></Shell>;
  if (!rules.data || !ws.data || !accounts.data || !fmt) return <Shell><div role="status" aria-busy="true" aria-label="Loading the rules" className="grid gap-4 md:grid-cols-2"><Skeleton className="h-48" /><Skeleton className="h-48" /><Skeleton className="h-56 md:col-span-2" /></div></Shell>;
  if (!connected.length) return <Shell><Card pad="lg"><EmptyState title="Connect an account first" body="Connect an account, then choose Approval or Autopilot for it." action={<Button asChild><Link href="/app/accounts"><Link2 aria-hidden />Connect accounts</Link></Button>} /></Card></Shell>;

  const r = rules.data;
  const modes = ws.data.modes;
  const on = (m: PublishMode) => enabled.filter((p) => (modes[p.id] ?? "approval") === m);
  const autoPl = on("autopilot");
  const paused = ws.data.pausedUntil;
  const proj = projectWeek(posts.data ?? [], enabled.map((m) => ({ id: m.id, name: m.name })), modes, r);
  const minDaily = Math.min(...enabled.map((m) => m.limits.postsPer24h ?? 25));
  // (AWP) the region's week-start day, in the region's language (never a fixed weekday)
  const weekStartDay = fmt.weekday(weekDates(fmt.today, ws.data.region.weekStart)[0], "long");
  const planOn = r.planNextWeek ?? true;
  const addTopic = () => { const t = topic.trim(); if (t && !r.alwaysAsk.some((x) => x.toLowerCase() === t.toLowerCase())) save.mutate({ alwaysAsk: [...r.alwaysAsk, t] }); setTopic(""); };

  const pauseMenu = block ? <GuardedButton variant="ghost"><Pause aria-hidden />Pause all</GuardedButton> : (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button variant="ghost"><Pause aria-hidden />Pause all<ChevronDown aria-hidden /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel>Stop all publishing</DropdownMenuLabel>
        {pauseOptions(ws.data.region, fmt.nowWall).map((o) => (
          <DropdownMenuItem key={o.kind} onSelect={() => pause.mutate(pauseUntil(o.kind as PauseKind, fmt.nowWall, ws.data!.region), { onSuccess: () => toast(`Posting paused · ${o.label}`, { icon: <Pause className="size-4" /> }) })}>{o.label}</DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <Shell actions={paused ? <GuardedButton variant="ink" onClick={() => resume.mutate(undefined, { onSuccess: () => toast("Posting resumed. Scheduled posts go out on time.", { icon: <Play className="size-4" /> }) })}><Play aria-hidden />Resume posting</GuardedButton> : pauseMenu}>
      {paused && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-warn/40 bg-warn-tint p-4" role="status">
          <span className="grid size-10 place-items-center rounded-full bg-warn text-white"><Pause aria-hidden /></span>
          <div className="min-w-0 flex-1"><b>All posting is paused {paused === "forever" ? "until you resume" : `until ${inSentence(fmt.when(paused))}`}.</b><div className="text-sm text-muted-foreground">Scheduled posts wait in the queue.</div></div>
          <GuardedButton variant="ink" onClick={() => resume.mutate()} loading={resume.isPending}><Play aria-hidden />Resume now</GuardedButton>
        </div>
      )}

      {!autopilotOn && <PlanLock gate="autopilot" body="Approval mode works on every plan: every post waits for your tap. Upgrade to let posts that pass your rules publish by themselves." />}
      <GuardedFields>
      <div className={cn("flex flex-col gap-5", paused && "opacity-60")}>
        <div className="grid gap-4 md:grid-cols-2" role="radiogroup" aria-label="Mode for every platform">
          {([["approval", "Approval", "Every post waits for your tap.", Hand, "Safest", "brand"], ["autopilot", "Autopilot", "Posts that pass your rules publish by themselves.", Workflow, "With your rules", "ai"]] as const).map(([m, title, body, I, tag, tone]) => {
            const list = on(m);
            const all = list.length === enabled.length;
            return (
              <button key={m} type="button" role="radio" aria-checked={all} disabled={m === "autopilot" && !autopilotOn} onClick={() => setMode.mutate({ ids: enabled.map((p) => p.id), mode: m })}
                className={cn("flex flex-col gap-2 rounded-lg border-2 bg-surface p-5 text-left transition-colors hover:border-ink-2", all ? "border-ink shadow-md" : list.length ? "border-dashed border-ink-2" : "border-line")}>
                <span className="flex items-center justify-between"><span className={cn("grid size-10 place-items-center rounded-md", m === "approval" ? "bg-brand-tint-2 text-brand-text" : "bg-ai-tint text-ai-ink")}><I aria-hidden /></span><Badge tone={tone}>{tag}</Badge></span>
                <span className="mt-1 text-lg font-semibold">{title}</span>
                <span className="text-sm text-muted-foreground">{body}</span>
                <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">{list.length ? <><span className="text-muted-foreground">On for</span>{list.map((p) => <Badge key={p.id}><PlatformIcon id={p.id} />{p.name}</Badge>)}</> : <span className="text-muted-foreground">Not used</span>}</span>
              </button>
            );
          })}
        </div>

        <Card pad="lg" role="region" aria-labelledby="mpp-h">
          <div className="mb-3 flex items-baseline justify-between"><h2 id="mpp-h" className="text-[17px] font-semibold">Mode per platform</h2><span className="text-sm text-muted-foreground">{connected.length} connected</span></div>
          <ul className="divide-y divide-line">
            {enabled.map((m) => {
              const acc = accounts.data.find((a) => a.platform === m.id);
              return (
                <li key={m.id} className="flex flex-wrap items-center gap-3 py-3">
                  <PlatformIcon id={m.id} size="md" />
                  <div className="min-w-0 flex-1"><b>{m.name}</b><div className="text-xs text-muted-foreground">{acc ? acc.name : "Not connected"}{acc && acc.health !== "connected" && <Badge tone="warn" className="ml-2">Reconnect soon</Badge>}</div></div>
                  <Segmented label={`${m.name} mode`} size="sm" value={modes[m.id] ?? "approval"} disabled={!acc || !autopilotOn} onChange={(v) => setMode.mutate({ ids: [m.id], mode: v })}
                    options={[{ value: "approval", label: <><Hand className="size-4" />Approval</> }, { value: "autopilot", label: <><Workflow className="size-4" />Autopilot</> }]} />
                </li>
              );
            })}
            {soon.length > 0 && <li className="flex items-center gap-2 py-3 text-sm text-muted-foreground"><span className="flex -space-x-1">{soon.slice(0, 5).map((s) => <PlatformIcon key={s.id} id={s.id} />)}</span>{soon.length} more platforms coming soon</li>}
          </ul>
        </Card>

        <Card pad="lg" role="region" aria-labelledby="pnw-h">
          <div className="flex items-start gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-md bg-ai-tint text-ai-ink"><CalendarClock className="size-4" aria-hidden /></span>
            <div className="min-w-0 flex-1">
              <label htmlFor="plan-next-week" id="pnw-h" className="font-semibold">Plan next week automatically</label>
              <p className="text-sm text-muted-foreground" id="pnw-note">Every {weekStartDay}, after the weekly research, {BRAND.name} plans next week and sends a Telegram summary for you to review. Each post still passes the quality checks and your Approval or Autopilot setting.</p>
            </div>
            <Switch id="plan-next-week" aria-describedby="pnw-note" checked={planOn} onCheckedChange={(v) => save.mutate({ planNextWeek: v }, { onSuccess: () => toast(v ? `${BRAND.name} will plan next week for you` : "Next week won't be planned automatically", { icon: <CalendarClock className="size-4" /> }) })} />
          </div>
        </Card>

        <div className="flex flex-wrap items-end justify-between gap-2">
          <div><h2 className="text-[19px] font-semibold">Autopilot rules</h2><p className="text-sm text-muted-foreground">{autoPl.length ? <>Used for {platformNames(autoPl.map((p) => p.id))}.</> : "Not used: no platform is on Autopilot."}</p></div>
          <Button size="sm" variant="quiet" onClick={() => reset.mutate()} loading={reset.isPending}><RotateCcw aria-hidden />Reset to recommended</Button>
        </div>

        <Alert tone="ai" icon={<Sparkles />}>
          <span aria-live="polite">Next 7 days with these rules: <b>{proj.auto} would post by themselves</b>, {proj.ask} come to you for approval.</span>
        </Alert>

        <div className="grid gap-4 md:grid-cols-2">
          <Rule icon={LayoutGrid} title="Formats Autopilot may post" body="Others always come to you." wide>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Formats">
              {(Object.keys(FORMAT_LABEL) as Format[]).filter((f) => enabled.some((m) => m.formats.includes(f))).map((f) => {
                const sup = enabled.filter((m) => m.formats.includes(f));
                return (
                  <Chip key={f} selected={!!r.formats[f]} onClick={() => save.mutate({ formats: { ...r.formats, [f]: !r.formats[f] } })}>
                    {r.formats[f] && <Check aria-hidden />}{FORMAT_LABEL[f]}{sup.length < enabled.length && <span className="text-[11px] font-normal">· {sup.map((m) => m.name).join(", ")}</span>}
                  </Chip>
                );
              })}
            </div>
          </Rule>
          <Rule icon={Gauge} title="Minimum quality score" body="Lower scores come to you.">
            <div className="flex items-center gap-4">
              <ScoreRing score={r.minScore} size="lg" />
              <div className="flex-1">
                <input type="range" min={70} max={100} step={1} value={r.minScore} aria-label="Minimum quality score" onChange={(e) => save.mutate({ minScore: Number(e.target.value) })} className="w-full accent-[var(--brand)]" />
                <div className="flex justify-between text-[11px] text-muted-foreground"><span>70</span><span>80</span><span>90</span><span>100</span></div>
              </div>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">{r.minScore >= 95 ? "Very strict." : r.minScore >= 88 ? "Recommended." : "Relaxed."}</p>
          </Rule>
          <Rule icon={Hash} title="Max posts a day" body="Per platform, on Autopilot.">
            <div className="flex items-center gap-4">
              <div className="flex items-center rounded-md border border-line-strong">
                <Button size="icon-sm" variant="quiet" aria-label="Fewer posts a day" disabled={r.maxPerDay <= 1} onClick={() => save.mutate({ maxPerDay: r.maxPerDay - 1 })}>−</Button>
                <output className="w-8 text-center font-semibold tabular-nums" aria-label="Max posts a day">{r.maxPerDay}</output>
                <Button size="icon-sm" variant="quiet" aria-label="More posts a day" disabled={r.maxPerDay >= Math.min(10, minDaily)} onClick={() => save.mutate({ maxPerDay: r.maxPerDay + 1 })}>+</Button>
              </div>
              <span className="text-sm text-muted-foreground">We advise 1–3.</span>
            </div>
          </Rule>
          <Rule icon={ShieldAlert} title="Always ask me about" body="These topics always come to you." wide>
            <div className="flex min-h-11 flex-wrap items-center gap-1.5 rounded-md border border-line-strong bg-surface px-2 py-1.5 focus-within:border-ink" role="group" aria-label="Topics">
              {r.alwaysAsk.map((t) => (
                <span key={t} className="inline-flex h-7 items-center gap-1 rounded-full bg-warn-tint pr-1 pl-2.5 text-[13px] font-medium text-warn-ink">{t}
                  <button type="button" className="grid size-5 place-items-center rounded-full hover:bg-white/60" aria-label={`Remove ${t}`} onClick={() => save.mutate({ alwaysAsk: r.alwaysAsk.filter((x) => x !== t) })}><X className="size-3" aria-hidden /></button>
                </span>
              ))}
              <input value={topic} onChange={(e) => setTopic(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addTopic(); } }} onBlur={() => topic.trim() && addTopic()}
                placeholder="Add a topic and press Enter" aria-label="Add a topic" className="h-7 min-w-[180px] flex-1 bg-transparent px-1 text-sm outline-none" />
            </div>
          </Rule>
        </div>
      </div>
      </GuardedFields>
    </Shell>
  );
}

function Shell({ children, actions }: { children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-xs font-semibold tracking-[.08em] text-brand-text uppercase">Automation</div>
          <h1 className="mt-1 font-heading text-[30px] leading-tight font-semibold tracking-tight max-md:text-2xl">Who presses publish?</h1>
          <p className="mt-1 text-muted-foreground">Choose what needs your OK and what posts by itself.</p>
        </div>
        {actions}
      </div>
      {children}
    </div>
  );
}

function Rule({ icon: I, title, body, wide, children }: { icon: typeof Gauge; title: string; body: string; wide?: boolean; children: React.ReactNode }) {
  const id = `rule-${title.replace(/\W+/g, "-").toLowerCase()}`;
  return (
    <Card pad="lg" className={cn("flex flex-col gap-4", wide && "md:col-span-2")} role="region" aria-labelledby={id}>
      <div className="flex gap-3"><span className="grid size-9 shrink-0 place-items-center rounded-md bg-sunken"><I className="size-4" aria-hidden /></span><div><h3 id={id} className="font-semibold">{title}</h3><p className="text-sm text-muted-foreground">{body}</p></div></div>
      {children}
    </Card>
  );
}
