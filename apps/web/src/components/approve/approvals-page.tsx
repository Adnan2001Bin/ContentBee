"use client";
/* Approvals inbox (wireframe 12): list with Waiting / Changes / Approved / All and platform filter, bulk approve,
   and the post in detail: a preview per platform version, the quality check, and Approve / Edit / Reject (with a
   reason the AI learns from) / New image. Keyboard: A approve, R reject, J/K next and previous.
   (R4) A "Comments" view (?tab=comments): new comments on the own posts with suggested replies (comments-inbox.tsx). */
import { BRAND } from "@contentbee/shared/brand";
import { trendPostLine } from "@contentbee/shared/rules/trend-check";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, CheckCheck, ChevronLeft, ChevronRight, Clapperboard, Clock, ImagePlus, Inbox, OctagonAlert, PenLine, Send, ShieldAlert, Sparkles, TrendingUp, Undo2, Workflow, Wrench, X } from "lucide-react";
import { cn } from "cn";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { GuardedButton, useHalt, useWriteGuard } from "@/components/billing/write-guard";
import { PlatformIcon } from "@/components/platform/platform-icon";
import { StatusBadge } from "@/components/post/status-badge";
import { studioArt } from "@/components/studio/post-editor";
import { NewVideoReady, PostVideo, postVideo } from "@/components/post/post-video";
import { CaptionOptions } from "@/components/studio/caption-options";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Alert, Chip, Kbd, WorkspaceLogo } from "@/components/ui/misc";
import { ScoreRing } from "@/components/ui/score-ring";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { inInbox, timePassed } from "@/lib/approvals";
import { useAccounts, useCampaigns, useCan, useProducts, useRegionFmt, useWorkPlatforms, useWorkspace } from "@/lib/api/hooks";
import { workspaceLabel } from "@contentbee/shared/rules/initials";
import { inSentence, type RegionFmt } from "@contentbee/shared/rules/region";
import { approvalTimePassed, waitingForApproval } from "@contentbee/shared/rules/posts";
import { languages } from "@contentbee/shared/markets/languages";
import type { LanguageCode } from "@contentbee/shared/markets/types";
import type { ContentItem, Product, Workspace } from "@contentbee/shared/types";
import { registry } from "@contentbee/shared/platforms/registry";
import { defaultRatio, videoRatio } from "@contentbee/shared/rules/studio";
import { isVideoFormat, WAITING_FOR_VIDEO } from "@contentbee/shared/rules/own-video";
import { imageHeadline, imageLabel, imageTip } from "@contentbee/shared/rules/images";
import { FORMAT_LABEL, type PlatformId, type PlatformManifest } from "@contentbee/shared/platforms/types";
import { CommentsInbox, useOpenComments } from "./comments-inbox";
import { PlaybookChoices } from "@/components/post/playbook-choices";
import { kindOf } from "@/lib/kind";
import { imageEngineOn, needOf, textPostOf, warningsOf } from "@/lib/own-photo";
import { shownPrice } from "@contentbee/shared/rules/business-kind";
import { rejectReasons } from "@contentbee/shared/rules/telegram";
import { needAction, needBadge, needText, PHOTO_FIX } from "@contentbee/shared/rules/own-photo";

type Filter = "waiting" | "changes" | "approved" | "all";
const inFilter = (p: ContentItem, f: Filter) =>
  f === "waiting" ? waitingForApproval(p)
    : f === "changes" ? p.changesRequested && ["review", "draft"].includes(p.status)
      : f === "approved" ? ["approved", "scheduled"].includes(p.status)
        : ["review", "approved", "scheduled"].includes(p.status) || p.changesRequested;

export function ApprovalsPage() {
  const qc = useQueryClient();
  const posts = useQuery({ queryKey: ["posts", "approvals"], queryFn: () => api.posts.list({}) });
  const ws = useWorkspace();
  const products = useProducts();
  const fmt = useRegionFmt();
  const [filter, setFilter] = useState<Filter>("waiting");
  const [pf, setPf] = useState<PlatformId | "">("");
  // (R3) "Open in Approvals" (the trend check's extra post) opens that post: ?post=<id>, until another post is picked
  const params = useSearchParams();
  const asked = params.get("post");
  // (R4) Posts or Comments (?tab=comments opens the comments, e.g. from a notice or Telegram)
  const [view, setView] = useState<"posts" | "comments">(params.get("tab") === "comments" ? "comments" : "posts");
  const openComments = useOpenComments();
  const [picked, setCur] = useState<string | null>(null);
  const cur = picked ?? asked;
  const [sel, setSel] = useState<Set<string>>(new Set());
  const refresh = () => qc.invalidateQueries({ queryKey: ["posts"] });
  const halt = useHalt();

  // A3 fixes: a post that still needs a person (waiting, or changes asked) stays in its tab even when its time has
  // passed, marked "Time passed"; it asks for a new time instead of an approval. Other past posts are history.
  const all = (posts.data ?? []).filter((p) => inInbox(p, fmt?.today ?? ""));
  const platforms = useWorkPlatforms({ seen: all.flatMap((p) => p.platforms) });
  const list = all.filter((p) => inFilter(p, filter) && (!pf || p.platforms.includes(pf)));
  const waiting = all.filter(waitingForApproval).length;
  const changes = all.filter((p) => inFilter(p, "changes")).length;
  const current = list.find((p) => p.id === cur) ?? list[0] ?? null;
  const selectable = list.filter((p) => waitingForApproval(p) && !p.issues?.length && !approvalTimePassed(p, fmt?.nowWall ?? "") && needOf(p, ws.data)?.kind !== "photo" && needOf(p, ws.data)?.kind !== "photo_or_video");

  const bulk = useMutation({
    mutationFn: () => api.posts.approveMany([...sel]),
    onSuccess: ({ approved, skipped }) => {
      setSel(new Set());
      void refresh();
      toast(`${approved} post${approved === 1 ? "" : "s"} approved`, { description: skipped.length ? `Skipped: ${skipped.join(", ")}` : undefined, icon: <CheckCheck className="size-4" /> });
    },
    onError: (e) => toast.error(e.message),
  });

  const telegramLast = useQuery({ queryKey: ["audit"], queryFn: api.audit.list, select: (a) => a.find((e) => e.via === "telegram" && e.at.startsWith(fmt?.today ?? "-")) });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-xs font-semibold tracking-[.08em] text-brand-text uppercase">Approve</div>
          <h1 className="mt-1 font-heading text-[30px] leading-tight font-semibold tracking-tight max-md:text-2xl">Approvals</h1>
          <p className="mt-1 text-muted-foreground" aria-live="polite">{posts.data ? (waiting ? `${waiting} post${waiting === 1 ? " is" : "s are"} waiting. ${halt ?? "Approve here or on Telegram."}` : "Nothing is waiting.") : " "}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" asChild><Link href="/app/telegram"><Send aria-hidden />Telegram preview</Link></Button>
          <Button variant="ghost" asChild><Link href="/app/automation"><Workflow aria-hidden />Approval rules</Link></Button>
        </div>
      </div>

      <Segmented label="Approve" size="sm" value={view} onChange={setView} className="w-fit" options={[
        { value: "posts", label: <>Posts <Count n={waiting} /></> },
        { value: "comments", label: <>Comments <Count n={openComments} /></> },
      ]} />

      {view === "comments" ? <CommentsInbox /> : <>
      {telegramLast.data && (
        // (A7.5 browser test) the entry may name Telegram itself ("Linked Telegram"): never "… Telegram on Telegram"
        <Alert tone="info" icon={<Send />}><b>{/telegram/i.test(telegramLast.data.what) ? telegramLast.data.what : `${telegramLast.data.what} on Telegram`}</b> · {fmt?.time(telegramLast.data.at)}</Alert>
      )}

      {posts.isError ? (
        <Card pad="lg"><ErrorState title="Approvals didn't load" body="You can still approve on Telegram." onRetry={() => void posts.refetch()} /></Card>
      ) : !posts.data || !ws.data || !products.data || !fmt ? (
        <div role="status" aria-busy="true" aria-label="Loading approvals" className="grid gap-4 lg:grid-cols-[380px_1fr]"><Skeleton className="h-[520px]" /><Skeleton className="h-[520px]" /></div>
      ) : !all.some((p) => inFilter(p, "all")) ? (
        <Card pad="lg"><EmptyState title="All caught up 🎉" body="Nothing is waiting for you." action={<Button variant="ghost" asChild><Link href="/app/calendar">See the calendar</Link></Button>} /></Card>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[380px_1fr]">
          <Card pad="none" className="overflow-hidden" role="region" aria-label="Inbox">
            <div className="flex flex-col gap-2.5 border-b border-line p-3.5">
              <Segmented label="Show" size="sm" value={filter} onChange={(f) => { setFilter(f); setSel(new Set()); setCur(null); }} className="w-full" options={[
                { value: "waiting", label: <>Waiting <Count n={waiting} /></> },
                { value: "changes", label: <>Changes <Count n={changes} quiet /></> },
                { value: "approved", label: "Approved" },
                { value: "all", label: "All" },
              ]} />
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Platform">
                <Chip selected={!pf} onClick={() => setPf("")}>All</Chip>
                {platforms.map((m) => <Chip key={m.id} selected={pf === m.id} onClick={() => setPf(pf === m.id ? "" : m.id)}><PlatformIcon id={m.id} />{m.name}</Chip>)}
              </div>
            </div>
            {selectable.length > 0 && (
              <div className="flex items-center gap-2.5 border-b border-line bg-sunken/60 px-3.5 py-2">
                <input type="checkbox" className="size-4 accent-[var(--ink)]" aria-label="Select all" checked={sel.size > 0 && sel.size === selectable.length}
                  ref={(el) => { if (el) el.indeterminate = sel.size > 0 && sel.size < selectable.length; }}
                  onChange={() => setSel(sel.size === selectable.length ? new Set() : new Set(selectable.map((p) => p.id)))} />
                <span className="flex-1 text-sm text-muted-foreground">{sel.size ? `${sel.size} selected` : "Select all"}</span>
                <GuardedButton size="sm" disabled={!sel.size} loading={bulk.isPending} onClick={() => bulk.mutate()}><CheckCheck aria-hidden />Approve selected</GuardedButton>
              </div>
            )}
            <ul className="max-h-[640px] overflow-y-auto max-lg:max-h-none" aria-label="Posts">
              {list.length ? list.map((p) => (
                <li key={p.id} className={cn("flex items-center gap-3 border-b border-line px-3.5 py-3 last:border-0", current?.id === p.id && "bg-brand-tint")}>
                  {selectable.includes(p) ? (
                    <input type="checkbox" className="size-4 shrink-0 accent-[var(--ink)]" aria-label={`Select ${p.title}`} checked={sel.has(p.id)}
                      onChange={() => { const n = new Set(sel); if (n.has(p.id)) n.delete(p.id); else n.add(p.id); setSel(n); }} />
                  ) : <span className="w-4 shrink-0" />}
                  <button type="button" onClick={() => setCur(p.id)} aria-current={current?.id === p.id ? "true" : undefined} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                    {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
                    <img src={studioArt(p, products.data, 0, undefined, true)} alt="" className="size-12 shrink-0 rounded-sm object-cover" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground"><span>{timePassed(p, fmt.nowWall) ? <span className="font-semibold text-danger-ink">Time passed</span> : fmt.when(p.scheduledAt)}</span><span className="flex -space-x-1">{p.platforms.map((x) => <PlatformIcon key={x} id={x} />)}</span></span>
                      <span className="my-0.5 block truncate text-sm font-semibold">{p.title}</span>
                      <span className="flex items-center justify-between gap-2"><span className="flex items-center gap-1.5"><StatusBadge status={p.status} changesRequested={p.changesRequested} />{p.status === "review" && needOf(p, ws.data) && needOf(p, ws.data)!.kind !== "video" && <Badge tone="warn" data-testid="need-badge"><ImagePlus aria-hidden />{needBadge(needOf(p, ws.data)!)}</Badge>}</span>{p.score != null && <span className={cn("text-xs font-bold tabular-nums", p.score >= 90 ? "text-ok-ink" : p.score >= 80 ? "text-warn-ink" : "text-danger-ink")}>Q {p.score}</span>}</span>
                    </span>
                  </button>
                </li>
              )) : <li className="px-4 py-10 text-center text-sm text-muted-foreground">Nothing here. Try another filter.</li>}
            </ul>
          </Card>
          {current ? (
            <Detail key={current.id} p={current} list={list} onGo={setCur} ws={ws.data} products={products.data} fmt={fmt} onDone={() => void refresh()} />
          ) : (
            <Card pad="lg"><EmptyState title="All caught up 🎉" body="Nothing in this list." /></Card>
          )}
        </div>
      )}
      </>}
    </div>
  );
}

function Count({ n, quiet }: { n: number; quiet?: boolean }) {
  return <span className={cn("ml-1 rounded-full px-1.5 text-[11px] tabular-nums", quiet ? "bg-line text-ink-2" : "bg-brand text-brand-on")}>{n}</span>;
}

function Detail({ p, list, onGo, ws, products, fmt, onDone }: { p: ContentItem; list: ContentItem[]; onGo: (id: string) => void; ws: Workspace; products: Product[]; fmt: RegionFmt; onDone: () => void }) {
  const campaigns = useCampaigns();
  const accounts = useAccounts();
  const checks = useQuery({ queryKey: ["posts", "checks", p.id], queryFn: () => api.posts.qualityChecks(p.id) });
  const [rejecting, setRejecting] = useState(false);
  const [reasons, setReasons] = useState<string[]>([]);
  const [lang, setLang] = useState<LanguageCode>(ws.languages.default);
  const [seed, setSeed] = useState(p.imageSeed ?? 0);
  // (I1) engine images only while the server's image engine is on; off, the post shows the owner's own photos
  const engineOn = imageEngineOn(ws);
  const [aiImage, setAiImage] = useState(engineOn ? (p.image ?? null) : null);
  const need = p.status === "review" ? needOf(p, ws) : null;
  const photoNeed = need && need.kind !== "video" ? need : null;
  const textPost = textPostOf(p);
  const warnings = warningsOf(p, ws);
  const approveRef = useRef<HTMLButtonElement>(null);
  const i = list.findIndex((x) => x.id === p.id);
  const camp = campaigns.data?.find((c) => c.id === p.campaignId);
  const product = p.productId ? products.find((x) => x.id === p.productId) : undefined;
  const late = approvalTimePassed(p, fmt.nowWall);
  const canApprove = p.status === "review" && !p.changesRequested && !p.issues?.length && !late && !photoNeed;
  const fixFirst = p.status === "review" && (p.changesRequested || !!p.issues?.length || late);

  const approve = useMutation({
    mutationFn: () => api.posts.approve(p.id),
    onSuccess: () => { onDone(); toast(`Approved · publishes ${inSentence(fmt.when(p.scheduledAt))}`, { icon: <Check className="size-4" /> }); if (list[i + 1]) onGo(list[i + 1].id); },
    onError: (e) => toast.error(e.message),
  });
  const reject = useMutation({
    mutationFn: () => api.posts.reject(p.id, reasons.join(", ")),
    onSuccess: () => { onDone(); toast("Sent back. The AI will make a new version.", { icon: <Undo2 className="size-4" /> }); },
    onError: (e) => toast.error(e.message),
  });
  // (I1) approved without the photo: a text post on the platforms that take one (the note said which before the tap)
  const asText = useMutation({
    mutationFn: () => api.posts.approveWithoutMedia(p.id),
    onSuccess: (item) => { onDone(); toast(`Approved as a text post · ${item.platforms.map((x) => registry.manifest(x).name).join(", ")}`, { description: textPost.note, icon: <Check className="size-4" /> }); if (list[i + 1]) onGo(list[i + 1].id); },
    onError: (e) => toast.error(e.message),
  });
  const undo = useMutation({
    mutationFn: () => api.posts.unapprove(p.id),
    onSuccess: () => { onDone(); toast("Moved back to review", { icon: <Undo2 className="size-4" /> }); },
    onError: (e) => toast.error(e.message),
  });
  // A2: swap the caption for another of the AI's options with one tap (the same save as the editor's).
  const canEdit = useCan("edit");
  // read-only, suspended or viewed as the customer: every decision here is off and says why
  const { block, tell } = useWriteGuard();
  const halt = useHalt();
  const kind = kindOf(ws.category);
  const [optPf, setOptPf] = useState<PlatformId>(p.platforms[0]);
  const use = useMutation({
    mutationFn: (index: number) => api.posts.useOption(p.id, { platform: optPf, lang, index }),
    onSuccess: () => { onDone(); toast("Caption changed", { icon: <Check className="size-4" /> }); },
    onError: (e) => toast.error(e.message),
  });
  const optSet = p.ai?.versions[optPf]?.captions[lang];
  const optCurrent = p.versions?.[optPf]?.captions[lang] ?? p.captions[lang] ?? "";
  const newImage = useMutation({
    mutationFn: () => api.posts.newImage(p.id),
    onSuccess: (item) => { setSeed(item.imageSeed ?? 0); setAiImage(item.image ?? null); onDone(); toast(item.image ? imageHeadline(item.image) : "New image made", { description: item.image ? imageLabel(item.image) : product ? "Same product, new background." : undefined, icon: <Sparkles className="size-4" /> }); },
    onError: (e) => toast.error(e.message),
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [role=dialog]") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (block && p.status === "review" && (e.key === "a" || e.key === "r")) { e.preventDefault(); tell(); }
      else if (e.key === "a" && canApprove && !approve.isPending) { e.preventDefault(); approve.mutate(); }
      else if (e.key === "r" && p.status === "review") { e.preventDefault(); setRejecting(true); }
      else if ((e.key === "j" || e.key === "k") && list.length) { e.preventDefault(); const n = list[Math.max(0, Math.min(list.length - 1, i + (e.key === "j" ? 1 : -1)))]; onGo(n.id); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [block, tell, canApprove, approve, p.status, list, i, onGo]);

  // (A8 browser test) a reel shows its video, never the old still. (V1, owner decision 2026-12-20) ContentBee doesn't
  // make videos: the owner's own video plays here; no "New video". A newer render (only with the video maker switched
  // on) still waits for a person.
  const vid = postVideo(p);
  const isReel = isVideoFormat(p.format) || !!p.hasVideo;
  const candidate = vid && p.newVideo ? p.newVideo : null;
  const shape = (m: PlatformManifest) => (vid?.own && vid.width && vid.height ? `${vid.width}:${vid.height}` : videoRatio(m, vid) ?? "9:16");
  const capLangs = ws.languages.captions.filter((l) => p.captions[l]?.trim());
  const art = (ratio?: string) => studioArt({ ...p, imageSeed: seed, image: aiImage }, products, 0, ratio);

  return (
    <Card pad="none" className="min-w-0" role="region" aria-label="Post details">
      <div className="flex items-center justify-between gap-2 px-5 pt-4 lg:hidden">
        <Button size="sm" variant="ghost" disabled={i <= 0} onClick={() => onGo(list[i - 1].id)}><ChevronLeft aria-hidden />Previous</Button>
        <span className="text-sm text-muted-foreground">{i + 1} of {list.length}</span>
        <Button size="sm" variant="ghost" disabled={i >= list.length - 1} onClick={() => onGo(list[i + 1].id)}>Next<ChevronRight aria-hidden /></Button>
      </div>
      <div className="flex flex-wrap items-start justify-between gap-4 px-5 pt-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={p.status} changesRequested={p.changesRequested} />
            {camp && <Badge tone="brand">{p.step ? `${p.step} · ` : ""}{camp.name}</Badge>}
            <span className="text-xs text-muted-foreground">{FORMAT_LABEL[p.format]} · {fmt.when(p.scheduledAt)}</span>
          </div>
          <h2 className="mt-2 text-[22px] leading-tight font-semibold">{p.title}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{product ? [`${kind.words.item.title}: ${product.name}`, shownPrice(product, ws.region, kind.id)].filter(Boolean).join(" · ") : `No ${kind.words.one}`}</p>
        </div>
        {p.score != null && (
          <div className="flex items-center gap-3"><ScoreRing score={p.score} size="lg" /><span className="text-sm"><b>Quality {p.score}</b><br /><span className="text-muted-foreground">{p.score >= 90 ? "Ready to go" : p.score >= 80 ? "Check the warnings" : "Fix first"}</span></span></div>
        )}
      </div>
      {(p.changesRequested || p.issues?.length) ? (
        <Alert tone="danger" icon={<OctagonAlert />} className="mx-5 mt-4"><b>Changes asked for:</b> {p.issues?.length ? p.issues.join(" · ") : "see the notes in the editor"}.</Alert>
      ) : null}
      {late && p.status === "review" ? (
        <Alert tone="warn" icon={<Clock />} className="mx-5 mt-4"><b>Its time passed:</b> it was planned for {fmt.when(p.scheduledAt)}. Pick a new time in the editor, then approve it.</Alert>
      ) : null}
      {/* (I1) the post waits for the owner's photo: add it, or approve it as a text post where the platforms take one */}
      {photoNeed ? (
        <Alert tone="warn" icon={<ImagePlus />} className="mx-5 mt-4" data-testid="needs-photo">
          <b>{needText(photoNeed)}</b> Add your own photo: {BRAND.name} posts it exactly as you upload it.{" "}
          {textPost.ok ? <>Or approve it without one: {textPost.note}</> : textPost.note}
        </Alert>
      ) : null}
      {warnings.length ? (
        <Alert tone="warn" icon={<AlertTriangle />} className="mx-5 mt-4" data-testid="photo-warnings">
          {[...new Set(warnings.map((w) => w.text))].map((t) => <span key={t} className="block">{t}</span>)}
          <span className="mt-1 block text-xs">{PHOTO_FIX}</span>
        </Alert>
      ) : null}
      {/* (R3) the trend check's extra post: which trend, where it was seen, and that it is the approver's call */}
      {p.plan?.trend ? (
        <Alert tone="ai" icon={<TrendingUp className="text-ai-ink" />} className="mx-5 mt-4" data-testid="trend-post">
          <b>{trendPostLine(p.plan.trend)}</b>
          {p.plan.why && <span className="mt-1 block">{p.plan.why}</span>}
          {p.plan.trend.evidence.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs">{p.plan.trend.evidence.map((e) => <li key={e}>{e}</li>)}</ul>}
        </Alert>
      ) : null}
      {/* (R4) the reach playbook's choices for this post (reasons and labels) */}
      <PlaybookChoices playbook={p.plan?.playbook} className="mx-5 mt-4" />
      {/* A3: the quality gate's AI reviewer asks a person to look (Autopilot held it). */}
      {p.review?.needsPerson ? (
        <Alert tone="warn" icon={<ShieldAlert />} className="mx-5 mt-4"><b>Needs a person:</b> {p.review.reasons.slice(0, 3).join(" ")}</Alert>
      ) : null}

      <div className="grid gap-5 p-5 xl:grid-cols-[1fr_280px]">
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold text-muted-foreground">How it will look · {p.platforms.length} version{p.platforms.length > 1 ? "s" : ""}</span>
            {capLangs.length > 1 && <Segmented label="Caption language" size="sm" value={lang} onChange={setLang} options={capLangs.map((l) => ({ value: l, label: languages.get(l).native }))} />}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {p.platforms.map((pid) => {
              const m = registry.manifest(pid);
              const acct = accounts.data?.find((a) => a.platform === pid);
              const v = p.versions?.[pid];
              const cap = (v?.captions[lang] ?? p.captions[lang] ?? "") || p.captions[ws.languages.default] || "";
              const tags = v?.hashtags ?? ws.brand.hashtags.slice(0, Math.min(3, m.text.hashtagsAdvised ?? 3));
              return (
                <figure key={pid} className="overflow-hidden rounded-lg border border-line bg-surface" aria-label={`${m.name} preview`}>
                  <div className="flex items-center gap-2 px-3 py-2">
                    <WorkspaceLogo initials={ws.initials} color={ws.color} size="sm" className="rounded-full" />
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold">{acct ? (acct.handle.startsWith("@") ? acct.handle.slice(1) : acct.name) : workspaceLabel(ws.name)}</span>
                    <PlatformIcon id={pid} />
                  </div>
                  {p.format !== "text" && (vid ? <PostVideo video={vid} label={`${m.name} ${vid.own ? "video" : "reel"}`} className="w-full" style={{ aspectRatio: shape(m).replace(":", "/") }} /> : (
                    // eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL
                    <img src={art(p.versions?.[pid]?.ratio ?? defaultRatio(m))} alt="" className="w-full object-cover" style={{ aspectRatio: p.format === "reel" || p.format === "story" ? "9/14" : (m.media.image?.ratios ?? []).includes("4:5") ? "4/5" : "1/1" }} />
                  ))}
                  <figcaption lang={lang} className="px-3 py-2.5 text-sm whitespace-pre-line">{cap}{tags.length > 0 && <span className="text-info-ink"> {tags.join(" ")}</span>}</figcaption>
                </figure>
              );
            })}
          </div>
          {vid ? <p className="mt-2 text-xs text-muted-foreground" data-testid="video-label"><Clapperboard className="mr-1 inline size-3.5" aria-hidden />{vid.label}</p>
            : aiImage && p.format !== "text" && !isReel && <p className="mt-2 text-xs text-muted-foreground" data-testid="image-label">{imageLabel(aiImage)}</p>}
          {/* (A7.5 browser test) the photo tip (the workspace language's words; never blocking) */}
          {!vid && aiImage && p.format !== "text" && !isReel && imageTip(aiImage) && <p className="mt-1 text-xs text-muted-foreground" data-testid="image-tip"><b className="font-medium text-ink">Tip for a better photo:</b> {imageTip(aiImage)}</p>}
          {vid && candidate?.src && <NewVideoReady postId={p.id} video={candidate} canEdit={canEdit && !block} onDone={onDone} />}
          {isReel && !vid && p.format !== "text" && <p className="mt-2 text-xs text-muted-foreground" data-testid="needs-video"><Clapperboard className="mr-1 inline size-3.5" aria-hidden />{WAITING_FOR_VIDEO}</p>}
          {optSet && optSet.options.length > 1 && canEdit && ["review", "draft", "approved", "scheduled"].includes(p.status) && (
            <details className="mt-3 rounded-md bg-sunken p-3.5">
              <summary className="cursor-pointer text-sm font-semibold">Other captions the AI wrote ({optSet.options.length})</summary>
              {p.platforms.length > 1 && (
                <Segmented label="Options for" size="sm" className="mt-2" value={optPf} onChange={setOptPf} options={p.platforms.map((pid) => ({ value: pid, label: <><PlatformIcon id={pid} size="sm" />{registry.manifest(pid).name}</> }))} />
              )}
              <div className="mt-2"><CaptionOptions set={optSet} current={optCurrent} lang={lang} disabled={use.isPending || !!block} onUse={(i) => use.mutate(i)} /></div>
            </details>
          )}
        </div>
        <div className="flex flex-col gap-3">
          <div className="rounded-md bg-sunken p-3.5">
            <div className="mb-1.5 flex items-center justify-between"><b className="text-sm">Quality check</b><Link href={`/app/studio/${p.id}`} className="text-xs font-semibold text-brand-text hover:underline">Details</Link></div>
            <ul className="flex flex-col gap-1.5 text-[13px]" aria-label="Checks">
              {(checks.data?.length ? checks.data : [{ label: "Checked when it was made", status: "pass" as const }]).map((c) => (
                <li key={c.label} className="flex items-start gap-2">
                  <span className={cn("mt-0.5 grid size-4 shrink-0 place-items-center rounded-full", c.status === "pass" ? "bg-ok-tint text-ok-ink" : c.status === "warn" ? "bg-warn-tint text-warn-ink" : "bg-danger-tint text-danger-ink")}>{c.status === "fail" ? <X className="size-3" aria-hidden /> : <Check className="size-3" aria-hidden />}</span>
                  <span>{c.label}{c.note && <span className="block text-xs text-muted-foreground">{c.note}</span>}<span className="sr-only"> ({c.status === "pass" ? "passed" : c.status === "warn" ? "warning" : "failed"})</span></span>
                </li>
              ))}
            </ul>
          </div>
          <p className="hidden items-center gap-1.5 text-xs text-muted-foreground lg:flex"><Kbd>A</Kbd>approve <Kbd>R</Kbd>reject <Kbd>J</Kbd><Kbd>K</Kbd>next</p>
        </div>
      </div>

      {rejecting && (
        <div className="px-5 pb-4">
          <fieldset className="rounded-md bg-sunken p-3.5">
            <legend className="sr-only">Why are you rejecting it?</legend>
            <b className="text-sm">What&apos;s wrong? <span className="font-normal text-muted-foreground">The AI learns from it.</span></b>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {rejectReasons(ws.category).map((r) => <Chip key={r} selected={reasons.includes(r)} onClick={() => setReasons(reasons.includes(r) ? reasons.filter((x) => x !== r) : [...reasons, r])}>{r}</Chip>)}
            </div>
            <div className="mt-3 flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => { setRejecting(false); setReasons([]); }}>Cancel</Button>
              <GuardedButton size="sm" variant="danger" loading={reject.isPending} onClick={() => reject.mutate()}>Reject and send back</GuardedButton>
            </div>
          </fieldset>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3.5">
        {p.status === "review" ? (
          <>
            {photoNeed ? (
              <>
                <GuardedButton asChild><Link href={`/app/studio/${p.id}`}><ImagePlus aria-hidden />{needAction(photoNeed)}</Link></GuardedButton>
                {textPost.ok && <GuardedButton variant="ghost" onClick={() => asText.mutate()} loading={asText.isPending} aria-describedby={`text-post-${p.id}`}><Check aria-hidden />Approve as text post</GuardedButton>}
                <span id={`text-post-${p.id}`} className="sr-only">{textPost.note}</span>
              </>
            ) : fixFirst ? (
              <GuardedButton asChild><Link href={`/app/studio/${p.id}`}>{late && !p.changesRequested && !p.issues?.length ? <><Clock aria-hidden />Pick a new time</> : <><Wrench aria-hidden />Fix in editor</>}</Link></GuardedButton>
            ) : (
              <GuardedButton ref={approveRef} onClick={() => approve.mutate()} loading={approve.isPending} disabled={!canApprove}><Check aria-hidden />Approve</GuardedButton>
            )}
            <Button variant="ghost" asChild><Link href={`/app/studio/${p.id}`}><PenLine aria-hidden />Edit</Link></Button>
            {engineOn && !isReel && p.productId && <GuardedButton variant="quiet" onClick={() => newImage.mutate()} loading={newImage.isPending}><Sparkles aria-hidden />Another image</GuardedButton>}
            <GuardedButton variant="danger-ghost" className="ml-auto" onClick={() => setRejecting(true)} disabled={rejecting}><X aria-hidden />Reject</GuardedButton>
          </>
        ) : ["approved", "scheduled"].includes(p.status) ? (
          <>
            <Badge tone="teal" dot>Approved</Badge>
            <span className="flex-1 text-sm text-muted-foreground">{halt ?? `Publishes ${inSentence(fmt.when(p.scheduledAt))}.`}</span>
            <GuardedButton size="sm" variant="ghost" onClick={() => undo.mutate()} loading={undo.isPending}><Undo2 aria-hidden />Undo approval</GuardedButton>
          </>
        ) : (
          <>
            <span className="flex-1 text-sm text-muted-foreground"><Inbox className="mr-1 inline size-4" aria-hidden />Sent back. The AI is making a new version.</span>
            <Button size="sm" variant="ghost" asChild><Link href={`/app/studio/${p.id}`}><PenLine aria-hidden />Open in editor</Link></Button>
          </>
        )}
      </div>
    </Card>
  );
}
