"use client";
/* One campaign (wireframe 09 detail): header with actions, KPIs, the sequence (stages or list), and its products. */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, BarChart3, CalendarRange, Check, CheckCircle2, Copy, GitCommitHorizontal, Inbox, List, Pause, Pencil, Play, Sparkles, Target } from "lucide-react";
import { cn } from "cn";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { toast } from "sonner";
import { GuardedButton, useHalt } from "@/components/billing/write-guard";
import { Field } from "@/components/brand/fields";
import { PlatformStack } from "@/components/platform/platform-icon";
import { PostCard } from "@/components/post/post-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { qk, useCampaign, usePosts, useProducts, useRegionFmt } from "@/lib/api/hooks";
import { daysBetween, SEQUENCE_STEPS, slotsFor } from "@contentbee/shared/rules/campaign-plan";
import { useKind } from "@/lib/kind";
import { productArt } from "@/lib/product-art";
import { registry } from "@contentbee/shared/platforms/registry";
import type { Campaign } from "@contentbee/shared/types";
import { CAMPAIGN_STATUS, CampaignCover } from "./campaigns-page";
import { STEP_TONE } from "./new-campaign";
import { isOutOfStock } from "@contentbee/shared/rules/brand-kit";
import { LINK_LABEL, priceText } from "@contentbee/shared/rules/business-kind";
import { filledText } from "@contentbee/shared/rules/strategy";

const LIVE = ["publishing", "review", "approved", "scheduled", "reconnect", "failed"];

export function CampaignDetail({ id }: { id: string }) {
  const campaign = useCampaign(id);
  const posts = usePosts({ campaignId: id });
  const products = useProducts();
  const kind = useKind();
  const fmt = useRegionFmt();
  const qc = useQueryClient();
  const router = useRouter();
  const [view, setView] = useState<"seq" | "list">("seq");
  const [editing, setEditing] = useState(false);
  const halt = useHalt();

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: qk.campaigns });
    void qc.invalidateQueries({ queryKey: ["posts"] });
  };
  const pause = useMutation({
    mutationFn: (paused: boolean) => api.campaigns.update(id, { paused }),
    onSuccess: (c) => { refresh(); toast(c.paused ? "Campaign paused. Scheduled posts won't go out." : "Campaign resumed", { icon: c.paused ? <Pause className="size-4" /> : <Play className="size-4" /> }); },
    onError: (e) => toast.error(e.message),
  });
  const duplicate = useMutation({
    mutationFn: () => api.campaigns.duplicate(id),
    onSuccess: (c) => { refresh(); toast("Campaign duplicated as a draft", { icon: <Copy className="size-4" /> }); router.push(`/app/campaigns/${c.id}`); },
    onError: (e) => toast.error(e.message),
  });
  const fill = useMutation({
    mutationFn: () => api.campaigns.fillSlots(id),
    onSuccess: (n) => { refresh(); toast(filledText(n), { icon: <Sparkles className="size-4" /> }); },
    onError: (e) => toast.error(e.message),
  });

  const back = (
    <nav aria-label="Breadcrumb" className="mb-4 flex items-center gap-2 text-sm text-muted-foreground">
      <Link href="/app/campaigns" className="inline-flex items-center gap-1.5 hover:text-ink"><ArrowLeft className="size-4" aria-hidden />Campaigns</Link>
      {campaign.data && <><span aria-hidden>/</span><span className="truncate text-ink" aria-current="page">{campaign.data.name}</span></>}
    </nav>
  );

  if (campaign.isError)
    return (
      <div>
        {back}
        <div className="rounded-xl border border-line bg-surface shadow-sm">
          <ErrorState title={campaign.error.message.includes("no longer") ? "That campaign no longer exists" : "We couldn't load this campaign"} body="Scheduled campaign posts still publish on time." onRetry={() => void campaign.refetch()} />
        </div>
      </div>
    );
  if (campaign.isPending || !fmt)
    return (
      <div aria-busy="true" aria-label="Loading the campaign">
        {back}
        <Skeleton className="h-[220px] rounded-xl" />
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24 rounded-lg" />)}</div>
        <Skeleton className="mt-4 h-[320px] rounded-xl" />
      </div>
    );

  const c = campaign.data;
  const ps = posts.data ?? [];
  const prods = products.data ?? [];
  const st = CAMPAIGN_STATUS[c.status];
  const pct = c.slots ? Math.round((c.published / c.slots) * 100) : 0;
  const total = daysBetween(c.start, c.end);
  const day = Math.min(Math.max(1, daysBetween(c.start, fmt.today)), total);
  const waiting = ps.filter((p) => p.status === "review").length;
  const slots = slotsFor(c.sequence, ps);
  const emptySlots = slots.filter((s) => !s.post).length;
  const groups = SEQUENCE_STEPS.map((step) => ({ step, slots: slots.filter((s) => s.step === step) })).filter((g) => g.slots.length);
  const engagement = (() => {
    const m = ps.filter((p) => p.metrics).map((p) => p.metrics!.engagementRate);
    return m.length ? m.reduce((a, b) => a + b, 0) / m.length : 0;
  })();
  // the first stage with live posts is "now"; later live stages are just upcoming
  const firstNow = groups.findIndex((g) => c.status !== "finished" && !g.slots.every((x) => x.post?.status === "published") && g.slots.some((x) => x.post && LIVE.includes(x.post.status)));

  return (
    <div className="animate-[page-in_var(--d-slow)_var(--ease-enter)]">
      {back}
      <section className="grid overflow-hidden rounded-xl border border-line bg-surface shadow-sm md:grid-cols-[240px_1fr]">
        <CampaignCover c={c} products={prods} className="min-h-[180px]" />
        <div className="flex min-w-0 flex-col gap-2 p-5 md:p-6">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={st.tone} dot>{st.label}</Badge>
            {c.paused && <Badge tone="warn" dot>Paused</Badge>}
            {c.status === "active" && <span className="text-sm text-muted-foreground">Day {day} of {total}</span>}
            {c.status === "draft" && <span className="text-sm text-muted-foreground" data-testid="campaign-starts">Goes live on {fmt.date(c.start, { day: "numeric", month: "long" })}</span>}
          </div>
          <h1 className="type-page-title">{c.name}</h1>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-1.5"><CalendarRange className="size-4" aria-hidden />{fmt.date(c.start, { day: "numeric", month: "short" })} – {fmt.date(c.end, { day: "numeric", month: "short" })}</span>
            <span className="inline-flex items-center gap-1.5"><Target className="size-4" aria-hidden />{c.goal}</span>
            <span className="inline-flex items-center gap-1.5"><PlatformStack ids={c.platforms} />{c.platforms.map((p) => registry.manifest(p).name).join(" + ")}</span>
          </div>
          <div className="mt-1 max-w-[520px]">
            <div className="flex justify-between text-sm"><span><b className="tabular-nums">{c.published}</b> <span className="text-muted-foreground">of {c.slots} posts published</span></span><span className="text-muted-foreground tabular-nums">{pct}%</span></div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-sunken" role="meter" aria-label="Posts published" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><span className={cn("block h-full rounded-full", c.status === "finished" ? "bg-ok" : "bg-brand")} style={{ width: `${Math.max(pct, 2)}%` }} /></div>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {c.status === "draft" ? (
              <GuardedButton onClick={() => fill.mutate()} loading={fill.isPending} disabled={!emptySlots}><Sparkles aria-hidden />{emptySlots ? `Fill ${emptySlots} empty ${emptySlots === 1 ? "slot" : "slots"} with AI` : "Every slot has a post"}</GuardedButton>
            ) : c.status === "active" ? (
              <Button asChild><Link href="/app/approvals"><Inbox aria-hidden />{waiting ? `${waiting} ${waiting === 1 ? "post needs" : "posts need"} you` : "Approvals"}</Link></Button>
            ) : (
              <Button asChild><Link href="/app/analytics"><BarChart3 aria-hidden />See results</Link></Button>
            )}
            <GuardedButton variant="ghost" onClick={() => setEditing(true)}><Pencil aria-hidden />Edit</GuardedButton>
            {c.status === "active" && (
              <GuardedButton variant="ghost" onClick={() => pause.mutate(!c.paused)} loading={pause.isPending}>{c.paused ? <><Play aria-hidden />Resume</> : <><Pause aria-hidden />Pause</>}</GuardedButton>
            )}
            <GuardedButton variant="quiet" onClick={() => duplicate.mutate()} loading={duplicate.isPending}><Copy aria-hidden />Duplicate</GuardedButton>
          </div>
        </div>
      </section>

      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ["People reached", fmt.compact(c.reach)],
          ["Link clicks", fmt.compact(c.clicks)],
          ["Posts published", `${c.published} / ${c.slots}`],
          ["Engagement", `${fmt.number(Math.round(engagement * 10) / 10)}%`],
        ].map(([l, v]) => (
          <div key={l} className="rounded-lg border border-line bg-surface p-4 shadow-xs">
            <div className="text-sm text-muted-foreground">{l}</div>
            <div className="mt-1 font-display text-2xl font-bold tabular-nums">{v}</div>
          </div>
        ))}
      </div>

      <section className="mt-4 rounded-xl border border-line bg-surface p-5 shadow-sm md:p-6" aria-labelledby="seq-h">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="seq-h" className="type-section-title">The sequence</h2>
            <p className="text-xs text-muted-foreground">{slots.length} posts in {groups.length} stages</p>
          </div>
          <Segmented label="Show the sequence as" size="sm" value={view} onChange={setView} options={[
            { value: "seq", label: <><GitCommitHorizontal className="size-4" aria-hidden />Sequence</> },
            { value: "list", label: <><List className="size-4" aria-hidden />List</> },
          ]} />
        </div>
        {posts.isPending ? <Skeleton className="h-48" /> : view === "seq" ? (
          <ol className="grid gap-4 md:grid-cols-[repeat(auto-fit,minmax(200px,1fr))]" aria-label="Stages">
            {groups.map((g, i) => {
              const state: "done" | "now" | "" = c.status === "finished" || g.slots.every((x) => x.post?.status === "published") ? "done" : i === firstNow ? "now" : "";
              const dates = g.slots.filter((s) => s.post).map((s) => s.post!.scheduledAt);
              return (
                <li key={g.step} className="flex min-w-0 flex-col gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className={cn("grid size-7 shrink-0 place-items-center rounded-full border-2 text-xs font-bold", state === "done" ? "border-ok bg-ok text-white" : state === "now" ? "border-brand bg-brand text-brand-on" : "border-line-strong text-muted-foreground")}>
                      {state === "done" ? <Check className="size-3.5" strokeWidth={3} aria-hidden /> : i + 1}
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold">{g.step}{state === "now" && <span className="sr-only"> (now)</span>}</div>
                      <div className="text-xs text-muted-foreground">{g.slots.length} {g.slots.length === 1 ? "post" : "posts"}{dates.length ? ` · ${fmt.date(dates[0], { day: "numeric", month: "short" })}${dates.length > 1 ? ` – ${fmt.date(dates[dates.length - 1], { day: "numeric", month: "short" })}` : ""}` : ""}</div>
                    </div>
                  </div>
                  {g.slots.map((s, k) => s.post ? (
                    <div key={s.post.id}>
                      <PostCard post={s.post} products={prods} when={fmt.when(s.post.scheduledAt)} onClick={() => router.push(`/app/studio/${s.post!.id}`)} aria-label={`${s.post.title}, ${fmt.when(s.post.scheduledAt)}`} />
                      {s.post.note && <p className="mt-1 rounded-sm bg-warn-tint px-2 py-1 text-xs text-warn-ink">{s.post.note}</p>}
                      {s.post.plan?.why && s.post.status === "idea" && <p className="mt-1 px-1 text-xs text-muted-foreground"><span className="font-semibold text-ink-2">Why: </span>{s.post.plan.why}</p>}
                    </div>
                  ) : c.status === "finished" ? (
                    <div key={`done-${k}`} className="flex items-center gap-2 rounded-md bg-sunken p-2.5 text-sm"><CheckCircle2 className="size-4 text-ok" aria-hidden /><b>{g.step}</b><span className="text-muted-foreground">Published</span></div>
                  ) : (
                    <div key={`empty-${k}`} className="rounded-md border border-dashed border-line-strong p-3 text-xs text-muted-foreground">
                      <b className="flex items-center gap-1 text-sm text-ink-2"><Sparkles className="size-4" aria-hidden />Not written yet</b>{halt ?? "The AI drafts it 2 days before."}
                    </div>
                  ))}
                </li>
              );
            })}
          </ol>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-sm">
              <caption className="sr-only">Campaign posts</caption>
              <thead className="border-b border-line text-left text-xs text-muted-foreground">
                <tr><th className="py-2 pr-3 font-semibold">When</th><th className="py-2 pr-3 font-semibold">Stage</th><th className="py-2 pr-3 font-semibold">Post</th><th className="py-2 pr-3 font-semibold">Platforms</th><th className="py-2 font-semibold">Status</th></tr>
              </thead>
              <tbody>
                {slots.map((s, i) => (
                  <tr key={s.post?.id ?? `e${i}`} className="border-b border-line last:border-0">
                    <td className="py-2.5 pr-3 tabular-nums">{s.post ? fmt.when(s.post.scheduledAt) : "–"}</td>
                    <td className="py-2.5 pr-3"><span className={cn("rounded-[6px] px-1.5 py-0.5 text-[11px] font-bold", STEP_TONE[s.step])}>{s.step}</span></td>
                    <td className="py-2.5 pr-3">{s.post ? <Link href={`/app/studio/${s.post.id}`} className="font-semibold hover:underline">{s.post.title}</Link> : <span className="text-muted-foreground">Not written yet</span>}</td>
                    <td className="py-2.5 pr-3">{s.post && <PlatformStack ids={s.post.platforms} />}</td>
                    <td className="py-2.5">{s.post ? <StatusText status={s.post.status} /> : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="mt-4 rounded-xl border border-line bg-surface p-5 shadow-sm md:p-6" aria-labelledby="prods-h">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div><h2 id="prods-h" className="type-section-title">{kind.words.campaign.inIt}</h2><p className="text-xs text-muted-foreground">{kind.words.campaign.inItHint}</p></div>
          <Button variant="quiet" size="sm" asChild><Link href="/app/brand?tab=products">{kind.words.name}<ArrowRight aria-hidden /></Link></Button>
        </div>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {c.productIds.map((pid) => {
            const p = prods.find((x) => x.id === pid);
            if (!p) return null;
            const oos = kind.product.stock && isOutOfStock(p);
            return (
              <li key={pid} className={cn("overflow-hidden rounded-md border border-line bg-surface", oos && "bg-sunken")}>
                {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
                <img src={productArt(p)} alt="" className={cn("aspect-square w-full object-cover", oos && "opacity-55 grayscale")} />
                <div className="p-2.5">
                  <div className="truncate text-sm font-semibold">{p.name}</div>
                  <div className="flex items-center justify-between gap-1 text-xs">{kind.product.stock ? <><b className="tabular-nums">{fmt.money(p.price)}</b>{oos ? <Badge tone="danger">Swapped out</Badge> : <span className="text-muted-foreground">{p.stock == null ? "Stock not set" : `${p.stock} in stock`}</span>}</>
                    : <><b className="tabular-nums">{priceText(p, fmt.region, kind.id)}</b><span className="text-muted-foreground">{p.linkKind ? LINK_LABEL[p.linkKind] : p.category}</span></>}</div>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      {editing && <EditDialog c={c} onClose={() => setEditing(false)} onSaved={refresh} />}
    </div>
  );
}

function StatusText({ status }: { status: string }) {
  return <span className="capitalize">{status === "review" ? "In review" : status === "reconnect" ? "Needs reconnect" : status}</span>;
}

function EditDialog({ c, onClose, onSaved }: { c: Campaign; onClose: () => void; onSaved: () => void }) {
  const id = useId();
  const [d, setD] = useState({ name: c.name, goal: c.goal, start: c.start, end: c.end });
  const save = useMutation({
    mutationFn: () => api.campaigns.update(c.id, d),
    onSuccess: () => { onSaved(); toast("Campaign saved"); onClose(); },
    onError: (e) => toast.error(e.message),
  });
  const err = !d.name.trim() ? "Give the campaign a name." : d.end < d.start ? "The end date must be on or after the start date." : null;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[min(480px,calc(100vw-32px))]">
        <DialogHeader><DialogTitle>Edit campaign</DialogTitle><DialogDescription>Planned posts move with the new dates the next time the AI plans.</DialogDescription></DialogHeader>
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (!err) save.mutate(); }}>
          <Field label="Name" htmlFor={`${id}-n`} error={!d.name.trim() ? "Give the campaign a name." : null}><Input id={`${id}-n`} value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></Field>
          <Field label="Goal" htmlFor={`${id}-g`}><Input id={`${id}-g`} value={d.goal} onChange={(e) => setD({ ...d, goal: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Starts" htmlFor={`${id}-s`} error={d.end < d.start ? "The end date must be on or after the start date." : null}><Input id={`${id}-s`} type="date" value={d.start} onChange={(e) => setD({ ...d, start: e.target.value })} /></Field>
            <Field label="Ends" htmlFor={`${id}-e`}><Input id={`${id}-e`} type="date" value={d.end} onChange={(e) => setD({ ...d, end: e.target.value })} /></Field>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!!err} loading={save.isPending}>Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
