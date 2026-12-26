"use client";
/* Post editor (wireframe 10): one content item with a version per platform. Words (caption per caption language,
   AI rewrites, hashtags) → Media → live preview, then "Ready to go": the quality gate and the schedule.
   Limits come from each platform's manifest; prices and times from the workspace region. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft, CalendarCheck, Check, Clapperboard, Gift, CloudCheck, Languages, Lock, ShieldAlert, Megaphone, PenLine, Plus, RefreshCw, Rocket, Save, Send, ShieldCheck,
  Smartphone, Sparkles, SunMoon, Undo2, Upload, ImageOff, Lightbulb, RotateCcw, ImagePlus, AlertTriangle,
} from "lucide-react";
import { modeForArea, readApiModeEnv } from "@/lib/api/real/mode";
import { cn } from "cn";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { GuardedButton, useWriteGuard } from "@/components/billing/write-guard";
import { PlatformIcon } from "@/components/platform/platform-icon";
import { StatusBadge } from "@/components/post/status-badge";
import { NewVideoReady, PostVideo, postVideo } from "@/components/post/post-video";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Alert, Chip } from "@/components/ui/misc";
import { NativeSelect } from "@/components/ui/native-select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScoreRing } from "@/components/ui/score-ring";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { api, type PostDraft } from "@/lib/api";
import { useAccounts, useAnalytics, useCampaigns, useProducts, useRegionFmt, useWorkPlatforms, useWorkspace } from "@/lib/api/hooks";
import { useOfferedLanguage } from "@/lib/api/use-system-settings";
import { BRAND } from "@contentbee/shared/brand";
import { bestHour } from "@contentbee/shared/rules/campaign-plan";
import { productArt, postArt, type ArtProduct } from "@/lib/product-art";
import { bannedHit, captionLength, findPrices, qualityChecks, qualityScore, removeBanned, replacePrices, type Fix } from "@contentbee/shared/rules/quality";
import { workspaceLabel } from "@contentbee/shared/rules/initials";
import { inSentence, type RegionFmt } from "@contentbee/shared/rules/region";
import { REWRITES, defaultRatio, rewrite, versionFor, type RewriteKind } from "@contentbee/shared/rules/studio";
import { photoOf, postContentOf, submitOutcome, videoInUse } from "@contentbee/shared/rules/posts";
import { allWords, offScheduleText, scheduledChangeNeedsApproval, type PostContent } from "@contentbee/shared/rules/automation";
import { formatForMedia, isVideoFormat, ownVideoOf, shapeName, videoFormatChoices } from "@contentbee/shared/rules/own-video";
import { MEDIA_RULES } from "@contentbee/shared/rules/media";
import { sendButton } from "@/lib/approvals";
import { languages } from "@contentbee/shared/markets/languages";
import type { LanguageCode } from "@contentbee/shared/markets/types";
import type { ContentItem, PostVersion, Product, ProductImage, Workspace } from "@contentbee/shared/types";
import { registry } from "@contentbee/shared/platforms/registry";
import { FORMAT_LABEL, type PlatformId } from "@contentbee/shared/platforms/types";
import { MediaPicker } from "./media-picker";
import { imageEngineOn } from "@/lib/own-photo";
import { mediaNeedOf, needText, ownPhotosOf, PHOTO_FIX, photoWarnings, textPostNote, textPostPlan } from "@contentbee/shared/rules/own-photo";
import { imageBadge, imageHeadline, imageLabel, imageTip, renderFor, type PostImage } from "@contentbee/shared/rules/images";
import { CaptionOptions } from "./caption-options";
import { editWords, fallbackText, fitCta, simpleEditText } from "@contentbee/shared/rules/captions";
import { captionPrice, planMoney } from "@contentbee/shared/rules/business-kind";
import { kindOf } from "@/lib/kind";
import { businessWords, factContext, giveawayProblem, giveawaySet, isGiveawayText, removeFactSentences } from "@contentbee/shared/rules/facts";
import { aiToneFor, gateHeadline, gateScore, needsPersonText, reviewFresh, reviewUnavailableText, triesText } from "@contentbee/shared/rules/review";
import { WriteButton } from "@/components/ui/write-button";
import { useWritingProgress } from "@/lib/writing";
import { GateList, HashtagInput, PhonePreview, PREVIEW_LABEL, previewFormats, type PreviewFormat } from "./studio-parts";

const BGS = ["", "#E8F2EC", "#F3E6DA", "#E6EEF6", "#F1E8F4"];
const HOURS = Array.from({ length: 15 }, (_, i) => i + 8);
const pad = (n: number) => String(n).padStart(2, "0");

/** (I1) A post that waits for the owner's photo: a quiet tile with an "add a photo" mark (no words: any language). */
export const NEEDS_PHOTO_ART = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#EFEDE8"/><g fill="none" stroke="#9A958C" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><rect x="30" y="34" width="40" height="32" rx="4"/><circle cx="42" cy="46" r="4"/><path d="M70 58 58 47 38 66"/><path d="M76 24v12M70 30h12"/></g></svg>')}`;

/** The post's picture: (A8 browser test) the cover of the video the post uses, (A7) the image engine's render for the
 *  shape (the first slide), else the drawn stand-in. Big views play the video itself (PostVideo). */
export function studioArt(p: Pick<ContentItem, "id" | "title" | "productId" | "imageSeed" | "image"> & Partial<Pick<ContentItem, "media" | "video" | "format" | "mediaNeed">>, products: ArtProduct[], slide = 0, ratio = "4:5", thumb = false): string {
  const vid = slide === 0 ? postVideo(p) : null;
  if (vid?.coverSrc) return vid.coverSrc;
  // (I1) the owner's own photo, as uploaded
  const own = (p.media ?? []).filter((x) => x.kind !== "video")[slide];
  if (own?.src) return (thumb && own.thumb) || own.src;
  const render = slide === 0 ? renderFor(p.image, ratio) : null;
  if (render?.src) return (thumb && render.thumb) || render.src;
  // (I1) a photo post with no photo (and no engine image) shows that it waits for the owner's photo: never a drawing
  if (p.mediaNeed || (!p.image && (p.format === "image" || p.format === "carousel" || p.format === "story") && !(p.media ?? []).length)) return NEEDS_PHOTO_ART;
  const prod = p.productId ? products.find((x) => x.id === p.productId) : undefined;
  const seed = ((p.imageSeed ?? 0) + slide) % BGS.length;
  if (prod) return seed ? productArt(prod, { bg: BGS[seed] }) : productArt(prod);
  return postArt(p, products);
}

export function PostEditor({ postId }: { postId: string }) {
  const post = useQuery({ queryKey: ["posts", "one", postId], queryFn: () => api.posts.get(postId), retry: false });
  const ws = useWorkspace();
  const products = useProducts();
  const fmt = useRegionFmt();
  if (post.isError) {
    return (
      <Card pad="lg" className="mx-auto mt-10 max-w-xl">
        <ErrorState title="We couldn't open this post" body="Your last saved version is safe. Try again." onRetry={() => void post.refetch()} />
        <div className="flex justify-center"><Button variant="quiet" asChild><Link href="/app/calendar"><ArrowLeft aria-hidden />Back to calendar</Link></Button></div>
      </Card>
    );
  }
  if (!post.data || !ws.data || !products.data || !fmt) return <EditorSkeleton />;
  // A new set of AI captions (Write it) starts the editor again from the saved post.
  return <Editor key={`${post.data.id}:${post.data.status}:${post.data.ai?.at ?? ""}`} p={post.data} ws={ws.data} products={products.data} fmt={fmt} />;
}

function EditorSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading the post" className="flex flex-col gap-4">
      <Skeleton className="h-10 w-2/3" />
      <Skeleton className="h-10 w-80" />
      <div className="grid gap-4 xl:grid-cols-[1.15fr_1fr_.9fr]"><Skeleton className="h-96" /><Skeleton className="h-96" /><Skeleton className="h-96" /></div>
    </div>
  );
}

type Versions = Partial<Record<PlatformId, PostVersion>>;

function Editor({ p, ws, products, fmt }: { p: ContentItem; ws: Workspace; products: Product[]; fmt: RegionFmt }) {
  const qc = useQueryClient();
  const router = useRouter();
  const accounts = useAccounts();
  const campaigns = useCampaigns();
  const analytics = useAnalytics();
  const enabled = registry.enabled();
  const soon = registry.list().filter((m) => m.status !== "enabled");
  const product = p.productId ? products.find((x) => x.id === p.productId) ?? null : null;
  const camp = campaigns.data?.find((c) => c.id === p.campaignId);
  const isOut = p.status === "published" || p.status === "publishing";
  // read-only, suspended or viewed as the customer: the same look as a post that is out; Save and Send say why
  const { block } = useWriteGuard();
  const locked = isOut || !!block;
  const defLang = ws.languages.default;

  const [title, setTitle] = useState(p.title);
  // A3 fix: a giveaway is an offer the owner sets; the AI writes only these details (empty until set).
  const [give, setGive] = useState(() => ({ prize: p.giveaway?.prize ?? "", howToEnter: p.giveaway?.howToEnter ?? "", endsOn: p.giveaway?.endsOn ?? "" }));
  const giveRef = useRef<HTMLDivElement>(null);
  const [included, setIncluded] = useState<PlatformId[]>(p.platforms);
  // (LI1) the tabs: the workspace's own platforms, and any other this post is still on
  const tabs = useWorkPlatforms({ seen: [...p.platforms, ...included] });
  const [versions, setVersions] = useState<Versions>(() => Object.fromEntries(enabled.map((m) => [m.id, versionFor(p, m, ws.brand.hashtags)])));
  const [plat, setPlat] = useState<PlatformId>(p.platforms[0] ?? enabled[0].id);
  const [langs, setLangs] = useState<LanguageCode[]>(() => [...new Set([...ws.languages.captions, ...(Object.keys(p.captions) as LanguageCode[]).filter((l) => p.captions[l])])]);
  const [lang, setLang] = useState<LanguageCode>(defLang);
  const [date, setDate] = useState(p.scheduledAt.slice(0, 10));
  const [hour, setHour] = useState(Number(p.scheduledAt.slice(11, 13)));
  /** `simple`: the rewrite used the rule-based version instead of the AI (and why), so it isn't called an AI rewrite. */
  // `clean` (A4 fix): the edit count right after the chip's change when the editor had nothing unsaved before it, so
  // Undo with no other change since puts the editor back to "saved" (Write again works again).
  const [undo, setUndo] = useState<{ text: string; lang: LanguageCode; plat: PlatformId; label: string; kind?: RewriteKind; simple?: string | null; clean?: number | null } | null>(null);
  const [seed, setSeed] = useState(p.imageSeed ?? 0);
  // (A7) The image engine's image (renders per shape, how it was made, the product check)
  // (I1) only while the server's image engine is on (IMAGE_ENGINE_ENABLED); off, posts use the owner's own photos
  const engineOn = imageEngineOn(ws);
  const [aiImage, setAiImage] = useState<PostImage | null>(engineOn ? (p.image ?? null) : null);
  // an image made in the background (the first image after "Write it", Telegram) arrives with the post's refresh
  const [imageAt, setImageAt] = useState(p.image?.at ?? null);
  if (engineOn && (p.image?.at ?? null) !== imageAt && p.image && (!aiImage || p.image.at > aiImage.at)) {
    setImageAt(p.image.at);
    setAiImage(p.image);
  }
  const [media, setMedia] = useState<ProductImage[]>(p.media ?? []);
  // (V1) the owner's video: posted as a Reel or a feed video (a format every platform of the post takes)
  const [videoFmt, setVideoFmt] = useState<"reel" | "video" | null>(p.format === "reel" || p.format === "video" ? p.format : null);
  const [slide, setSlide] = useState(0);
  const [pvFmt, setPvFmt] = useState<PreviewFormat | null>(null);
  const [pvDark, setPvDark] = useState(false);
  const [mView, setMView] = useState<"edit" | "preview">("edit");
  const [dirty, setDirty] = useState(false);
  // A3 re-test fix: a scheduled post (Autopilot or a person approved it) says so instead of offering to send it again.
  const sendBtn = sendButton(p, dirty);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const gateRef = useRef<HTMLElement>(null);

  const m = registry.manifest(plat);
  const v = versions[plat]!;
  const cap = v.captions[lang] ?? "";
  const kind = kindOf(ws.category);
  // (BT1) a plan's or feature's price is optional; "Add price" and "Shorter" write it with its billing period
  const optional = kind.product.price === "optional";
  const money = !product ? null : optional ? planMoney(product, ws.region) : fmt.money(product.price);
  const moneyIn = (l: string) => (product && optional ? captionPrice(product, ws.region, ws.category, l) : money);
  const edits = useRef(0);
  const touch = () => { edits.current++; setDirty(true); setSavedAt(null); };
  /** The `clean` mark for an Undo of the change about to be made (null when there were unsaved changes already). */
  const cleanMark = () => (dirty ? null : edits.current + 1);
  const setV = (pid: PlatformId, fn: (x: PostVersion) => PostVersion) => { setVersions((all) => ({ ...all, [pid]: fn(all[pid]!) })); touch(); };
  const setCap = (text: string, l = lang, pid = plat) => setV(pid, (x) => ({ ...x, captions: { ...x.captions, [l]: text } }));

  // A3: the fact rules (offers, sizes, colours) run with the hard rules; the AI reviewer's checks count while the
  // captions are the ones it checked (saved and unchanged).
  const facts = factContext(product, camp ? { name: camp.name, goal: camp.goal } : null, p.step, giveawaySet(give) ? give : null, businessWords(ws));
  // (V1) the format the post will have once saved: the owner's video makes it a Reel or feed video, photos make a
  // video idea a photo post (the same rule the server and the demo use)
  const hasOwnVideo = media.some((x) => x.kind === "video");
  const format = formatForMedia(p.format, media, included.map((pid) => registry.manifest(pid)), videoFmt);
  const fmtChoices = hasOwnVideo ? videoFormatChoices(included.map((pid) => registry.manifest(pid))) : [];
  const review = p.review && reviewFresh(p.review, Object.fromEntries(included.map((pid) => [pid, versions[pid]!.captions]))) ? p.review : null;
  const gate = included.map((pid) => {
    const mm = registry.manifest(pid);
    const vv = versions[pid]!;
    const checks = qualityChecks({ manifest: mm, captions: Object.fromEntries(langs.map((l) => [l, vv.captions[l] ?? ""])), hashtags: vv.hashtags, ratio: vv.ratio, photo: photoOf(media), product, region: ws.region, banned: ws.brand.banned, tone: ws.brand.tone, facts, image: media.length ? null : aiImage, video: videoInUse({ media, video: p.video }), ownVideo: videoInUse({ media, video: p.video }) ? null : ownVideoOf(media), format, ...(engineOn ? {} : { ownImages: true, photos: ownPhotosOf(media) }), aiTone: aiToneFor(review, pid, Object.fromEntries(included.map((x) => [x, versions[x]!.captions]))), ctas: ws.brand.ctas ?? [] });
    return { pid, checks, score: review ? gateScore(checks, review) : qualityScore(checks) };
  });
  const curGate = gate.find((g) => g.pid === plat) ?? gate[0];
  const curFails = curGate?.checks.filter((c) => c.status === "fail").length ?? 0;
  const curWarns = curGate?.checks.filter((c) => c.status === "warn").length ?? 0;
  const score = gate.length ? Math.min(...gate.map((g) => g.score)) : 0;
  const fails = gate.reduce((n, g) => n + g.checks.filter((c) => c.status === "fail").length, 0);
  const warns = gate.reduce((n, g) => n + g.checks.filter((c) => c.status === "warn").length, 0);
  // A3 fix: the header and "Ready to go" say what the AI review says too (never "All good" while it needs a person).
  const head = gateHeadline({ fails, warns, review });
  const curHead = gateHeadline({ fails: curFails, warns: curWarns, review });

  const grid = analytics.data?.bestTime[plat] ?? analytics.data?.bestTime[enabled[0].id];
  const best = bestHour(grid, date);
  const at = `${date}T${pad(hour)}:00`;
  const giveOn = !!p.giveaway || isGiveawayText([title, camp?.name ?? ""].join(" · "));
  const giveEmpty = !give.prize.trim() && !give.howToEnter.trim() && !give.endsOn;
  const giveProblem = giveOn ? giveawayProblem(give, fmt.today) : null;
  const savedGiveProblem = giveOn ? giveawayProblem(p.giveaway, fmt.today) : null;
  const draft = (): PostDraft => ({
    title, platforms: included, versions: Object.fromEntries(included.map((pid) => [pid, versions[pid]!])), scheduledAt: at, media,
    ...(hasOwnVideo && (format === "reel" || format === "video") ? { format } : {}),
    ...(giveOn ? { giveaway: giveEmpty ? null : give } : {}),
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["posts"] });
  // (V1 fix round 1) A change to an approved or scheduled post that the rules send to a person (a platform on Approval,
  // a Reel when Reels always come to you, an always-ask topic...) takes it off the schedule when saved: the editor says
  // so before the save, with the same shared rule the server and the demo use.
  const rules = useQuery({ queryKey: ["automation"], queryFn: api.automation.get });
  const localContent = (): PostContent => ({ platforms: included, format, media: media.map((x) => x.id), words: Object.fromEntries(included.map((pid) => [pid, { captions: versions[pid]!.captions, hashtags: versions[pid]!.hashtags }])) });
  const offSchedule = dirty && rules.data
    ? scheduledChangeNeedsApproval(p.status, postContentOf(p, (id) => registry.manifest(id), ws.brand.hashtags), { ...p, ...localContent(), captions: allWords(localContent()), hasOwnVideo }, { platforms: enabled.map((x) => ({ id: x.id, name: x.name })), modes: ws.modes, rules: rules.data })
    : null;
  const offScheduled = (before: ContentItem["status"], item: ContentItem) => (before === "scheduled" || before === "approved") && item.status === "draft";

  const save = useMutation({
    mutationFn: () => api.posts.save(p.id, draft()),
    onSuccess: (item) => {
      setDirty(false); setSavedAt(fmt.nowWall); refresh();
      if (offScheduled(p.status, item)) toast("Saved, off the schedule", { description: offScheduleText(offSchedule?.reason ?? "your rules ask for one"), icon: <ShieldAlert className="size-4" /> });
      else toast("Saved", { icon: <CloudCheck className="size-4" /> });
    },
    onError: (e) => toast.error(e.message),
  });
  const send = useMutation({
    mutationFn: () => api.posts.submit(p.id, draft()),
    onSuccess: (item) => {
      setDirty(false);
      refresh();
      // A3 fix: when Autopilot scheduled it, the toast says so (not "Sent for approval").
      const out = submitOutcome(item, fmt.when);
      if (out.scheduled) toast(out.title, { description: out.description, icon: <CalendarCheck className="size-4" />, action: { label: "See calendar", onClick: () => router.push("/app/calendar") } });
      else toast(out.title, { description: out.description, icon: <Send className="size-4" />, action: { label: "See approvals", onClick: () => router.push("/app/approvals") } });
    },
    // a refused submit still saved the draft (and may have taken it off the schedule): the page shows its new state
    onError: (e) => { refresh(); toast.error(e.message); gateRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); },
  });
  // The caption, language and platform are fixed when the chip is pressed: the answer goes back there even if the
  // person switches tabs meanwhile, and the caption is locked like while the AI writes (bug fix after the A2 browser test).
  const ai = useMutation({
    mutationFn: (v: { kind: RewriteKind; text: string; lang: LanguageCode; plat: PlatformId }) => api.posts.rewrite({ text: v.text, kind: v.kind, productId: p.productId, source: versions[v.plat]!.captions[defLang], lang: v.lang, platform: v.plat }),
    onSuccess: (r, v) => {
      const label = REWRITES.find((x) => x.kind === v.kind)!.label;
      setUndo({ text: v.text, lang: v.lang, plat: v.plat, label, kind: v.kind, simple: r.fallback ? simpleEditText(label, r.fallback, r.capScope) : null, clean: cleanMark() });
      setCap(r.text, v.lang, v.plat);
    },
    onError: (e) => toast.error(e.message),
  });
  // A2: the text engine writes every platform version in every caption language (3 options each, the best one in).
  // While it writes (often 15–20 s) the button shows the progress and the caption, chips, options and Save are locked.
  const progress = useWritingProgress();
  const write = useMutation({
    mutationFn: () => api.posts.generate(p.id, { onProgress: progress.report }),
    onMutate: progress.begin,
    onSettled: progress.end,
    onSuccess: (item) => {
      qc.setQueryData(["posts", "one", p.id], item);
      refresh();
      if (item.ai?.fallback) toast(fallbackText(item.ai.fallback, item.ai.capScope), { icon: <Sparkles className="size-4" /> });
      else toast("The AI wrote the captions", { description: "Three options per platform and language. The best one is in.", icon: <Sparkles className="size-4" /> });
    },
    onError: (e) => toast.error(e.message),
  });
  const writing = write.isPending;
  /** The AI is changing the words (Write it, or a rewrite chip): everything that would conflict waits. */
  const busy = writing || ai.isPending;
  const check = useMutation({
    mutationFn: () => api.posts.review(p.id),
    onSuccess: (item) => {
      qc.setQueryData(["posts", "one", p.id], item);
      refresh();
      const person = needsPersonText(item.review);
      if (person) toast(person, { icon: <ShieldAlert className="size-4" /> });
      else toast(`Checked: quality ${item.score ?? "–"}`, { icon: <ShieldCheck className="size-4" /> });
    },
    onError: (e) => toast.error(e.message),
  });
  const options = p.ai?.versions[plat]?.captions[lang];
  const noWords = !included.some((pid) => versions[pid]?.captions[defLang]?.trim());
  // (A7.5 re-test) a toast shows the progress while the image is made (it outlives a refresh of the editor when the
  // job's live event updates the post), then becomes the result
  const newImage = useMutation({
    mutationFn: () => api.posts.newImage(p.id),
    onMutate: () => { toast.loading("Making a new image…", { id: `image-${p.id}` }); },
    onSuccess: (item) => {
      setSeed(item.imageSeed ?? 0);
      setAiImage(item.image ?? null);
      if (media.length) { setMedia([]); touch(); }
      // (A7 browser test) the toast says what was made: a framed photo is not "a new background"
      toast(imageHeadline(item.image), { id: `image-${p.id}`, description: item.image ? imageLabel(item.image) : product ? "Your product stays recognisably the same." : undefined, icon: <Sparkles className="size-4" /> });
    },
    onError: (e) => toast.error(e.message, { id: `image-${p.id}` }),
  });
  // (A7.5 browser test) the same design again with the product's current name and price (the replaced image is kept)
  const rerender = useMutation({
    mutationFn: () => api.posts.rerenderImage(p.id),
    onMutate: () => { toast.loading("Re-rendering your image…", { id: `image-${p.id}` }); },
    onSuccess: (item) => {
      setSeed(item.imageSeed ?? 0);
      setAiImage(item.image ?? null);
      if (media.length) { setMedia([]); touch(); }
      toast("Image re-rendered", { id: `image-${p.id}`, description: item.image ? imageLabel(item.image) : "Same design, with your product's current name and price.", icon: <RotateCcw className="size-4" /> });
    },
    onError: (e) => toast.error(e.message, { id: `image-${p.id}` }),
  });

  const fix = (f: Fix) => {
    const pid = curGate.pid;
    const vv = versions[pid]!;
    if (f === "price" && money) setV(pid, (x) => ({ ...x, captions: Object.fromEntries(Object.entries(x.captions).map(([l, t]) => [l, replacePrices(t ?? "", ws.region, money)])) as PostVersion["captions"] }));
    if (f === "addprice") setV(pid, (x) => ({ ...x, captions: { ...x.captions, [defLang]: editWords(x.captions[defLang] ?? "", ws.category, (t) => rewrite(t, "price", { price: moneyIn(defLang), region: ws.region })) } }));
    if (f === "banned") {
      setV(pid, (x) => ({ ...x, captions: Object.fromEntries(Object.entries(x.captions).map(([l, t]) => { const h = bannedHit(t ?? "", ws.brand.banned); return [l, h ? removeBanned(t ?? "", h.text) : t]; })) as PostVersion["captions"] }));
    }
    if (f === "tags") {
      const advised = registry.manifest(pid).text.hashtagsAdvised ?? 3;
      const pool = [...ws.brand.hashtags, ...(product?.tags ?? []).map((t) => `#${t.replace(/[^\p{L}\p{N}]/gu, "")}`)];
      const next = [...vv.hashtags];
      for (const t of pool) if (next.length < advised && !next.some((x) => x.toLowerCase() === t.toLowerCase())) next.push(t);
      setV(pid, (x) => ({ ...x, hashtags: next }));
    }
    if (f === "trim") setV(pid, (x) => ({ ...x, captions: Object.fromEntries(Object.entries(x.captions).map(([l, t]) => [l, editWords(t ?? "", ws.category, (b) => rewrite(b, "shorter", { price: moneyIn(l), region: ws.region }))])) as PostVersion["captions"] }));
    if (f === "ratio") setV(pid, (x) => ({ ...x, ratio: defaultRatio(registry.manifest(pid)) }));
    // (BT1 fix) a trial the plan's link doesn't open: the call to action becomes the one it does
    if (f === "cta") setV(pid, (x) => ({ ...x, captions: Object.fromEntries(Object.entries(x.captions).map(([l, t]) => [l, fitCta(t ?? "", l, facts)])) as PostVersion["captions"] }));
    if (f === "offer" || f === "size" || f === "shop") setV(pid, (x) => ({ ...x, captions: Object.fromEntries(Object.entries(x.captions).map(([l, t]) => [l, removeFactSentences(t ?? "", l, facts, f)])) as PostVersion["captions"] }));
    toast("Fixed", { icon: <Check className="size-4" /> });
  };

  const toggleIncluded = (pid: PlatformId) => {
    if (included.includes(pid)) {
      if (included.length === 1) return;
      setIncluded(included.filter((x) => x !== pid));
      toast(`Removed from ${registry.manifest(pid).name}`, { action: { label: "Undo", onClick: () => setIncluded((cur) => [...cur, pid]) } });
    } else setIncluded([...included, pid].sort((a, b) => registry.manifest(a).order - registry.manifest(b).order));
    touch();
  };

  const fmts = previewFormats(m);
  const pf: PreviewFormat = pvFmt && fmts.includes(pvFmt) ? pvFmt : format === "reel" && fmts.includes("reel") ? "reel" : format === "story" && fmts.includes("story") ? "story" : fmts[0];
  // (I1) the owner's photos: one slide per photo of a carousel; nothing is drawn while the image engine is off
  const photos = media.filter((x) => x.kind !== "video");
  const slides = p.format === "carousel" ? (engineOn ? 3 : Math.max(photos.length, 1)) : 1;
  const need = locked ? null : mediaNeedOf({ format, media }, { imageEngine: engineOn, manifests: included.map((pid) => registry.manifest(pid)) });
  const warnings = engineOn ? [] : photoWarnings(included, format, ownPhotosOf(media), (pid) => registry.manifest(pid));
  const textPlan = textPostPlan(included, (pid) => registry.manifest(pid));
  // An uploaded or picked photo replaces the AI image (on the first slide of a carousel).
  // (A8 browser test) the post's video plays (its cover is the still); a video is never put in an <img>
  const vid = postVideo({ media, video: p.video });
  const slideArt = (i: number) => (!engineOn ? (i === 0 && media[0]?.kind === "video" ? media[0].thumb : photos[i]?.src) || "" : (i === 0 && (media[0]?.kind === "video" ? media[0].thumb : media[0]?.src)) || studioArt({ ...p, media, imageSeed: seed, image: aiImage }, products, i, v.ratio));
  const badge = aiImage ? imageBadge(aiImage) : null;
  // (A7.5 browser test) the real engine's posts: a post with no image yet shows a neutral state, never a passed badge
  const aiPosts = modeForArea("posts", readApiModeEnv()) === "real";
  // Re-render: an image the engine designed (the mock's drawing stands in for one)
  const canRerender = engineOn && !vid && !media[0] && (aiImage ? !!aiImage.design : !aiPosts);
  const art = slideArt(slide);
  // (A7 browser test) a story/reel preview shows the 9:16 render, a feed preview the version's own ratio, so no text is cropped
  const pvArt = engineOn && pf !== "feed" && slide === 0 && !media[0]?.src ? studioArt({ ...p, media, imageSeed: seed, image: aiImage }, products, 0, "9:16") : art;
  const acct = accounts.data?.find((a) => a.platform === plat);
  const len = captionLength(cap, v.hashtags);
  const max = m.text.maxCaption;
  const L = languages.get(lang);
  const onPlatform = included.includes(plat);

  return (
    <div className="flex flex-col gap-4 pb-24 md:pb-0">
      {/* header */}
      <div className="flex flex-wrap items-start gap-3">
        <Button variant="ghost" size="icon" asChild><Link href={`/app/calendar?date=${p.scheduledAt.slice(0, 10)}`} aria-label="Back to calendar"><ArrowLeft aria-hidden /></Link></Button>
        <div className="min-w-0 flex-1 sm:flex-[1_1_min(24rem,calc(100%-3.25rem))]">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={p.status} changesRequested={p.changesRequested} />
            {camp && <Badge tone="brand" className="max-w-full"><Megaphone aria-hidden /><span className="truncate">{camp.name}{p.step ? ` · ${p.step}` : ""}</span></Badge>}
            <span className="text-xs text-muted-foreground">{FORMAT_LABEL[format]} · {fmt.when(at)}</span>
          </div>
          <h1 className="sr-only">Edit post: {title}</h1>
          <input
            value={title}
            disabled={locked}
            readOnly={busy}
            onChange={(e) => { setTitle(e.target.value); touch(); }}
            aria-label="Post name"
            className="mt-1 w-full truncate rounded-sm bg-transparent font-heading text-[26px] leading-tight font-semibold tracking-tight outline-none hover:bg-sunken focus:bg-sunken focus-visible:shadow-focus max-md:text-[22px]"
          />
        </div>
        <span className="hidden items-center gap-1.5 self-center text-xs text-muted-foreground lg:flex" aria-live="polite">
          <CloudCheck className="size-4" aria-hidden />{dirty ? "Unsaved changes" : savedAt ? "All changes saved" : "Saved"}
        </span>
        <div className="flex items-center gap-2 self-center" aria-label={`Quality ${score} out of 100`}>
          <ScoreRing score={score} size="sm" />
          <span className="text-xs leading-tight max-sm:hidden"><b className="text-sm">Quality</b><br /><span className={head.tone === "ok" ? "text-muted-foreground" : head.tone === "warn" ? "text-warn-ink" : "text-danger-ink"}>{head.short}</span></span>
        </div>
        <div className="flex gap-2 self-center max-md:hidden">
          <GuardedButton variant="ghost" onClick={() => save.mutate()} loading={save.isPending} disabled={locked || busy}><Save aria-hidden />Save</GuardedButton>
          <GuardedButton onClick={() => send.mutate()} loading={send.isPending} disabled={locked || busy || sendBtn.disabled}>{sendBtn.scheduled ? <CalendarCheck aria-hidden /> : <Send aria-hidden />}{sendBtn.label}</GuardedButton>
        </div>
      </div>

      {isOut && <Alert tone="info" icon={<Lock />}>This post is already out, so it can&apos;t be changed. Duplicate it from the calendar to post it again.</Alert>}
      {!locked && sendBtn.scheduled && <Alert tone="ok" icon={<CalendarCheck />}>Scheduled: it goes out {inSentence(fmt.when(p.scheduledAt))}. Change it and send it for approval again if needed.</Alert>}
      {!locked && offSchedule && <Alert tone="warn" icon={<ShieldAlert />}>{offScheduleText(offSchedule.reason, "before")}</Alert>}
      {p.changesRequested && !block && <Alert tone="warn" icon={<PenLine />}>Changes were asked for. Edit it, then send it for approval again.</Alert>}
      {!locked && giveOn && savedGiveProblem && (
        <Alert tone="warn" icon={<Gift />} action={<Button size="sm" variant="ghost" onClick={() => { giveRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }); giveRef.current?.querySelector("input")?.focus(); }}>Add giveaway details</Button>}>
          This is a giveaway post. Add the prize, how to enter and the last day below and save, then the AI can write it. It writes only what you set.
        </Alert>
      )}
      {!locked && giveOn && (
        <Card pad="md" ref={giveRef as never} role="region" aria-labelledby="give-h" id="giveaway" className="scroll-mt-24">
          <h2 id="give-h" className="mb-2 flex items-center gap-2 font-semibold"><Gift className="size-4" aria-hidden />Giveaway details</h2>
          <div className="grid gap-2.5 sm:grid-cols-[1fr_1.4fr_auto]">
            <label className="flex flex-col gap-1 text-sm font-medium">Prize
              <Input value={give.prize} placeholder="e.g. one scarf" readOnly={busy} onChange={(e) => { setGive({ ...give, prize: e.target.value }); touch(); }} />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">How to enter
              <Input value={give.howToEnter} placeholder="e.g. follow us and tag a friend" readOnly={busy} onChange={(e) => { setGive({ ...give, howToEnter: e.target.value }); touch(); }} />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">Last day to enter
              <Input type="date" value={give.endsOn} min={fmt.today} readOnly={busy} onChange={(e) => { setGive({ ...give, endsOn: e.target.value }); touch(); }} />
            </label>
          </div>
          {giveProblem && !giveEmpty && <p className="mt-1.5 text-xs text-danger-ink" role="status">{giveProblem}</p>}
        </Card>
      )}
      {!locked && noWords && (
        <Alert tone="brand" icon={<Sparkles />} action={<WriteButton variant="ink" writing={writing} pct={progress.pct} onClick={() => write.mutate()} disabled={!!savedGiveProblem || dirty} title={savedGiveProblem ? "Add the giveaway details and save first" : dirty ? "Save your changes first" : undefined}>Write it</WriteButton>}>
          {writing ? `The AI is writing every platform and caption language from ${kind.words.post.facts}. This takes about 20 seconds.` : `This post has no words yet. The AI can write it for every platform and caption language, from ${kind.words.post.facts}.`}
        </Alert>
      )}
      {p.ai?.fallback && !writing && <Alert tone="warn" icon={<Sparkles />}>{fallbackText(p.ai.fallback, p.ai.capScope)}</Alert>}

      {/* platform versions */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line">
        <div role="tablist" aria-label="Platform versions" className="-mb-px flex gap-1 overflow-x-auto [scrollbar-width:none]">
          {tabs.map((x) => {
            const inc = included.includes(x.id);
            return (
              <button
                key={x.id}
                role="tab"
                type="button"
                aria-selected={x.id === plat}
                onClick={() => setPlat(x.id)}
                className={cn("flex h-11 items-center gap-2 border-b-2 px-3 text-sm font-semibold whitespace-nowrap transition-colors", x.id === plat ? "border-ink text-ink" : "border-transparent text-muted-foreground hover:text-ink")}
              >
                <PlatformIcon id={x.id} />{x.name}
                {inc ? <><span className="size-1.5 rounded-full bg-ok" aria-hidden /><span className="sr-only">(included)</span></> : <span className="text-xs font-medium text-brand-text">+ Add</span>}
              </button>
            );
          })}
        </div>
        {soon.length > 0 && (
          <span className="flex items-center gap-1.5 pb-2 text-xs text-muted-foreground max-sm:hidden">
            <span className="flex -space-x-1">{soon.slice(0, 4).map((x) => <PlatformIcon key={x.id} id={x.id} size="sm" />)}</span>{soon.length} more coming soon
          </span>
        )}
      </div>

      {!onPlatform && (
        <Alert tone="brand" icon={<Plus />} action={<Button size="sm" variant="ink" onClick={() => toggleIncluded(plat)} disabled={locked}>Add {m.name}</Button>}>
          This post isn&apos;t on {m.name} yet. Add it and the AI keeps a version for {m.name} with its own limits.
        </Alert>
      )}

      <div className="md:hidden">
        <Segmented label="View" value={mView} onChange={setMView} className="w-full" options={[{ value: "edit", label: <><PenLine className="size-4" />Edit</> }, { value: "preview", label: <><Smartphone className="size-4" />Preview</> }]} />
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-[1.15fr_1fr_.9fr]">
        {/* 1 words */}
        <Card pad="lg" className={cn("flex flex-col gap-4", mView === "preview" && "max-md:hidden")} aria-labelledby="words-h" role="region">
          <div className="flex items-center justify-between">
            <h2 id="words-h" className="flex items-center gap-2 text-[17px] font-semibold"><Num n={1} />Words</h2>
            <div className="flex items-center gap-2">
              {p.ai && !p.ai.fallback ? <Badge tone="ai"><Sparkles aria-hidden />AI draft</Badge> : null}
              {!noWords && (
                <WriteButton size="sm" variant="quiet" writing={writing} pct={progress.pct} onClick={() => write.mutate()} disabled={locked || dirty || ai.isPending || check.isPending} title={dirty ? "Save your changes first" : undefined}>
                  {p.ai ? "Write again" : "Write with AI"}
                </WriteButton>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div role="tablist" aria-label="Caption language" className="flex flex-wrap gap-1">
              {langs.map((l) => {
                const lg = languages.get(l);
                return (
                  <button key={l} type="button" role="tab" aria-selected={l === lang} lang={l} onClick={() => setLang(l)}
                    className={cn("h-8 rounded-full px-3 text-[13px] font-semibold", l === lang ? "bg-ink text-paper" : "bg-sunken text-ink-2 hover:text-ink")}>
                    {lg.native}{l === defLang && <span className="ml-1 text-[11px] font-medium opacity-70">default</span>}
                    {l !== defLang && !(v.captions[l] ?? "").trim() && <span className="ml-1 text-[11px] font-medium opacity-70">empty</span>}
                  </button>
                );
              })}
            </div>
            <AddLanguage have={langs} onAdd={(l) => { setLangs([...langs, l]); setLang(l); touch(); }} disabled={locked} />
          </div>
          <div className="relative">
            <textarea
              value={cap}
              lang={lang}
              dir={L.rtl ? "rtl" : "auto"}
              disabled={locked}
              readOnly={busy}
              aria-busy={busy || undefined}
              onChange={(e) => { if (!busy) setCap(e.target.value); }}
              aria-label="Caption"
              aria-describedby="cap-count"
              rows={6}
              placeholder={lang === defLang ? "Write the caption, or let the AI write it." : `No ${L.name} caption yet. Use Translate to fill it from ${languages.get(defLang).name}.`}
              className={cn("w-full resize-y rounded-md border border-line-strong bg-surface px-3.5 py-3 pb-8 text-[15px] leading-relaxed outline-none focus:border-ink focus-visible:shadow-focus disabled:opacity-70", busy && "cursor-progress opacity-70", len > max && "border-danger")}
            />
            {ai.isPending && <Badge tone="ai" className="absolute top-2.5 right-2.5 animate-pulse"><Lock aria-hidden />Locked while the AI rewrites</Badge>}
            {writing && <Badge tone="ai" className="absolute top-2.5 right-2.5 animate-pulse"><Lock aria-hidden />Locked while the AI writes</Badge>}
            <span id="cap-count" className={cn("absolute right-3 bottom-3 text-xs tabular-nums", len > max ? "font-semibold text-danger-ink" : len > max * 0.9 ? "text-warn-ink" : "text-muted-foreground")}>
              {/* (V1 fix round 1) the count includes the hashtags: an empty caption with two hashtags read as "33 characters" */}
              {cap.trim() ? <>{fmt.number(len)} / {fmt.number(max)}{v.hashtags.length > 0 && " with hashtags"}<span className="sr-only"> characters for {m.name}{v.hashtags.length > 0 ? ", hashtags included" : ""}</span></> : <>No caption yet{v.hashtags.length > 0 && <> · {fmt.number(len)} / {fmt.number(max)} with hashtags</>}</>}
            </span>
          </div>
          <div>
            <div className="mb-1.5 text-sm font-semibold">Rewrite with AI</div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Rewrite with AI">
              {REWRITES.filter((r) => r.kind !== "translate" || lang !== defLang).filter((r) => r.kind !== "price" || (money && !findPrices(cap, ws.region).length)).map((r) => (
                <Chip key={r.kind} tone="ai" disabled={locked || busy || (r.kind !== "translate" && !cap.trim())} onClick={() => ai.mutate({ kind: r.kind, text: cap, lang, plat })}>
                  {r.kind === "translate" ? <Languages aria-hidden /> : <Sparkles aria-hidden />}{r.kind === "translate" ? `Translate from ${languages.get(defLang).native}` : r.label}
                </Chip>
              ))}
            </div>
            {undo && undo.plat === plat && undo.lang === lang && (
              <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground" role="status">
                <Sparkles className="size-3.5 text-ai" aria-hidden />{undo.simple ?? (undo.label.startsWith("Option ") ? `${undo.label} is in.` : undo.kind === "translate" ? `AI translated it into ${languages.get(undo.lang).name}.` : `AI rewrote it (${undo.label.toLowerCase()}).`)}
                <Button size="sm" variant="quiet" disabled={busy} onClick={() => { const back = undo.clean != null && undo.clean === edits.current; setCap(undo.text, undo.lang, undo.plat); setUndo(null); if (back) setDirty(false); }}><Undo2 aria-hidden />Undo</Button>
              </div>
            )}
          </div>
          {options && options.options.length > 0 && (
            <details className="group rounded-md" open={options.options.length > 1}>
              <summary className="cursor-pointer text-sm font-semibold">Caption options ({options.options.length})<span className="ml-1 font-normal text-muted-foreground">for {m.name} in {L.native}</span></summary>
              <div className="mt-2">
                <CaptionOptions set={options} current={cap} lang={lang} disabled={locked || busy}
                  onUse={(i) => { setUndo({ text: cap, lang, plat, label: `Option ${i + 1}`, clean: cleanMark() }); setCap(options.options[i].text); }} />
              </div>
            </details>
          )}
          {p.ai && p.ai.fixes.length > 0 && (
            <p className="text-xs text-muted-foreground"><ShieldCheck className="mr-1 inline size-3.5" aria-hidden />Checked before you saw it: {p.ai.fixes.slice(0, 3).join(" ")}</p>
          )}
          <HashtagInput tags={v.hashtags} onChange={(t) => setV(plat, (x) => ({ ...x, hashtags: t }))} advised={m.text.hashtagsAdvised ?? 3} platform={m.name} disabled={locked || busy} />
        </Card>

        {/* 2 media */}
        <Card pad="lg" className={cn("flex flex-col gap-3", mView === "preview" && "max-md:hidden")} aria-labelledby="media-h" role="region">
          <div className="flex items-center justify-between">
            <h2 id="media-h" className="flex items-center gap-2 text-[17px] font-semibold"><Num n={2} />Media</h2>
            <span className="text-xs text-muted-foreground">{FORMAT_LABEL[format]} · {vid?.own && vid.width && vid.height ? shapeName(vid.width, vid.height) : v.ratio}</span>
          </div>
          <div className={cn("relative overflow-hidden rounded-md bg-sunken", vid && slide === 0 && "mx-auto w-full max-w-[320px]")} style={{ aspectRatio: v.ratio.replace(":", "/") }}>
            {vid && slide === 0 ? <PostVideo video={vid} label={vid.own ? "Your video" : "The post's reel"} className="absolute inset-0 size-full" />
              : !art ? (
                // (I1) no photo yet: ContentBee doesn't make one
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-sm text-muted-foreground" data-testid="no-photo">
                  <ImagePlus className="size-8" aria-hidden />
                  {format === "text" ? "A text post has no photo." : "Add your own photo: it is posted exactly as you upload it."}
                </div>
              )
              : (
                // eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL or an uploaded photo
                <img src={art} alt={!engineOn && photos[slide] ? photos[slide].name || "Your photo" : media[0] && slide === 0 ? media[0].name || "Your photo" : product ? `${product.name} photo` : "Post image"} className="absolute inset-0 size-full object-cover" />
              )}
            {slides > 1 && <Badge className="absolute top-2.5 right-2.5">{slide + 1} / {slides}</Badge>}
          </div>
          {/* (A7 browser test) the badge sits under the image, never over the render's logo or headline */}
          <div className="flex min-h-6 flex-wrap items-center gap-2" data-testid="image-badge">
            {vid && slide === 0 ? <Badge tone={vid.failed ? "danger" : "ok"}><Clapperboard aria-hidden />{vid.own ? `Your video · ${FORMAT_LABEL[format]}` : vid.failed ? "Reel video: the product check failed" : "Reel video"}</Badge>
              : media[0] && slide === 0 ? <Badge><Upload aria-hidden />{photos.length > 1 ? `Your photos · ${photos.length}` : "Your photo"}</Badge>
              : aiImage && slide === 0 ? (badge && <Badge tone={aiImage.check.status === "fail" ? "danger" : aiImage.kind === "card" ? "neutral" : "ok"}>{aiImage.check.status === "fail" ? <ShieldAlert aria-hidden /> : <ShieldCheck aria-hidden />}{badge}</Badge>)
              : engineOn && product && aiPosts && <Badge tone="neutral"><ImageOff aria-hidden />Image not made yet</Badge>}
          </div>
          {slides > 1 && (
            <div className="flex gap-2" role="group" aria-label="Slides">
              {Array.from({ length: slides }, (_, i) => (
                <button key={i} type="button" aria-pressed={i === slide} aria-label={`Slide ${i + 1}`} onClick={() => setSlide(i)} className={cn("size-14 overflow-hidden rounded-sm border-2", i === slide ? "border-ink" : "border-transparent opacity-70 hover:opacity-100")}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
                  {slideArt(i) ? <img src={slideArt(i)} alt="" className="size-full object-cover" /> : <span className="flex size-full items-center justify-center bg-sunken"><ImagePlus className="size-4 text-muted-foreground" aria-hidden /></span>}
                </button>
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {engineOn && !vid && <Button size="sm" variant="ghost" onClick={() => newImage.mutate()} loading={newImage.isPending} disabled={locked || rerender.isPending}><Sparkles aria-hidden />New image</Button>}
            {canRerender && <Button size="sm" variant="ghost" onClick={() => rerender.mutate()} loading={rerender.isPending} disabled={locked || newImage.isPending} aria-describedby="rerender-hint"><RotateCcw aria-hidden />Re-render</Button>}
            {/* (I1) a carousel collects the owner's photos (up to the platforms' maximum); anything else takes one */}
            <MediaPicker disabled={locked} videos label={!engineOn && p.format === "carousel" && photos.length ? "Add a photo" : undefined} onPick={(im) => {
              const max = Math.min(...included.map((pid) => registry.manifest(pid).media.carousel?.max ?? 10), 10);
              if (!engineOn && p.format === "carousel" && im.kind !== "video" && !photos.some((x) => x.id === im.id)) { setMedia([...photos, im].slice(0, max)); setSlide(Math.min(photos.length, max - 1)); }
              else { setMedia([im]); setSlide(0); }
              touch();
            }} />
            {!engineOn && photos.length > 1 && slide < photos.length && <Button size="sm" variant="ghost" disabled={locked} onClick={() => { setMedia(photos.filter((_, i) => i !== slide)); setSlide(0); touch(); }}><Undo2 aria-hidden />Remove this photo</Button>}
            {media.length > 0 && <Button size="sm" variant="ghost" disabled={locked} onClick={() => { setMedia([]); setSlide(0); touch(); }}><Undo2 aria-hidden />{vid ? "Remove the video" : engineOn ? "Use the AI image" : photos.length > 1 ? "Remove the photos" : "Remove the photo"}</Button>}
          </div>
          {/* (I1) what the post still needs from the owner, and each platform's photo rules (never an automatic fix) */}
          {need && need.kind !== "video" && (
            <Alert tone="warn" icon={<ImagePlus />}>
              <span data-testid="needs-photo">{needText(need)}</span> Add your own photo: {BRAND.name} posts it exactly as you upload it, never cropped or changed.
              {textPlan.keep.length > 0 && <> Or approve it without one: {textPostNote(textPlan, (pid) => registry.manifest(pid).name)}</>}
            </Alert>
          )}
          {warnings.length > 0 && (
            <Alert tone="warn" icon={<AlertTriangle />}>
              <ul className="flex flex-col gap-1" data-testid="photo-warnings">{[...new Set(warnings.map((w) => w.text))].map((t) => <li key={t}>{t}</li>)}</ul>
              <p className="mt-1 text-xs">{PHOTO_FIX}</p>
            </Alert>
          )}
          {/* (V1) the owner's video goes out as a Reel or a feed video: only the formats these platforms take */}
          {hasOwnVideo && fmtChoices.length > 1 && (
            <Segmented label="Post the video as" size="sm" disabled={locked} value={format === "video" ? "video" : "reel"} onChange={(f) => { setVideoFmt(f as "reel" | "video"); touch(); }} className="self-start"
              options={fmtChoices.map((f) => ({ value: f, label: f === "reel" ? "Reel" : "Feed video" }))} />
          )}
          {/* (V1) a video post without the owner's video waits for it: ContentBee doesn't make videos */}
          {isVideoFormat(format) && !vid && (
            <Alert tone="info" icon={<Clapperboard />}>
              <span data-testid="needs-video">This is a video post.</span> Upload your own video (MP4, MOV or WebM, up to {Math.round(MEDIA_RULES.video.maxBytes / 1024 / 1024)} MB); {BRAND.name} checks it for each platform and posts it as it is.
            </Alert>
          )}
          {/* (A7) what the image is, and why a simpler version stands in: written by code */}
          {canRerender && <p id="rerender-hint" className="-mt-1 text-xs text-muted-foreground">Re-render uses your product&apos;s current name and price.</p>}
          {aiImage && !media[0] && <p className="text-xs text-muted-foreground" data-testid="image-label">{imageLabel(aiImage)}</p>}
          {/* (A7.5 browser test) the photo tip, in the workspace language's words (never blocking) */}
          {aiImage && !media[0] && imageTip(aiImage) && <p className="text-xs text-muted-foreground" data-testid="image-tip"><Lightbulb className="mr-1 inline size-3.5" aria-hidden /><b className="font-medium text-ink">Tip for a better photo:</b> {imageTip(aiImage)}</p>}
          {vid && <p className="text-xs text-muted-foreground" data-testid="video-label">{vid.label}</p>}
          {/* (A8 re-test) a newer render ("New video" on Telegram or in Approvals) waits for a person: the post keeps its video */}
          {vid && p.newVideo?.src && !locked && <NewVideoReady postId={p.id} video={p.newVideo} canEdit />}
        </Card>

        {/* 3 preview */}
        <Card pad="md" className={cn("flex flex-col gap-3 md:col-span-2 xl:col-span-1", mView === "edit" && "max-md:hidden")} aria-labelledby="pv-h" role="region">
          <div className="flex items-center justify-between">
            <h2 id="pv-h" className="flex items-center gap-2 text-[17px] font-semibold"><Num n={3} />Preview</h2>
            <Button size="icon-sm" variant="quiet" aria-label={pvDark ? "Preview in light mode" : "Preview in dark mode"} aria-pressed={pvDark} onClick={() => setPvDark(!pvDark)}><SunMoon aria-hidden /></Button>
          </div>
          {fmts.length > 1 && <Segmented label="Preview format" size="sm" value={pf} onChange={setPvFmt} className="w-full" options={fmts.map((f) => ({ value: f, label: PREVIEW_LABEL[f] }))} />}
          <PhonePreview m={m} format={pf} image={p.format === "text" ? null : pvArt} video={slide === 0 ? vid : null} ratio={v.ratio} caption={cap} hashtags={v.hashtags} lang={lang}
            account={acct ? (acct.handle.startsWith("@") ? acct.handle.slice(1) : acct.name) : workspaceLabel(ws.name)} logo={ws} time={fmt.time(at)} dark={pvDark} />
        </Card>
      </div>

      {/* ready to go */}
      <div className="mt-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="flex items-center gap-2 text-[19px] font-semibold"><Rocket className="size-5" aria-hidden />Ready to go</h2>
        <span className="text-sm text-muted-foreground">Checked for {included.map((x) => registry.manifest(x).name).join(" + ")}</span>
      </div>
      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Card pad="lg" ref={gateRef as never} role="region" aria-labelledby="gate-h" className="scroll-mt-24">
          <div className="mb-2 flex flex-wrap items-center gap-3">
            <ScoreRing score={curGate?.score ?? score} />
            <div className="min-w-0 flex-1">
              <h3 id="gate-h" className="font-semibold">Quality check</h3>
              <p className="text-sm text-muted-foreground">{curHead.long}</p>
            </div>
            <Button size="sm" variant="ghost" onClick={() => check.mutate()} loading={check.isPending} disabled={locked || busy || dirty} title={dirty ? "Save your changes first" : undefined}><RefreshCw aria-hidden />Check with AI</Button>
          </div>
          {included.length > 1 && (
            <Segmented label="Checks for" size="sm" value={curGate.pid} onChange={setPlat} className="mb-1" options={gate.map((g) => {
              const n = g.checks.filter((c) => c.status === "fail").length;
              return { value: g.pid, label: <><PlatformIcon id={g.pid} size="sm" />{registry.manifest(g.pid).name}{n ? <span className="ml-1 rounded-full bg-danger px-1.5 text-[10px] text-white">{n}</span> : null}</> };
            })} />
          )}
          {curGate && <GateList checks={curGate.checks} onFix={fix} disabled={locked || busy} />}
          {p.review && (
            <section aria-labelledby="review-h" className="mt-3 border-t border-line pt-3">
              <div className="mb-1 flex flex-wrap items-center gap-2">
                <h4 id="review-h" className="flex items-center gap-1.5 text-sm font-semibold"><Sparkles className="size-4 text-ai" aria-hidden />AI review</h4>
                {p.review.needsPerson ? <Badge tone="warn"><ShieldAlert aria-hidden />Needs a person</Badge> : p.review.by === "ai" ? <Badge tone="ok"><ShieldCheck aria-hidden />Passed</Badge> : null}
                {triesText(p.review) && <span className="text-xs text-muted-foreground">{triesText(p.review)}</span>}
                {!review && <span className="text-xs text-muted-foreground">Changed since, so it counts again when you save and check or send it.</span>}
              </div>
              {p.review.needsPerson && <p className="mb-1 text-sm">{p.review.reasons.slice(0, 3).join(" ")}</p>}
              {p.review.by === "rules" && <p className="mb-1 text-xs text-muted-foreground">{reviewUnavailableText(p.review.unavailable)}</p>}
              {p.review.checks.length > 0 && <GateList checks={p.review.checks} onFix={() => {}} disabled label="AI review checks" />}
            </section>
          )}
        </Card>
        <Card pad="lg" role="region" aria-labelledby="when-h">
          <div className="mb-3 flex items-baseline justify-between gap-2">
            <h3 id="when-h" className="font-semibold">When to post</h3>
            <span className="text-xs text-muted-foreground">{fmt.tzName()}</span>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <label className="flex flex-col gap-1 text-sm font-medium">Day
              <Input type="date" value={date} min={fmt.today} disabled={locked} onChange={(e) => { if (e.target.value) { setDate(e.target.value); touch(); } }} />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">Time
              <NativeSelect value={String(hour)} disabled={locked} onChange={(e) => { setHour(Number(e.target.value)); touch(); }}>
                {HOURS.map((h) => <option key={h} value={h} disabled={`${date}T${pad(h)}:59` < fmt.nowWall}>{fmt.time(`${date}T${pad(h)}:00`)}{grid && h === best ? " · best" : ""}</option>)}
              </NativeSelect>
            </label>
          </div>
          {/* only once the audience data is here: before that, "best" is a guess that would change under the person's click */}
          {grid && <Alert tone="brand" icon={<Sparkles />} className="mt-3"
            action={hour !== best && !locked ? <Button size="sm" variant="ink" onClick={() => { setHour(best); touch(); }}>Use {fmt.time(`${date}T${pad(best)}:00`)}</Button> : undefined}>
            {hour === best ? `${fmt.time(at)} is the best time on ${fmt.weekday(date, "long")}s for ${m.name}.` : `Your followers are most active around ${fmt.time(`${date}T${pad(best)}:00`)} on ${fmt.weekday(date, "long")}s.`}
          </Alert>}
        </Card>
      </div>

      {/* phone action bar (in a portal: the page container animates, which would pin it to the page) */}
      <BodyPortal><div className="fixed inset-x-0 bottom-[calc(64px+env(safe-area-inset-bottom))] z-30 flex gap-2 border-t border-line bg-surface/95 px-4 py-2.5 backdrop-blur md:hidden">
        <GuardedButton variant="ghost" className="flex-1" onClick={() => save.mutate()} loading={save.isPending} disabled={locked || busy}><Save aria-hidden />Save</GuardedButton>
        <GuardedButton className="flex-[1.4]" onClick={() => send.mutate()} loading={send.isPending} disabled={locked || busy || sendBtn.disabled}>{sendBtn.scheduled ? <CalendarCheck aria-hidden /> : <Send aria-hidden />}{sendBtn.short}</GuardedButton>
      </div></BodyPortal>
    </div>
  );
}

function BodyPortal({ children }: { children: ReactNode }) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- document.body only exists after mount
  useEffect(() => setEl(document.body), []);
  return el ? createPortal(children, el) : null;
}

function Num({ n }: { n: number }) {
  return <span className="grid size-6 place-items-center rounded-full bg-ink text-xs text-paper" aria-hidden>{n}</span>;
}

function AddLanguage({ have, onAdd, disabled }: { have: LanguageCode[]; onAdd: (l: LanguageCode) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const offered = useOfferedLanguage(useWorkspace().data?.languages.captions);
  const more = languages.captionLanguages().filter((l) => offered(l) && !have.includes(l.code));
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild><Button size="sm" variant="quiet" disabled={disabled}><Plus aria-hidden />Add language</Button></PopoverTrigger>
      <PopoverContent align="end" className="w-60 p-1.5">
        <div className="px-2.5 py-1.5 text-xs text-muted-foreground">Add a caption language</div>
        {more.length ? more.map((l) => (
          <button key={l.code} type="button" className="flex w-full items-center justify-between rounded-sm px-2.5 py-2 text-left text-sm hover:bg-sunken" onClick={() => { onAdd(l.code); setOpen(false); }}>
            <span lang={l.code}>{l.native}</span><span className="text-xs text-muted-foreground">{l.name}</span>
          </button>
        )) : <div className="px-2.5 pb-2 text-xs text-muted-foreground">Every caption language is already added.</div>}
      </PopoverContent>
    </Popover>
  );
}
