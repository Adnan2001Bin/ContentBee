"use client";
import { ArrowRight, Bookmark, CalendarDays, ChartColumn, Check, CircleCheck, CirclePlay, Ellipsis, Heart, House, Inbox, MessageCircle, Play, Plus, Send, Settings } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { PlatformIcon } from "@/components/platform/platform-icon";
import { Bubble, InlineKeyboard, MediaBubble, Phone, SystemLine } from "@/components/telegram/phone";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Chip, Logo } from "@/components/ui/misc";
import { ScoreRing } from "@/components/ui/score-ring";
import { BRAND } from "@contentbee/shared/brand";
import { formatDateRange, wallTimeToInstant } from "@contentbee/shared/rules/format";
import { registry } from "@contentbee/shared/platforms/registry";
import { ArtPlaceholder, WeekGrid, WinBar, artFor, captionLangs, fmt, isShowcaseEmpty, productById, productImg, useShowcase, weekOf, type Showcase } from "./showcase";
import { useSystemSettings } from "@/lib/api/use-system-settings";
import { SIGNUP_HREF } from "./site-shell";

const listFormat = (items: string[]) => new Intl.ListFormat("en", { style: "long", type: "conjunction" }).format(items);

export function Hero() {
  const [demo, setDemo] = useState(false);
  const { days } = useSystemSettings().trial;
  const platforms = listFormat(registry.enabled().map((p) => p.name));
  return (
    <section className="mk-hero" id="top" aria-labelledby="hero-title">
      <div className="berry-bg" aria-hidden />
      <div className="dawn-glow" aria-hidden />
      <div className="mk-wrap wide relative">
        <Link
          href="#approve"
          className="h-in inline-flex h-[34px] items-center gap-2.5 rounded-full border border-line bg-surface pr-3.5 pl-[5px] text-[13px] font-medium text-ink-2 shadow-xs transition-colors hover:border-line-strong"
          style={{ ["--i" as string]: 0 }}
        >
          <Badge tone="solid-brand">New</Badge>
          <span>Approve posts on Telegram in one tap</span>
          <ArrowRight className="size-4" aria-hidden />
        </Link>
        <h1 id="hero-title" className="h-in two-tone mx-auto mt-[26px] max-w-[980px] type-display-xl" style={{ ["--i" as string]: 1 }}>
          Your AI marketing team. <span className="tone block">You just approve.</span>
        </h1>
        <p className="h-in mx-auto mt-[22px] max-w-[640px] type-lead text-ink-2 max-md:text-lg max-md:leading-7" style={{ ["--i" as string]: 2 }}>
          Add your products. {BRAND.name} makes the posts. You approve with one tap.
        </p>
        <div className="h-in mt-[34px] flex flex-wrap justify-center gap-3" style={{ ["--i" as string]: 3 }}>
          <Button asChild size="xl" className="max-md:w-full">
            <Link href={SIGNUP_HREF}>
              Start free trial
              <ArrowRight />
            </Link>
          </Button>
          <Button size="xl" variant="ghost" className="max-md:w-full" onClick={() => setDemo(true)}>
            <CirclePlay />
            Watch the 60-second demo
          </Button>
        </div>
        <ul className="h-in mt-[22px] flex flex-wrap justify-center gap-x-[22px] gap-y-2 text-[13px] text-muted-foreground" style={{ ["--i" as string]: 4 }}>
          {[`${days} days free`, platforms, "Never your password"].map((t) => (
            <li key={t} className="inline-flex items-center gap-1.5">
              <CircleCheck className="size-4 text-ok" aria-hidden />
              {t}
            </li>
          ))}
        </ul>
        <HeroStage />
      </div>
      <DemoDialog open={demo} onOpenChange={setDemo} />
    </section>
  );
}

/* ---------- product composition ---------- */
function HeroStage() {
  const q = useShowcase();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      if (window.innerWidth <= 760) el.style.removeProperty("--s");
      else el.style.setProperty("--s", String(Math.min(1, el.clientWidth / 1300)));
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const ready = q.data && !isShowcaseEmpty(q.data) ? q.data : null;
  return (
    <div className="stage" ref={ref} data-testid="hero-stage" aria-busy={q.isPending}>
      <div className={cn("stage-in", !ready && "stage-wait")} role="img" aria-label={`${BRAND.name}'s weekly calendar, a post waiting for approval on Telegram, and the published post`}>
        {ready ? (
          <StagePieces d={ready} />
        ) : (
          <>
            <div className="st-el st-win">
              <ArtPlaceholder className={cn("size-full", q.isPending && "skel")}>{q.isPending ? null : "The preview will be back soon."}</ArtPlaceholder>
            </div>
            <div className="st-el st-phone" style={{ ["--i" as string]: 1 }}>
              <ArtPlaceholder className={cn("h-[520px] w-[258px] rounded-[34px]", q.isPending && "skel")} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function StagePieces({ d }: { d: Showcase }) {
  const f = fmt(d.workspace);
  const post = d.hero;
  const plat = registry.manifest(post.platforms[0]);
  const today = d.clock.wall.slice(0, 10);
  const week = weekOf(d);
  const planned = week.reduce((n, day) => n + day.posts.length, 0);
  const waiting = week[0].posts.filter((p) => p.status === "review").length;
  const r = d.workspace.region;
  const range = formatDateRange(wallTimeToInstant(`${week[0].date}T12:00`, r.timezone), wallTimeToInstant(`${week[6].date}T12:00`, r.timezone), r);
  const published = [...d.posts].reverse().find((p) => p.status === "published");
  const account = d.accounts.find((a) => a.platform === plat.id);
  const handle = (account?.handle ?? d.workspace.name).replace(/^@/, "");
  const langs = captionLangs(d.workspace);
  const first = d.members[0]?.name.split(" ")[0] ?? "";
  const firstSentence = (s: string) => `${s.split(/(?<=[.!?])\s/)[0]}`;

  return (
    <>
      <div className="st-el st-win" style={{ ["--i" as string]: 0 }}>
        <div className="win h-full">
          <WinBar url={`${BRAND.domain}/app/calendar`} />
          <div className="flex min-h-0 flex-1">
            <div className="flex w-[54px] shrink-0 flex-col items-center gap-1.5 border-r border-line bg-paper py-3" aria-hidden>
              <Logo markOnly className="mb-2 h-[28px]" />
              {[House, CalendarDays, Inbox, Send, ChartColumn, Settings].map((I, i) => (
                <span key={i} className={cn("relative grid size-[34px] place-items-center rounded-[10px] text-muted-foreground [&_svg]:size-[18px]", i === 1 && "bg-surface text-brand-text shadow-xs ring-1 ring-line")}>
                  <I />
                  {i === 2 && waiting > 0 && <b className="absolute -top-[3px] -right-[5px] grid h-4 min-w-4 place-items-center rounded-full bg-danger px-1 text-[9.5px] text-white">{waiting}</b>}
                </span>
              ))}
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-3 px-[18px] py-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-display text-[19px] leading-[1.2] font-[650]">This week</div>
                  <div className="type-micro text-muted-foreground">
                    {range} · {d.workspace.name} · {planned} posts planned
                  </div>
                </div>
                <div className="flex items-center gap-2" aria-hidden>
                  <span className="flex rounded-md border border-line bg-sunken p-[3px] text-xs">
                    <span className="rounded-[7px] bg-surface px-2.5 py-0.5 font-semibold shadow-xs">Week</span>
                    <span className="px-2.5 py-0.5 text-muted-foreground">Month</span>
                  </span>
                  <span className="inline-flex h-7 items-center gap-1 rounded-sm bg-brand px-2.5 text-xs font-semibold text-brand-on">
                    <Plus className="size-4" />
                    Create
                  </span>
                </div>
              </div>
              <WeekGrid d={d} />
            </div>
          </div>
        </div>
      </div>

      <div className="st-el st-ig" style={{ ["--i" as string]: 2 }}>
        <div className="float overflow-hidden rounded-xl border border-line bg-surface text-[13px] shadow-lg">
          <div className="flex items-center gap-2 px-3 py-2.5">
            <PlatformIcon id={plat.id} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-semibold">{handle}</div>
              <div className="text-[11px] text-muted-foreground">
                {d.workspace.city}, {d.workspace.region.country}
              </div>
            </div>
            <Ellipsis className="size-4" aria-hidden />
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element -- generated art */}
          <img src={productImg(productById(d, post.productId))} alt="" className="aspect-square w-full bg-sunken object-cover" />
          <div className="flex gap-3.5 px-3 pt-2.5 pb-1 text-ink-2 [&_svg]:size-5" aria-hidden>
            <Heart />
            <MessageCircle />
            <Send />
            <span className="flex-1" />
            <Bookmark />
          </div>
          <div className="px-3 pt-1 pb-3 leading-[1.45]">
            <b>{handle}</b> {firstSentence(post.captions[langs[0]?.code] ?? "")}
            {langs.slice(1).map((l) => (
              <div key={l.code} className="mt-1 text-ink-2">
                {firstSentence(post.captions[l.code] ?? "")}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="st-el st-phone" style={{ ["--i" as string]: 1 }}>
        <Phone subtitle={`bot · ${d.workspace.name}`}>
          <SystemLine>Today</SystemLine>
          <Bubble time={f.time(`${today}T08:00`)}>
            ☀️ Good morning{first ? `, ${first}` : ""}! {waiting} {waiting === 1 ? "post needs" : "posts need"} you today.
          </Bubble>
          <PreviewBubble d={d} />
          <InlineKeyboard buttons={[{ label: "✅ Approve", wide: true, hot: true }, { label: "✏️ Edit" }, { label: "❌ Reject" }]} />
        </Phone>
      </div>

      <div className="st-el st-chip1" style={{ ["--i" as string]: 3 }}>
        <div className="fchip float d2">
          {post.score != null && <ScoreRing score={post.score} size="sm" />}
          <div>
            <b>Quality {post.score}/100</b>
            <div className="fchip-sub type-micro text-muted-foreground">Price, photo and tone checked</div>
          </div>
        </div>
      </div>
      {published && (
        <div className="st-el st-chip2" style={{ ["--i" as string]: 4 }}>
          <div className="fchip float">
            <span className="grid size-7 place-items-center rounded-[8px] bg-ok-tint text-ok-ink">
              <Check className="size-4" aria-hidden />
            </span>
            <div>
              <b>Published on {registry.manifest(published.platforms[0]).name}</b>
              <div className="fchip-sub type-micro text-muted-foreground">
                “{published.title}” · {f.time(published.scheduledAt)}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** The post preview message the bot sends for approval. */
export function PreviewBubble({ d }: { d: Showcase }) {
  const f = fmt(d.workspace);
  const post = d.hero;
  const lang = captionLangs(d.workspace)[0]?.code ?? d.workspace.languages.default;
  return (
    <MediaBubble src={artFor(d, post)} time={f.time(`${d.clock.wall.slice(0, 10)}T09:30`)}>
      <b className="font-semibold">New post for {registry.manifest(post.platforms[0]).name}</b> · today {f.time(post.scheduledAt)}
      <div className="mt-1 line-clamp-2">{post.captions[lang]}</div>
      <div className="mt-1 type-micro text-muted-foreground">Quality {post.score}/100 · all checks passed</div>
    </MediaBubble>
  );
}


/* ---------- platform strip ---------- */
export function PlatformStrip() {
  const live = registry.enabled();
  const soon = registry.comingSoon();
  const row = (copy: boolean) => (
    <div className={cn("ps-row", copy && "copy")} aria-hidden={copy || undefined}>
      {live.map((p) => (
        <span key={p.id} className="inline-flex h-[52px] items-center gap-2.5 rounded-[14px] border border-line bg-surface pr-4 pl-2.5 text-sm font-semibold whitespace-nowrap shadow-xs">
          <PlatformIcon id={p.id} size="md" />
          {p.name}
          <Badge tone="ok" className="h-5 px-[7px] text-[11px]">
            <Check aria-hidden />
            Live
          </Badge>
        </span>
      ))}
      {soon.length > 0 && (
        <>
          <span className="mx-2.5 h-7 w-px bg-line-strong" aria-hidden />
          <span className="mr-1 text-[11px] font-bold tracking-[.06em] whitespace-nowrap text-muted-foreground uppercase">Coming soon</span>
          {soon.map((p) => (
            <span key={p.id} className="inline-flex h-10 items-center gap-2 rounded-[12px] border border-dashed border-line-strong px-2.5 text-[13.5px] font-medium whitespace-nowrap text-muted-foreground">
              <PlatformIcon id={p.id} />
              {p.name}
            </span>
          ))}
        </>
      )}
    </div>
  );
  return (
    <section className="pt-9 pb-2" aria-labelledby="ps-title">
      <div className="mk-wrap wide">
        <h2 id="ps-title" className="mb-[18px] text-center text-[13px] font-normal text-muted-foreground">
          Posts for you on
        </h2>
        <div className="ps-mask">
          <div className="ps-track">
            {row(false)}
            {row(true)}
          </div>
        </div>
      </div>
    </section>
  );
}

/* ---------- demo video ---------- */
const CHAPTERS = ["0:00 Set up", "0:12 The plan", "0:24 A post is made", "0:38 Approve on Telegram", "0:50 Results"];

function DemoDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [chapter, setChapter] = useState(0);
  const { data } = useShowcase();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(860px,calc(100vw-32px))] max-w-none sm:max-w-none">
        <DialogHeader>
          <DialogTitle>{BRAND.name} in 60 seconds</DialogTitle>
          <DialogDescription className="sr-only">A short demo video (placeholder)</DialogDescription>
        </DialogHeader>
        <div className="video-ph">
          <div className="berry-bg absolute inset-0 opacity-50" aria-hidden />
          <div className="relative flex flex-col items-center">
            <span className="grid size-[72px] place-items-center rounded-full bg-brand text-brand-on shadow-glow">
              <Play className="size-6" aria-hidden />
            </span>
            <span className="mt-2 text-sm opacity-80">
              Video placeholder{data ? ` · ${data.workspace.name}'s first week` : ""} · from {CHAPTERS[chapter].split(" ")[0]}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Chapters">
          {CHAPTERS.map((c, i) => (
            <Chip key={c} selected={chapter === i} onClick={() => setChapter(i)}>
              {c}
            </Chip>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
