"use client";
/* Post details from the calendar: preview per platform, quality score, move (keyboard-friendly), delete with Undo,
   approve, and a link to the studio. */
import { BRAND } from "@contentbee/shared/brand";
import { trendPostLine } from "@contentbee/shared/rules/trend-check";
import { GIVEAWAY_MISSING } from "@contentbee/shared/rules/facts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, FlaskConical, ImagePlus, Info, Move, PenLine, Sparkles, Trash2, TrendingUp } from "lucide-react";
import { needOf, textPostOf, warningsOf } from "@/lib/own-photo";
import { needAction, needText, PHOTO_FIX } from "@contentbee/shared/rules/own-photo";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { GuardedButton, useHalt, useWriteGuard } from "@/components/billing/write-guard";
import { PlatformIcon } from "@/components/platform/platform-icon";
import { StatusBadge } from "@/components/post/status-badge";
import { PlaybookChoices } from "@/components/post/playbook-choices";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Alert, WorkspaceLogo } from "@/components/ui/misc";
import { NativeSelect } from "@/components/ui/native-select";
import { Segmented } from "@/components/ui/segmented";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { useAccounts, useCan, useWorkspace } from "@/lib/api/hooks";
import { type ArtProduct } from "@/lib/product-art";
import { studioArt } from "@/components/studio/post-editor";
import { PostVideo, postVideo } from "@/components/post/post-video";
import { videoRatio } from "@contentbee/shared/rules/studio";
import { workspaceLabel } from "@contentbee/shared/rules/initials";
import type { RegionFmt } from "@contentbee/shared/rules/region";
import { useMediaQuery } from "@/lib/use-media";
import { registry } from "@contentbee/shared/platforms/registry";
import { FORMAT_LABEL, type PlatformId } from "@contentbee/shared/platforms/types";
import type { LanguageCode } from "@contentbee/shared/markets/types";
import type { ContentItem } from "@contentbee/shared/types";
import { fallbackText } from "@contentbee/shared/rules/captions";
import { planFallbackText } from "@contentbee/shared/rules/strategy";
import { WriteButton } from "@/components/ui/write-button";
import { MissedChoices, missedOf } from "@/components/publish/missed-choices";
import { useWritingProgress } from "@/lib/writing";

const HOURS = Array.from({ length: 15 }, (_, i) => i + 8);
const pad = (n: number) => String(n).padStart(2, "0");

export function PostSheet({
  id, fmt, products, campaignName, captionLang, bestOf, onClose, onMove,
}: {
  id: string | null; fmt: RegionFmt; products: ArtProduct[]; campaignName: (id: string | null) => string | undefined;
  captionLang?: LanguageCode; bestOf: (date: string, platforms?: readonly PlatformId[]) => number; onClose: () => void; onMove: (id: string, date: string, hour: number) => void;
}) {
  const wide = useMediaQuery("(min-width: 761px)");
  const post = useQuery({ queryKey: ["posts", "one", id], queryFn: () => api.posts.get(id!), enabled: !!id, retry: false });
  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side={wide ? "right" : "bottom"} className="w-full gap-0 p-0 data-[side=right]:w-[min(480px,100vw)] data-[side=right]:sm:max-w-[480px] max-md:max-h-[92dvh]">
        {post.data && post.data.id === id ? (
          <Body key={post.data.id} p={post.data} fmt={fmt} products={products} campaignName={campaignName} captionLang={captionLang} bestOf={bestOf} onClose={onClose} onMove={onMove} />
        ) : (
          <>
            <SheetHeader className="border-b border-line px-5 py-4"><SheetTitle>Post</SheetTitle><SheetDescription className="sr-only">Loading the post</SheetDescription></SheetHeader>
            <div className="flex flex-col gap-3 p-5" aria-busy="true">
              {post.isError ? <Alert tone="danger" icon={<AlertTriangle />}>{post.error.message}</Alert> : <><Skeleton className="h-6 w-2/3" /><Skeleton className="h-72" /></>}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function Body({ p, fmt, products, campaignName, captionLang, bestOf, onClose, onMove }: {
  p: ContentItem; fmt: RegionFmt; products: ArtProduct[]; campaignName: (id: string | null) => string | undefined; captionLang?: LanguageCode;
  bestOf: (date: string, platforms?: readonly PlatformId[]) => number; onClose: () => void; onMove: (id: string, date: string, hour: number) => void;
}) {
  const qc = useQueryClient();
  const ws = useWorkspace();
  const accounts = useAccounts();
  const [pf, setPf] = useState<PlatformId>(p.platforms[0]);
  const [date, setDate] = useState(p.scheduledAt.slice(0, 10));
  const [hour, setHour] = useState(Number(p.scheduledAt.slice(11, 13)));
  const locked = p.status === "published" || p.status === "publishing";
  const camp = campaignName(p.campaignId);
  const acct = accounts.data?.find((a) => a.platform === pf);
  const caption = (captionLang && p.captions[captionLang]) || Object.values(p.captions).find(Boolean) || "";
  const refresh = () => void qc.invalidateQueries({ queryKey: ["posts"] });

  const router = useRouter();
  const canEdit = useCan("edit");
  const canPublish = useCan("publish");
  const { block } = useWriteGuard();
  const halt = useHalt();
  // (R0) a browser post that missed its time offers Post now / next good time / Skip here too
  const jobs = useQuery({ queryKey: ["jobs"], queryFn: api.publishing.jobs, enabled: p.status === "failed" });
  const missed = canPublish && jobs.data ? missedOf(p, jobs.data) : [];
  // A2: an idea post (no words yet) gets "Write it": the text engine writes it, then the editor opens.
  // While it writes (often 15–20 s) the other buttons that change this post are off, so nothing races the job.
  const progress = useWritingProgress();
  const write = useMutation({
    mutationFn: () => api.posts.generate(p.id, { onProgress: progress.report }),
    onMutate: progress.begin,
    onSettled: progress.end,
    onSuccess: (item) => {
      refresh();
      onClose();
      toast(item.ai?.fallback ? "A simple version was written" : "The AI wrote the post", { description: item.ai?.fallback ? fallbackText(item.ai.fallback, item.ai.capScope) : "Check it in the editor, then send it for approval.", icon: <Sparkles className="size-4" /> });
      router.push(`/app/studio/${p.id}`);
    },
    // A3 fix: a giveaway post without its details opens the editor at the giveaway panel.
    onError: (e) =>
      e.message === GIVEAWAY_MISSING
        ? toast.error(e.message, { action: { label: "Add giveaway details", onClick: () => { onClose(); router.push(`/app/studio/${p.id}#giveaway`); } } })
        : toast.error(e.message),
  });
  const writing = write.isPending;
  const approve = useMutation({
    mutationFn: () => api.posts.approve(p.id),
    onSuccess: () => { refresh(); onClose(); toast(`Approved · ${fmt.when(p.scheduledAt)}`, { icon: <Check className="size-4" /> }); },
    onError: (e) => toast.error(e.message),
  });
  // (I1) what the post still needs from the owner, each platform's photo rules, and the text post when approved without
  const need = locked ? null : needOf(p, ws.data);
  const warnings = warningsOf(p, ws.data);
  const textPost = textPostOf(p);
  const asText = useMutation({
    mutationFn: () => api.posts.approveWithoutMedia(p.id),
    onSuccess: () => { refresh(); onClose(); toast("Approved as a text post", { description: textPost.note, icon: <Check className="size-4" /> }); },
    onError: (e) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: () => api.posts.remove(p.id),
    onSuccess: ({ post, index }) => {
      // (A5 re-test) The post is gone: close first and drop its own query, so nothing asks for it again (a 404).
      onClose();
      qc.removeQueries({ queryKey: ["posts", "one", p.id] });
      void qc.invalidateQueries({ queryKey: ["posts"], predicate: (q) => !(q.queryKey[1] === "one" && q.queryKey[2] === p.id) });
      toast("Post deleted", { action: { label: "Undo", onClick: () => void api.posts.restore(post, index).then(refresh) } });
    },
    onError: (e) => toast.error(e.message),
  });
  const ratio = p.format === "reel" || p.format === "story" ? "9/12" : registry.manifest(pf).id === "instagram" ? "4/5" : "1/1";
  // (A7 browser test) the version's own shape, so the image engine's render shows whole (its text is not cropped)
  // (A8 browser test) the post's video plays (its own shape from the registry)
  const vid = postVideo(p);
  // (V1) the owner's own video keeps its own shape
  const shape = vid ? (vid.own && vid.width && vid.height ? `${vid.width}:${vid.height}` : videoRatio(registry.manifest(pf), vid) ?? "9:16") : p.format === "reel" || p.format === "story" ? "9:16" : p.versions?.[pf]?.ratio ?? ratio.replace("/", ":");

  return (
    <>
      <SheetHeader className="border-b border-line px-5 py-4">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={p.status} changesRequested={p.changesRequested} />
          {camp && <Badge tone="brand">{p.step ? `${p.step} · ` : ""}{camp}</Badge>}
        </div>
        <SheetTitle className="mt-1">{p.title}</SheetTitle>
        <SheetDescription>{fmt.when(p.scheduledAt)} · {FORMAT_LABEL[p.format]}</SheetDescription>
      </SheetHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-5">
        {p.failReason && <Alert tone={p.status === "reconnect" ? "warn" : "danger"} icon={<AlertTriangle />}>{p.failReason}</Alert>}
        {missed.length > 0 && <MissedChoices p={p} onDone={() => { void qc.invalidateQueries({ queryKey: ["posts"] }); void qc.invalidateQueries({ queryKey: ["jobs"] }); }} />}
        {p.note && <Alert tone="info" icon={<Info />}>{p.note}</Alert>}
        {need && (
          <Alert tone="warn" icon={<ImagePlus />} data-testid="needs-photo">
            <b>{needText(need)}</b> {need.kind === "video" ? "Upload your own video in the editor." : <>Add your own photo: {BRAND.name} posts it exactly as you upload it.{p.status === "review" ? <> {textPost.ok ? <>Or approve it without one: {textPost.note}</> : textPost.note}</> : null}</>}
          </Alert>
        )}
        {warnings.length > 0 && (
          <Alert tone="warn" icon={<AlertTriangle />} data-testid="photo-warnings">
            {[...new Set(warnings.map((w) => w.text))].map((t) => <span key={t} className="block">{t}</span>)}
            <span className="mt-1 block text-xs">{PHOTO_FIX}</span>
          </Alert>
        )}
        {/* (A5) Why the planner put this post here (the strategy agent, or the simple plan standing in). */}
        {p.plan?.why && p.status === "idea" && (
          <Alert tone="ai" icon={<Sparkles className="text-ai-ink" />}>
            <b>Why this post: </b>{p.plan.why}{p.plan.by === "rules" && p.plan.fallback ? <> {planFallbackText(p.plan.fallback)}</> : null}
          </Alert>
        )}
        {/* (AWP) ContentBee's automatic weekly plan made it (after the weekly research) */}
        {p.plan?.auto && <p className="flex items-center gap-1.5 text-sm text-ai-ink"><Sparkles className="size-4 shrink-0" aria-hidden /><span><b>Planned by {BRAND.name}</b> automatically after the weekly research.</span></p>}
        {/* (R3) the trend check's extra post (always for a person's approval) */}
        {p.plan?.trend && <p className="flex items-center gap-1.5 text-sm text-ai-ink" data-testid="trend-post"><TrendingUp className="size-4 shrink-0" aria-hidden /><span>{trendPostLine(p.plan.trend)}</span></p>}
        {/* (A9) the week's small experiment: what this post tries (one post is a hint, never proof) */}
        {p.plan?.experiment && <p className="flex items-center gap-1.5 text-sm text-ai-ink" data-testid="experiment"><FlaskConical className="size-4 shrink-0" aria-hidden /><span><b>Experiment:</b> {p.plan.experiment.what} One post is a hint, not proof.</span></p>}
        {/* (R4) the reach playbook's choices, each with its reason and label */}
        <PlaybookChoices playbook={p.plan?.playbook} />
        {p.platforms.length > 1 && (
          <Segmented label="Preview for" size="sm" value={pf} onChange={setPf} options={p.platforms.map((x) => ({ value: x, label: <><PlatformIcon id={x} />{registry.manifest(x).name}</> }))} />
        )}
        <figure className="shrink-0 overflow-hidden rounded-lg border border-line bg-surface" aria-label={`${registry.manifest(pf).name} preview`}>
          <div className="flex items-center gap-2.5 px-3 py-2.5">
            {ws.data && <WorkspaceLogo initials={ws.data.initials} color={ws.data.color} size="sm" className="rounded-full" />}
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold">{acct ? (acct.handle.startsWith("@") ? acct.handle.slice(1) : acct.name) : ws.data && workspaceLabel(ws.data.name)}</div>
              <div className="text-xs text-muted-foreground">{registry.manifest(pf).name} preview</div>
            </div>
            <PlatformIcon id={pf} />
          </div>
          {p.format !== "text" && (vid ? <PostVideo video={vid} label={`${registry.manifest(pf).name} video`} className="w-full" style={{ aspectRatio: shape.replace(":", " / ") }} /> : (
            // eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL
            <img src={studioArt(p, products, 0, shape)} alt="" className="w-full object-cover" style={{ aspectRatio: shape.replace(":", " / ") }} />
          ))}
          {vid && <p className="px-3 pt-2 text-xs text-muted-foreground" data-testid="video-label">{vid.label}</p>}
          <figcaption className="px-3 py-2.5 text-sm whitespace-pre-line">{caption || <span className="text-muted-foreground">{halt ? "No caption yet." : "The AI writes the caption 2 days before. You approve it first."}</span>}</figcaption>
        </figure>
        <div className="flex items-center justify-between text-sm"><span className="text-muted-foreground">Quality check</span><b>{p.score != null ? `${p.score} / 100` : "Not checked yet"}</b></div>

        {!locked && (
          <fieldset className="rounded-md bg-sunken p-3.5">
            <legend className="sr-only">Move this post</legend>
            <div className="mb-2 flex items-center gap-1.5 text-sm font-semibold"><Move className="size-4" aria-hidden />Move</div>
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">Day
                <Input type="date" value={date} min={fmt.today} disabled={!!block} onChange={(e) => setDate(e.target.value)} className="h-9 w-[160px]" />
              </label>
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">Time
                <NativeSelect value={String(hour)} disabled={!!block} onChange={(e) => setHour(Number(e.target.value))} className="h-9 w-[120px]">
                  {HOURS.map((h) => <option key={h} value={h}>{fmt.time(`${date}T${pad(h)}:00`)}{date && h === bestOf(date, p.platforms) ? " · best" : ""}</option>)}
                </NativeSelect>
              </label>
              <GuardedButton size="sm" variant="ghost" className="h-9" disabled={writing || !date || `${date}T${pad(hour)}` === p.scheduledAt.slice(0, 13)} onClick={() => { onMove(p.id, date, hour); onClose(); }}>Move</GuardedButton>
            </div>
            {!block && <p className="mt-2 text-xs text-muted-foreground">Or drag the card to a new time in the week view.</p>}
          </fieldset>
        )}
      </div>
      <SheetFooter className="flex-row flex-wrap items-center gap-2 border-t border-line px-5 py-3.5">
        {!locked && <GuardedButton variant="danger-ghost" className="mr-auto" onClick={() => remove.mutate()} loading={remove.isPending} disabled={writing}><Trash2 aria-hidden />Delete</GuardedButton>}
        {p.status === "review" && !p.changesRequested && !p.issues?.length && !(need && need.kind !== "video") && (
          <GuardedButton variant="ok" onClick={() => approve.mutate()} loading={approve.isPending} disabled={writing}><Check aria-hidden />Approve</GuardedButton>
        )}
        {need && need.kind !== "video" && !writing && <GuardedButton variant="ok" asChild><Link href={`/app/studio/${p.id}`}><ImagePlus aria-hidden />{needAction(need)}</Link></GuardedButton>}
        {need && need.kind !== "video" && p.status === "review" && textPost.ok && (
          <GuardedButton variant="ghost" onClick={() => asText.mutate()} loading={asText.isPending} disabled={writing}><Check aria-hidden />Approve as text post</GuardedButton>
        )}
        {!locked && canEdit && !caption.trim() && (
          block ? <GuardedButton variant="ghost"><Sparkles aria-hidden />Write it</GuardedButton>
            : <WriteButton variant="ghost" writing={writing} pct={progress.pct} onClick={() => write.mutate()}>Write it</WriteButton>
        )}
        {writing ? (
          <Button variant="ink" disabled><PenLine aria-hidden />Edit in studio</Button>
        ) : (
          <Button variant="ink" asChild><Link href={`/app/studio/${p.id}`}><PenLine aria-hidden />Edit in studio</Link></Button>
        )}
      </SheetFooter>
    </>
  );
}
