"use client";
/* Video studio (wireframe 11): make a reel from product photos. Empty → pick a template and make it; then the
   storyboard (scene text is editable), a player, one row of options, the render and "Use video".
   Length limits come from the platform manifests; music is the licensed list from the API.
   (A8) With the video engine the render is a job on the worker: the project says "rendering" with its progress (the
   live stream refreshes it; a slow poll backs it up), then the player plays the real MP4 with its subtitles, and the
   checks and the honest label come from the render. The demo (and the AI off) keeps the simulation. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, Check, CircleX, Clapperboard, CloudCheck, Info, LayoutTemplate, Minus, Music, Pause, Play, RefreshCw, RotateCw, Smartphone, Sparkles, Timer, Volume2, VolumeX } from "lucide-react";
import { cn } from "cn";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { AiSteps, useSteps } from "@/components/ui/ai-steps";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Alert, WorkspaceLogo } from "@/components/ui/misc";
import { NativeSelect } from "@/components/ui/native-select";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { usePosts, useProducts, useRegionFmt, useWorkspace } from "@/lib/api/hooks";
import { productArt } from "@/lib/product-art";
import { studioEditing } from "@/lib/video";
import { workspaceLabel } from "@contentbee/shared/rules/initials";
import { findPrices } from "@contentbee/shared/rules/quality";
import type { ContentItem, Product, VideoProject, VideoTextStyle, Workspace } from "@contentbee/shared/types";
import type { VideoOutput } from "@contentbee/shared/rules/video";
import { registry } from "@contentbee/shared/platforms/registry";

const BG = ["#F6E7DC", "#E6EEF6", "#E8F2EC", "#2B2A33"];
const clock = (t: number) => `0:${String(Math.floor(t)).padStart(2, "0")}`;
const MAKE_STEPS = ["Pick your best photos", "Plan the scenes", "Write the text", "Add music", "Render 1080×1920"];
const TEXT_STYLE: Record<VideoTextStyle, string> = {
  bold: "rounded-md bg-ink/85 px-3 py-2 text-lg font-bold text-white",
  clean: "px-2 text-lg font-semibold text-white [text-shadow:0_1px_8px_rgb(0_0_0/.6)]",
  label: "rounded-full bg-brand px-3 py-1 text-sm font-semibold text-brand-on",
};

export function VideoStudio({ postId }: { postId: string }) {
  if (postId === "new") return <PickPost />;
  return <Studio postId={postId} />;
}

/** /app/studio/new/video: choose which post gets the reel. */
function PickPost() {
  const fmt = useRegionFmt();
  const posts = usePosts({ from: fmt?.nowWall });
  const products = useProducts();
  // (A8 browser test) a post without a product gets a video of its own words, so every open post can have one
  const open = (posts.data ?? []).filter((p) => !["published", "publishing"].includes(p.status)).slice(0, 8);
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <div>
        <div className="text-xs font-semibold tracking-[.08em] text-brand-text uppercase">Video studio</div>
        <h1 className="mt-1 font-heading text-[30px] leading-tight font-semibold tracking-tight max-md:text-2xl">Which post gets a reel?</h1>
        <p className="mt-1 text-muted-foreground">We make a short video from the post&apos;s product photos, or from its words when it has no product.</p>
      </div>
      {posts.isError ? <ErrorState onRetry={() => void posts.refetch()} /> : !posts.data || !products.data ? <Skeleton className="h-64" /> : open.length ? (
        <ul className="grid gap-2.5 sm:grid-cols-2" aria-label="Upcoming posts">
          {open.map((p) => {
            const prod = products.data.find((x) => x.id === p.productId);
            return (
              <li key={p.id}>
                <Link href={`/app/studio/${p.id}/video`} className="flex items-center gap-3 rounded-lg border border-line bg-surface p-3 hover:border-ink-2">
                  {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
                  {prod && <img src={productArt(prod)} alt="" className="size-14 rounded-sm object-cover" />}
                  <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{p.title}</span><span className="text-xs text-muted-foreground">{fmt?.when(p.scheduledAt)}</span></span>
                  {p.hasVideo && <Badge tone="ok"><Clapperboard aria-hidden />Has video</Badge>}
                </Link>
              </li>
            );
          })}
        </ul>
      ) : <Card pad="lg" className="text-center text-muted-foreground">No upcoming product posts. Plan one in the calendar first.</Card>}
    </div>
  );
}

/** (A8) The engine made (or is making) this video: the render is a real job, not the simulation. */
const isReal = (v: VideoProject) => !!(v.render.jobId || v.render.output || v.storyboard || v.render.error);

function Studio({ postId }: { postId: string }) {
  // while a render job runs the project refreshes from the live stream; this slow poll is the backup
  const video = useQuery({ queryKey: ["video", postId], queryFn: () => api.video.get(postId), retry: false, refetchInterval: (q) => (q.state.data?.render.state === "rendering" ? 3000 : false) });
  const post = useQuery({ queryKey: ["posts", "one", postId], queryFn: () => api.posts.get(postId), retry: false });
  const products = useProducts();
  const ws = useWorkspace();
  if ((video.isError && !video.data) || (post.isError && !post.data)) {
    return <Card pad="lg" className="mx-auto mt-10 max-w-xl"><ErrorState title="We couldn't open the video studio" body="Your scenes are saved. Try again." onRetry={() => { void video.refetch(); void post.refetch(); }} /></Card>;
  }
  if (!video.data || !post.data || !products.data || !ws.data) return <div aria-busy="true" aria-label="Loading the video" className="grid gap-4 lg:grid-cols-[300px_1fr]"><Skeleton className="h-96" /><Skeleton className="h-[560px]" /></div>;
  if (!video.data.scenes.length && video.data.render.state === "rendering") return <Making v={video.data} post={post.data} />;
  if (!video.data.scenes.length) return <MakeVideo v={video.data} post={post.data} />;
  return <Editor v={video.data} post={post.data} products={products.data} ws={ws.data} />;
}

function Head({ post, v, children }: { post: ContentItem; v: VideoProject; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start gap-3 max-sm:[&>div:nth-child(2)]:basis-[calc(100%-52px)]">
      <Button variant="ghost" size="icon" asChild><Link href={`/app/studio/${post.id}`} aria-label="Back to post"><ArrowLeft aria-hidden /></Link></Button>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold tracking-[.08em] text-brand-text uppercase">Video studio</span>
          {v.scenes.length > 0 && <>
            <Badge><Timer aria-hidden />{v.lengthSec} s</Badge>
            <Badge><Smartphone aria-hidden />{v.ratio}</Badge>
            <Badge tone="brand"><LayoutTemplate aria-hidden />{v.template}</Badge>
          </>}
        </div>
        <h1 className="mt-1 truncate font-heading text-[26px] leading-tight font-semibold tracking-tight max-md:text-[22px]">{v.scenes.length ? post.title : "Make a reel from your photos"}</h1>
      </div>
      {children}
    </div>
  );
}

/** (A8) The first render: the storyboard and the video are being made on the worker. */
function Making({ v, post }: { v: VideoProject; post: ContentItem }) {
  const pct = Math.round(v.render.progress ?? 0);
  const waiting = !!v.render.waiting;
  return (
    <div className="flex flex-col gap-4">
      <Head post={post} v={v} />
      <Card pad="lg" className="flex flex-col items-center gap-4 text-center" role="status" aria-live="polite" aria-label="Making your video">
        <Progress pct={pct} waiting={waiting} />
        <div><div className="font-semibold">{waiting ? "Waiting for another video to finish" : "Making your video"}</div><p className="text-sm text-muted-foreground">{waiting ? "Videos are made one at a time. Yours starts next." : "Writing the scenes, then rendering. About 1–2 minutes."} We&apos;ll tell you when it&apos;s ready.</p></div>
        <Button size="sm" variant="ghost" asChild><Link href="/app">Leave and notify me</Link></Button>
      </Card>
    </div>
  );
}

/** (A8 browser test) A queued render has no progress yet: it says it waits (not a frozen %). */
function Progress({ pct, waiting = false }: { pct: number; waiting?: boolean }) {
  if (waiting) {
    return (
      <div className="grid size-24 place-items-center rounded-full bg-sunken" role="progressbar" aria-valuetext="Waiting for another video to finish" aria-label="Render progress">
        <Timer className="size-8 animate-pulse text-muted-foreground" aria-hidden />
      </div>
    );
  }
  return (
    <div className="grid size-24 place-items-center rounded-full" style={{ background: `conic-gradient(var(--brand) ${pct * 3.6}deg, var(--sunken) 0)` }} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Render progress">
      <span className="grid size-20 place-items-center rounded-full bg-surface text-xl font-bold tabular-nums">{pct}%</span>
    </div>
  );
}

/** (A8) The real render: the MP4 (cover first), its subtitles as a text track. */
function RealPlayer({ out, subtitles, muted }: { out: VideoOutput; subtitles: boolean; muted: boolean }) {
  const vtt = `data:text/vtt;charset=utf-8,${encodeURIComponent(out.vtt)}`;
  return (
    <video key={out.mediaId} src={out.src} poster={out.coverSrc} controls playsInline muted={muted} preload="metadata" aria-label="Your video" className="absolute inset-0 size-full bg-black object-contain" data-testid="video-player">
      {subtitles && <track kind="subtitles" src={vtt} srcLang="und" label="Subtitles" default />}
    </video>
  );
}

function MakeVideo({ v, post }: { v: VideoProject; post: ContentItem }) {
  const qc = useQueryClient();
  const [tpl, setTpl] = useState(v.templates[1]?.key ?? v.templates[0].key);
  const make = useMutation({
    mutationFn: () => api.video.make(post.id, tpl),
    onSuccess: (nv) => { qc.setQueryData(["video", post.id], nv); if (nv.render.state !== "rendering") toast("Your video is ready", { icon: <Clapperboard className="size-4" /> }); },
    onError: (e) => toast.error(e.message),
  });
  const step = useSteps(MAKE_STEPS.length, 500, make.isPending);
  return (
    <div className="flex flex-col gap-4">
      <Head post={post} v={v} />
      <Card pad="lg" className="flex flex-col items-center gap-5 text-center">
        {make.isPending ? (
          <div role="status" aria-label="Making your video" className="flex w-full max-w-sm flex-col gap-3 text-left">
            <div className="font-semibold">Making your video…</div>
            <AiSteps steps={MAKE_STEPS} current={step} />
          </div>
        ) : (
          <>
            <span className="grid size-14 place-items-center rounded-2xl bg-brand-tint text-brand-text"><Clapperboard aria-hidden /></span>
            {v.render.state === "failed" && v.render.error && <Alert tone="danger" icon={<AlertTriangle />} className="w-full text-left"><b>The last try failed.</b> {v.render.error}</Alert>}
            <div>
              <h2 className="text-lg font-semibold">No video for this post yet</h2>
              <p className="text-sm text-muted-foreground">{post.productId ? "Pick a template. We make a short reel from your product photos." : "Pick a template. This post has no product, so the reel shows its own words on your brand colours."}</p>
            </div>
            <div role="radiogroup" aria-label="Template" className="grid w-full gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              {v.templates.map((t) => (
                <button key={t.key} type="button" role="radio" aria-checked={tpl === t.key} onClick={() => setTpl(t.key)}
                  className={cn("rounded-lg border-2 bg-surface p-4 text-left", tpl === t.key ? "border-ink shadow-md" : "border-line hover:border-ink-2")}>
                  <div className="font-semibold">{t.key}</div><div className="text-sm text-muted-foreground">{t.description}</div>
                </button>
              ))}
            </div>
            <Button size="lg" onClick={() => make.mutate()}>{v.render.state === "failed" ? <RotateCw aria-hidden /> : <Sparkles aria-hidden />}{v.render.state === "failed" ? "Try again" : "Make my video"}</Button>
          </>
        )}
      </Card>
    </div>
  );
}

/** One scene's words in the storyboard. (A8 re-test 3) Locked like the other options when the engine is off and a file
    was made before: it can't be changed, and the reason is its title and its accessible description. */
export function SceneText({ n, text, locked, why, onSave }: { n: number; text: string; locked: boolean; why: string | null; onSave: (text: string) => void }) {
  const whyId = `scene-${n}-locked`;
  return (
    <>
      <input
        defaultValue={text}
        aria-label={`Scene ${n} text`}
        readOnly={locked}
        aria-readonly={locked || undefined}
        aria-describedby={locked && why ? whyId : undefined}
        title={locked ? (why ?? undefined) : undefined}
        onBlur={(e) => { if (locked) return; const t = e.target.value.trim(); if (t && t !== text) onSave(t); }}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        className={cn("h-8 rounded-sm border border-transparent bg-transparent px-1.5 text-sm font-semibold outline-none focus-visible:shadow-focus", locked ? "cursor-not-allowed text-muted-foreground" : "hover:border-line focus:border-ink")}
      />
      {locked && why && <span id={whyId} className="sr-only">{why}</span>}
    </>
  );
}

function Editor({ v, post, products, ws }: { v: VideoProject; post: ContentItem; products: Product[]; ws: Workspace }) {
  const qc = useQueryClient();
  const router = useRouter();
  const fmt = useRegionFmt();
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [failed, setFailed] = useState(false);
  const musicRef = useRef<HTMLSelectElement>(null);
  const cancelled = useRef(false);
  const len = v.lengthSec;
  const scenes = v.scenes;
  const idx = Math.max(0, scenes.findIndex((s) => t >= s.from && t < s.to));
  const cur = scenes[idx];
  const style = v.textStyle ?? "bold";
  const subtitles = v.subtitles ?? true;
  const track = v.music.find((m) => m.selected) ?? v.music[0];
  const stale = v.render.state !== "done";
  const real = isReal(v);
  const serverRendering = v.render.state === "rendering";
  const busy = rendering || serverRendering;
  // (A8 browser test) the AI off: a preview of the scenes, no file (nothing to check, nothing to use). (A8 re-test 2) A
  // file made before it was turned off stays the video (its checks, Use video), even after an edit it can't apply
  const off = v.engine === "off";
  const out = v.render.state === "done" || (off && v.render.state !== "rendering") ? (v.render.output ?? null) : null;
  const realFailed = v.render.state === "failed" && real;
  // (A8 re-test) a file made before the engine was turned off is still a real video: only new renders can't be made
  const offWithFile = off && !!out?.src;
  const waiting = serverRendering && !!v.render.waiting;
  // (A8 re-test 3) the engine off: a file made before can't change (its options are locked), a preview says so
  const editing = studioEditing({ engine: v.engine, hasFile: offWithFile, stale });
  const lockedTitle = editing.why ?? undefined;
  // the job finishing (the live stream or the poll brought it): say so once
  const was = useRef(v.render.state);
  useEffect(() => {
    if (was.current === "rendering" && v.render.state === "done") toast("Your video is ready", { icon: <Clapperboard className="size-4" /> });
    if (was.current === "rendering" && v.render.state === "failed") toast.error(v.render.error ?? "The video couldn't be made.");
    was.current = v.render.state;
  }, [v.render.state, v.render.error]);

  useEffect(() => {
    if (!playing) return;
    const h = setInterval(() => setT((x) => (x + 0.1 >= len ? 0 : Math.round((x + 0.1) * 10) / 10)), 100);
    return () => clearInterval(h);
  }, [playing, len]);

  const set = (nv: VideoProject) => qc.setQueryData(["video", post.id], nv);
  const update = useMutation({ mutationFn: (patch: Parameters<typeof api.video.update>[1]) => api.video.update(post.id, patch), onSuccess: set, onError: (e) => toast.error(e.message) });
  const retime = useMutation({ mutationFn: (tpl: string) => api.video.make(post.id, tpl), onSuccess: (nv) => { set(nv.render.state === "rendering" ? nv : { ...nv, render: { ...nv.render, state: "idle" } }); toast(nv.render.state === "rendering" ? `Template: ${nv.template}. Making the video again.` : `Template: ${nv.template}. Scenes re-timed.`, { icon: <LayoutTemplate className="size-4" /> }); }, onError: (e) => toast.error(e.message) });
  const render = useMutation({
    // the demo simulates the render's steps; the engine's render is a job whose progress the project carries
    mutationFn: async () => { if (!real) await new Promise((r) => setTimeout(r, v.render.steps.length * 600)); return api.video.render(post.id); },
    onMutate: () => { cancelled.current = false; setRendering(!real); setFailed(false); setPlaying(false); },
    onSuccess: (nv) => { if (cancelled.current) return; set(nv); setRendering(false); if (nv.render.state === "done") toast("Render finished", { icon: <Check className="size-4" /> }); },
    // (A8 browser test) a refused render (budget, already rendering) says why and keeps the finished video usable; only
    // the demo's simulated render "fails"
    onError: (e) => { if (cancelled.current) return; setRendering(false); if (real) { toast.error(e.message); return; } setFailed(true); },
  });
  const use = useMutation({
    mutationFn: () => api.video.use(post.id),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["posts"] }); toast("Video added to the post", { icon: <Clapperboard className="size-4" /> }); router.push(`/app/studio/${post.id}`); },
    onError: (e) => toast.error(e.message),
  });
  const step = useSteps(v.render.steps.length, 600, rendering);
  const simPct = Math.round((step / v.render.steps.length) * 100);
  const pct = serverRendering ? Math.round(v.render.progress ?? 0) : simPct;
  const serverStep = Math.min(v.render.steps.length - 1, Math.floor((pct / 100) * v.render.steps.length));

  const product = (id: string) => products.find((p) => p.id === id);
  const img = (i: number) => { const p = product(scenes[i].productId); return p ? productArt(p, { bg: BG[i % BG.length] }) : ""; };

  // checks under the player (limits from the platform manifests)
  const plats = post.platforms.map((id) => registry.manifest(id));
  const maxSec = Math.min(...plats.map((m) => m.media.video?.maxSec ?? 60));
  const minSec = Math.max(...plats.map((m) => m.media.video?.minSec ?? 1));
  const main = product(post.productId ?? scenes[0].productId);
  const amounts = scenes.flatMap((s) => findPrices(s.text, ws.region));
  // (A8 browser test) only what exists is checked: no file → no product check; a card video uses no product photo
  type Line = { label: string; ok: boolean; skip?: boolean };
  const checks: Line[] = out ? [
    out.kind === "card" ? { label: "No product photo used (brand-colour cards)", ok: true }
      : out.check.status === "skip" ? { label: "Product photos: not checked on this video", ok: true, skip: true }
        : { label: out.check.status === "fail" ? "Product photos changed: make the video again" : "Product photos are unchanged", ok: out.check.status !== "fail" },
    ...out.checks.map((c) => ({ label: c.note ? `${c.label}: ${c.note}` : c.label, ok: c.ok })),
    { label: out.track ? `Music is licensed: “${out.track}”` : "No music", ok: true },
    ...(main && amounts.length ? [{ label: `Price matches the product (${fmt?.money(main.price) ?? main.price})`, ok: amounts.every((a) => a === main.price) }] : []),
  ] : [
    ...(off ? [{ label: "No video file yet: video making is off here", ok: false }] : []),
    { label: `Size fits ${plats.map((m) => m.name).join(" + ")} (${v.ratio})`, ok: plats.every((m) => m.media.video?.ratios.includes(v.ratio) ?? false) },
    { label: `Length ${len} s (${minSec}–${maxSec} s allowed)`, ok: len >= minSec && len <= maxSec },
    { label: `Music is licensed: “${track.title}”`, ok: true },
    ...(main && amounts.length ? [{ label: `Price matches the product (${fmt?.money(main.price) ?? main.price})`, ok: amounts.every((a) => a === main.price) }] : []),
  ];

  return (
    <div className="flex flex-col gap-4">
      <Head post={post} v={v}>
        <span className="flex items-center gap-1.5 self-center text-xs text-muted-foreground max-sm:order-last max-sm:w-full" aria-live="polite"><CloudCheck className="size-4" aria-hidden />{editing.saved}</span>
        <div className="flex gap-2 self-center">
          <Button variant={stale ? "primary" : "ghost"} onClick={() => render.mutate()} disabled={busy || offWithFile} title={offWithFile ? "Video making is off here, so a new render can't be made" : undefined} loading={render.isPending && real}><RefreshCw aria-hidden />Re-render</Button>
          <Button variant={stale ? "ghost" : "primary"} onClick={() => use.mutate()} loading={use.isPending} disabled={busy || failed || realFailed || (off && !offWithFile) || (real && !out?.src) || (!!out && v.render.usedMediaId === out.mediaId)} title={off && !offWithFile ? "Video making is off here: there is no video file to use" : out && v.render.usedMediaId === out.mediaId ? "This video is already on the post" : undefined}><Check aria-hidden />{out && v.render.usedMediaId === out.mediaId ? "On the post" : "Use video"}</Button>
        </div>
      </Head>
      {(failed || realFailed) && (
        <Alert tone="danger" icon={<AlertTriangle />}>
          <b>The last render failed.</b> {realFailed && v.render.error ? `${v.render.error} ` : ""}Your scenes are saved.
          {realFailed && <Button size="sm" variant="ghost" className="ml-2" onClick={() => render.mutate()} loading={render.isPending}><RotateCw aria-hidden />Try again</Button>}
        </Alert>
      )}
      {offWithFile ? <Alert tone="info" icon={<Info />}><b>Video making is off here, so new renders can&apos;t be made.</b> The current video is fine and can go on the post.</Alert>
        : off && <Alert tone="info" icon={<Info />}><b>Video making is off here.</b> This is a preview of the scenes, not a video file, so it can&apos;t go on the post yet.</Alert>}

      <div className="grid gap-4 lg:grid-cols-[minmax(260px,340px)_1fr]">
        {/* storyboard */}
        <section aria-labelledby="scenes-h" className="flex flex-col gap-2 max-lg:order-2">
          <div className="flex items-baseline justify-between"><h2 id="scenes-h" className="text-[17px] font-semibold">Scenes</h2><span className="text-xs text-muted-foreground">{scenes.length} scenes · {len} s</span></div>
          <ol className="flex flex-col gap-2">
            {scenes.map((s, i) => (
              <li key={s.n} className={cn("flex gap-3 rounded-lg border bg-surface p-2.5", i === idx ? "border-ink" : "border-line")}>
                <button type="button" onClick={() => { setT(s.from); }} aria-label={`Go to scene ${s.n}`} className="relative h-20 w-[45px] shrink-0 overflow-hidden rounded-sm">
                  {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
                  <img src={img(i)} alt="" className="size-full object-cover" />
                  <span className="absolute top-1 left-1 grid size-4 place-items-center rounded-full bg-ink text-[10px] text-paper">{s.n}</span>
                </button>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums"><span>{clock(s.from)}–{clock(s.to)}</span><span>{s.transition}</span></div>
                  <SceneText n={s.n} text={s.text} locked={editing.locked} why={editing.why} onSave={(text) => update.mutate({ scenes: scenes.map((x) => (x.n === s.n ? { ...x, text } : x)) })} />
                  <span className="truncate px-1.5 text-xs text-muted-foreground">{product(s.productId)?.name}</span>
                </div>
              </li>
            ))}
          </ol>
        </section>

        {/* player */}
        <Card pad="lg" className="relative flex flex-col gap-4" role="region" aria-labelledby="player-h">
          <h2 id="player-h" className="sr-only">Player</h2>
          {out?.src ? (
            <div className="relative mx-auto aspect-[9/16] w-full max-w-[300px] overflow-hidden rounded-2xl bg-black">
              <RealPlayer out={out} subtitles={subtitles} muted={muted} />
            </div>
          ) : (
          <div className="relative mx-auto aspect-[9/16] w-full max-w-[300px] overflow-hidden rounded-2xl bg-black" onClick={() => setPlaying(!playing)}>
            {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
            <img key={idx} src={img(idx)} alt={`Scene ${cur.n}`} className="absolute inset-0 size-full animate-in object-cover fade-in duration-300" />
            <div className="absolute inset-x-2 top-2 flex gap-1" aria-hidden>
              {scenes.map((s) => <i key={s.n} className="h-[3px] overflow-hidden rounded-full bg-white/40" style={{ flex: s.to - s.from }}><b className="block h-full bg-white" style={{ width: `${Math.max(0, Math.min(1, (t - s.from) / (s.to - s.from))) * 100}%` }} /></i>)}
            </div>
            <div className="absolute top-5 left-3 flex items-center gap-1.5 text-xs font-semibold text-white drop-shadow"><WorkspaceLogo initials={ws.initials} color={ws.color} size="xs" />{workspaceLabel(ws.name)}</div>
            <div className="absolute inset-x-3 top-1/2 flex -translate-y-1/2 justify-center text-center"><span className={TEXT_STYLE[style]}>{cur.text}</span></div>
            {subtitles && <div className="absolute inset-x-4 bottom-4 text-center text-xs font-medium text-white [text-shadow:0_1px_4px_rgb(0_0_0/.8)]">{cur.text}</div>}
            {!playing && !busy && !failed && <span className="absolute inset-x-0 bottom-12 flex justify-center"><span className="grid size-12 place-items-center rounded-full bg-white/85 text-ink"><Play aria-hidden /></span></span>}
          </div>
          )}
          {out && <p className="mx-auto max-w-[420px] text-center text-xs text-muted-foreground" data-testid="video-label">{out.label} · {out.seconds.toFixed(1)} s · {out.width}×{out.height} · {(out.bytes / 1e6).toFixed(1)} MB</p>}
          {!out?.src && <div className="mx-auto flex w-full max-w-[420px] items-center gap-2.5">
            <Button size="icon-sm" variant="ink" onClick={() => setPlaying(!playing)} aria-label={playing ? "Pause" : "Play"} disabled={busy}>{playing ? <Pause aria-hidden /> : <Play aria-hidden />}</Button>
            <span className="w-8 text-xs tabular-nums">{clock(t)}</span>
            <input type="range" min={0} max={len * 10 - 1} value={Math.round(t * 10)} onChange={(e) => setT(Number(e.target.value) / 10)} aria-label="Scrub" aria-valuetext={clock(t)} className="flex-1 accent-[var(--brand)]" />
            <span className="w-8 text-xs tabular-nums">{clock(len)}</span>
            <Button size="icon-sm" variant="quiet" onClick={() => setMuted(!muted)} aria-label={muted ? "Unmute" : "Mute"} aria-pressed={muted}>{muted ? <VolumeX aria-hidden /> : <Volume2 aria-hidden />}</Button>
          </div>}

          <div className="grid gap-3 border-t border-line pt-4 sm:grid-cols-2 xl:grid-cols-4" role="group" aria-label="Video options">
            <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">Template
              <NativeSelect value={v.template} onChange={(e) => retime.mutate(e.target.value)} disabled={busy || editing.locked} title={lockedTitle}>{v.templates.map((x) => <option key={x.key} value={x.key}>{x.key}</option>)}</NativeSelect>
            </label>
            <div className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">Text
              <Segmented label="Text style" size="sm" value={style} disabled={busy || editing.locked} onChange={(s) => update.mutate({ textStyle: s })} options={[{ value: "bold", label: "Bold" }, { value: "clean", label: "Clean" }, { value: "label", label: "Label" }]} />
            </div>
            <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">Music
              <NativeSelect ref={musicRef} value={track.title} onChange={(e) => { update.mutate({ music: e.target.value }); setFailed(false); toast(`Music: ${e.target.value}`, { icon: <Music className="size-4" /> }); }} disabled={busy || editing.locked} title={lockedTitle}>
                {v.music.map((x) => <option key={x.title} value={x.title}>{x.title} · {x.mood}</option>)}
              </NativeSelect>
            </label>
            <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">Subtitles
              <span className="flex h-10 items-center"><Switch checked={subtitles} disabled={busy || editing.locked} onCheckedChange={(c) => update.mutate({ subtitles: c })} aria-label="Subtitles" /></span>
            </label>
          </div>
          {editing.locked && <p className="-mt-2 text-xs text-muted-foreground" data-testid="video-options-locked">{editing.why}</p>}

          <ul className="grid gap-1.5 sm:grid-cols-2" aria-label="Video checks">
            {checks.map((c) => (
              <li key={c.label} className="flex items-center gap-2 text-sm">
                {c.skip ? <Minus className="size-4 text-muted-foreground" aria-hidden /> : c.ok ? <Check className="size-4 text-ok-ink" aria-hidden /> : <CircleX className="size-4 text-danger-ink" aria-hidden />}
                <span>{c.label}</span><span className="sr-only">{c.skip ? "(not checked)" : c.ok ? "(passed)" : "(failed)"}</span>
              </li>
            ))}
          </ul>

          {busy && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 rounded-lg bg-surface/95 p-6 text-center" role="status" aria-live="polite" aria-label="Rendering">
              <Progress pct={pct} waiting={waiting} />
              <div><div className="font-semibold">{waiting ? "Waiting for another video to finish" : "Making your video"}</div><p className="text-sm text-muted-foreground">{waiting ? "Videos are made one at a time. Yours starts next." : "About 1 minute."} We&apos;ll notify you when it&apos;s ready.</p></div>
              <AiSteps steps={v.render.steps} current={serverRendering ? serverStep : step} className="text-left" />
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" asChild><Link href="/app">Leave and notify me</Link></Button>
                {/* the demo's simulation can stop; a render job on the worker finishes (its result can be left unused) */}
                {!serverRendering && <Button size="sm" variant="quiet" onClick={() => { cancelled.current = true; setRendering(false); toast("Render cancelled"); }}>Cancel</Button>}
              </div>
            </div>
          )}
          {failed && !busy && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 rounded-lg bg-surface/95 p-6 text-center" role="alert">
              <span className="grid size-12 place-items-center rounded-[14px] bg-danger-tint text-danger-ink"><Clapperboard aria-hidden /></span>
              <h3 className="text-[17px] font-semibold">Render failed</h3>
              <p className="max-w-[300px] text-sm text-muted-foreground">The track “{track.title}” didn&apos;t load.</p>
              <div className="flex flex-wrap justify-center gap-2">
                <Button variant="ink" onClick={() => render.mutate()}><RotateCw aria-hidden />Retry render</Button>
                <Button variant="ghost" onClick={() => { setFailed(false); setTimeout(() => musicRef.current?.focus(), 0); }}><Music aria-hidden />Pick another track</Button>
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
