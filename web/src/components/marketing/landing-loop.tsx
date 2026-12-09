"use client";
/* "How it works": the weekly loop as a pinned scroll story (desktop) or swipe cards (tablet and phone). */
import { CalendarPlus, Check, ShieldCheck, Sparkles, TriangleExclamationPoint } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "cn";
import { PlatformIcon, PlatformStack } from "@/components/platform/platform-icon";
import { ResearchLabel, StatusBadge } from "@/components/post/status-badge";
import { Bubble, InlineKeyboard } from "@/components/telegram/phone";
import { Badge } from "@/components/ui/badge";
import { PublishTracker, ScoreRing } from "@/components/ui/score-ring";
import { formatCompact, formatNumber, formatPercent } from "@/lib/format";
import { registry } from "@/platforms/registry";
import type { Kpi } from "@/mocks/types";
import { PreviewBubble } from "./landing-hero";
import { ArtPlaceholder, WeekGrid, WinBar, artFor, captionLangs, fmt, isShowcaseEmpty, productById, productImg, useShowcase, type Showcase } from "./showcase";
import { SectionHead } from "./site-shell";

type Step = { t: string; d: (s: Showcase | null) => string; url: string; body: (s: Showcase) => ReactNode };

const TONES = ["Friendly", "Elegant", "Playful", "Professional"];
const MIX_COLORS = ["var(--brand)", "var(--ai)", "var(--info)", "var(--teal)", "var(--slate)"];

function kpiValue(k: Kpi, locale: string) {
  if (k.unit === "percent") return formatPercent(k.value, locale);
  if (k.unit === "signed") return `${k.value > 0 ? "+" : ""}${formatNumber(k.value, locale)}`;
  return formatCompact(k.value, locale);
}
function kpiDelta(k: Kpi, locale: string) {
  const sign = k.delta.value > 0 ? "+" : "";
  if (k.delta.unit === "percent") return `${sign}${formatPercent(k.delta.value, locale, 0)}`;
  if (k.delta.unit === "points") return `${sign}${formatNumber(k.delta.value, locale)} pts`;
  return `${sign}${formatNumber(k.delta.value, locale)}`;
}

const STEPS: Step[] = [
  {
    t: "Set up",
    d: () => "Tell ContentBee about your shop, your tone and your products. Connect your Page with the official login. About 6 minutes.",
    url: "brand",
    body: (s) => {
      const ws = s.workspace;
      const f = fmt(ws);
      return (
        <>
          <div className="flex items-center gap-3">
            <span className="grid size-11 place-items-center rounded-[12px] text-[15px] font-bold text-white" style={{ background: ws.color }}>
              {ws.initials}
            </span>
            <div className="min-w-0 flex-1">
              <div className="type-card-title">{ws.name}</div>
              <div className="type-micro text-muted-foreground">
                {ws.city} · {ws.hours.split(",")[0]}
              </div>
            </div>
            <Badge tone="ok">
              <Check aria-hidden />
              Business brain ready
            </Badge>
          </div>
          <p className="line-clamp-2 text-sm text-ink-2">{ws.about}</p>
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-[52px] text-sm text-muted-foreground">Tone</span>
            {TONES.map((t) => (
              <span key={t} className={cn("inline-flex h-[26px] items-center rounded-full border px-3 text-[13px]", t.toLowerCase() === ws.brand.tone ? "border-brand bg-brand-tint font-semibold text-ink" : "border-line text-ink-2")}>
                {t}
              </span>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <span className="w-[52px] text-sm text-muted-foreground">Colours</span>
            {ws.brand.colors.map((c) => (
              <span key={c} className="size-6 rounded-full ring-1 ring-line" style={{ background: c }} />
            ))}
            <span className="flex-1" />
            <span className="text-sm text-muted-foreground">Languages</span>
            {captionLangs(ws).map((l) => (
              <Badge key={l.code} title={l.name}>
                {l.code.toUpperCase()}
              </Badge>
            ))}
          </div>
          <div className="grid grid-cols-4 gap-2">
            {s.products.slice(0, 4).map((p) => (
              <div key={p.id}>
                {/* eslint-disable-next-line @next/next/no-img-element -- generated art */}
                <img src={productImg(p)} alt="" className="aspect-square w-full rounded-[10px] object-cover" />
                <div className="mt-1 truncate type-micro font-semibold">{p.name}</div>
                <div className="type-micro text-muted-foreground">{f.money(p.price)}</div>
              </div>
            ))}
          </div>
          <div className="mt-auto flex items-center gap-2 text-sm text-muted-foreground">
            <PlatformStack ids={registry.enabled().map((p) => p.id)} />
            Connected with the official login · we never see your password
          </div>
        </>
      );
    },
  },
  {
    t: "Research",
    d: () => "Every week it checks trends, holidays, your competitors and your own results. Every finding is labelled Verified, Estimated or AI suggestion.",
    url: "research",
    body: (s) => (
      <>
        <div className="tile-mini border-brand-tint-2! bg-brand-tint!">
          <div className="flex items-center justify-between">
            <ResearchLabel kind={s.research.top.label} />
            <span className="type-micro text-muted-foreground">Top opportunity</span>
          </div>
          <div className="mt-2 type-card-title">{s.research.top.title}</div>
          <div className="mt-1 type-micro text-muted-foreground">Source: {s.research.top.source}</div>
        </div>
        {s.research.findings.slice(1, 4).map((x) => (
          <div key={x.id} className="tile-mini">
            <div className="flex items-center justify-between">
              <ResearchLabel kind={x.label} />
              <span className="type-micro text-muted-foreground">{x.topic}</span>
            </div>
            <div className="mt-2 text-sm font-semibold">{x.title}</div>
            <div className="mt-1 type-micro text-muted-foreground">{x.source}</div>
          </div>
        ))}
      </>
    ),
  },
  {
    t: "Plan",
    d: () => "Your week is planned around the research: what to post, on which platform, and at the hour your customers are online.",
    url: "calendar",
    body: (s) => (
      <>
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="type-card-title">
              Week {s.research.week} · {s.posts.filter((p) => p.scheduledAt.slice(0, 10) >= s.clock.wall.slice(0, 10)).slice(0, 14).length} posts
            </div>
            <div className="type-micro text-muted-foreground">Mix: {s.research.mix.map((m) => m.pillar.toLowerCase()).join(", ")}</div>
          </div>
          <Badge tone="brand">
            <Sparkles aria-hidden />
            Plan ready
          </Badge>
        </div>
        <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-[6px]">
          {s.research.mix.map((m, i) => (
            <span key={m.pillar} title={`${m.pillar} ${m.percent}%`} style={{ flex: m.percent, background: MIX_COLORS[i % MIX_COLORS.length] }} />
          ))}
        </div>
        <WeekGrid d={s} withImg={false} days={5} />
      </>
    ),
  },
  {
    t: "Create",
    d: (s) => {
      const langs = s ? captionLangs(s.workspace).map((l) => l.name) : [];
      const all = langs.length ? `in ${new Intl.ListFormat("en", { type: "conjunction" }).format(langs)} (or any supported language)` : "in your languages";
      return `Captions ${all}, images from your real product photos and short reels. A quality check runs on every post.`;
    },
    url: "studio",
    body: (s) => {
      const post = s.hero;
      const langs = captionLangs(s.workspace);
      return (
        <div className="flex min-h-0 flex-1 items-start gap-4">
          <div className="relative w-[42%]">
            {/* eslint-disable-next-line @next/next/no-img-element -- generated art */}
            <img src={productImg(productById(s, post.productId))} alt="" className="aspect-[4/5] w-full rounded-[12px] object-cover" />
            <Badge tone="ok" className="absolute bottom-2 left-2">
              <Check aria-hidden />
              Product unchanged
            </Badge>
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="flex rounded-md border border-line bg-sunken p-[3px] text-xs">
                {langs.map((l, i) => (
                  <span key={l.code} className={cn("rounded-[7px] px-2.5 py-0.5", i === 0 ? "bg-surface font-semibold shadow-xs" : "text-muted-foreground")}>
                    {l.code.toUpperCase()}
                  </span>
                ))}
              </span>
              <PlatformIcon id={post.platforms[0]} />
            </div>
            {langs.map((l, i) => (
              <p key={l.code} className={cn("text-sm leading-[1.55]", i > 0 && "text-ink-2")}>
                {post.captions[l.code]}
              </p>
            ))}
            <div className="flex items-center gap-3 border-t border-line pt-2">
              {post.score != null && <ScoreRing score={post.score} />}
              <ul className="flex-1 text-xs">
                {s.checks.slice(0, 3).map((c) => (
                  <li key={c.label} className="flex items-center gap-1.5 py-0.5">
                    {c.status === "pass" ? <Check className="size-3.5 text-ok" aria-hidden /> : <TriangleExclamationPoint className="size-3.5 text-warn" aria-hidden />}
                    {c.label}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      );
    },
  },
  {
    t: "Approve",
    d: () => "Each post arrives on Telegram with a preview and buttons. Approve, edit, or reply in your own words: “make it shorter”.",
    url: "approvals",
    body: (s) => {
      const f = fmt(s.workspace);
      const p = productById(s, s.hero.productId);
      const today = s.clock.wall.slice(0, 10);
      return (
        <div className="chat-bg flex flex-1 flex-col justify-end gap-2 overflow-hidden rounded-[14px] p-3">
          <PreviewBubble d={s} />
          <Bubble from="me" time={`${f.time(`${today}T09:34`)} ✓✓`}>
            make the caption shorter and add the price
          </Bubble>
          <Bubble time={f.time(`${today}T09:34`)}>
            ✏️ Here is a shorter version: “{s.hero.title} 🌿 {p ? `${f.money(p.price)} · ${p.sizes}` : ""}.”
          </Bubble>
          <InlineKeyboard buttons={[{ label: "✅ Approve", wide: true, hot: true }, { label: "✏️ Edit" }, { label: "❌ Reject" }]} />
        </div>
      );
    },
  },
  {
    t: "Publish",
    d: () => "Approved posts go out on time through the official APIs. If something fails, it retries and tells you why, in plain words.",
    url: "queue",
    body: (s) => {
      const f = fmt(s.workspace);
      const live = s.posts.find((p) => p.status === "publishing");
      const done = s.posts.filter((p) => p.status === "published").slice(-2).reverse();
      return (
        <>
          {live && (
            <div className="tile-mini">
              <div className="flex items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element -- generated art */}
                <img src={artFor(s, live)} alt="" className="size-11 rounded-[10px] object-cover" />
                <div className="min-w-0 flex-1">
                  <div className="type-card-title">{live.title}</div>
                  <div className="type-micro text-muted-foreground">{live.platforms.map((i) => registry.manifest(i).name).join(" + ")}</div>
                </div>
                <StatusBadge status="publishing" />
              </div>
              <PublishTracker step={3} className="mt-4" />
            </div>
          )}
          {done.map((p) => (
            <div key={p.id} className="tile-mini flex items-center gap-3">
              <PlatformStack ids={p.platforms} size="md" />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold">{p.title}</div>
                <div className="type-micro text-muted-foreground">{f.time(p.scheduledAt)}</div>
              </div>
              <StatusBadge status="published" />
            </div>
          ))}
          <div className="mt-auto flex items-center gap-2 text-sm text-muted-foreground">
            <ShieldCheck className="size-4" aria-hidden />
            Retries up to 3 times, then tells you on Telegram.
          </div>
        </>
      );
    },
  },
  {
    t: "Learn",
    d: () => "It measures every post and changes next week’s plan. You always see why, and you can undo it.",
    url: "analytics",
    body: (s) => {
      const loc = s.workspace.region.locale;
      const max = Math.max(...s.analytics.byFormat.map((b) => b.value), 1);
      const insight = s.analytics.insights[0];
      return (
        <>
          <div className="grid grid-cols-3 gap-2.5">
            {s.analytics.kpis.slice(0, 3).map((k) => (
              <div key={k.key} className="rounded-[12px] bg-sunken p-3">
                <div className="type-micro text-muted-foreground">{k.label}</div>
                <div className="mt-1 font-display text-[26px] leading-[1.1] font-bold tracking-[-0.02em]">{kpiValue(k, loc)}</div>
                <span className={cn("type-micro font-semibold", k.up ? "text-ok-ink" : "text-danger-ink")}>{kpiDelta(k, loc)}</span>
              </div>
            ))}
          </div>
          <div className="tile-mini">
            <div className="mb-2 text-sm text-muted-foreground">Reach vs your average, by format</div>
            <ul className="flex flex-col gap-1.5">
              {s.analytics.byFormat.slice(0, 4).map((b) => (
                <li key={b.key} className="flex items-center gap-2 text-xs">
                  <span className="w-20 shrink-0">{b.key}</span>
                  <span className="h-2 flex-1 overflow-hidden rounded-full bg-sunken">
                    <span className="block h-full rounded-full bg-brand" style={{ width: `${(b.value / max) * 100}%` }} />
                  </span>
                  <span className="w-10 text-right tabular-nums">{formatNumber(b.value, loc)}×</span>
                </li>
              ))}
            </ul>
          </div>
          {insight && (
            <div className="tile-mini border-brand-tint-2! bg-brand-tint!">
              <div className="flex items-center justify-between">
                <ResearchLabel kind={insight.label} />
                <span className="type-micro text-muted-foreground">Why? {insight.evidence.split("·")[0].trim()}</span>
              </div>
              <div className="mt-2 text-sm font-semibold">{insight.title}</div>
              <div className="mt-1 flex items-center gap-1 type-micro">
                <CalendarPlus className="size-4" aria-hidden />
                {insight.change}
              </div>
            </div>
          )}
        </>
      );
    },
  },
];

function Screen({ s, step }: { s: Showcase; step: Step }) {
  return (
    <div className="win">
      <WinBar url={`app.contentbee.example/${step.url}`} />
      <div className="scr-body">{step.body(s)}</div>
    </div>
  );
}

export function WeeklyLoop() {
  const q = useShowcase();
  const d = q.data && !isShowcaseEmpty(q.data) ? q.data : null;
  const [cur, setCur] = useState(0);
  const [card, setCard] = useState(0);
  const stepRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    if (!("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver(
      (ents) => ents.forEach((en) => en.isIntersecting && setCur(Number((en.target as HTMLElement).dataset.step))),
      { rootMargin: "-45% 0px -45% 0px" }
    );
    stepRefs.current.forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, []);

  const pick = (i: number) => {
    setCur(i);
    stepRefs.current[i]?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  return (
    <section className="mk-sec tight" id="how" aria-labelledby="how-title">
      <div className="mk-wrap">
        <SectionHead
          id="how-title"
          eyebrow="How it works"
          title="One loop, every week."
          tone="It gets better each time."
          lead="Set it up once in about 6 minutes. After that, ContentBee runs the week and checks with you before anything goes out."
        />
        <div className="loop-grid">
          <ol>
            {STEPS.map((s, i) => (
              <li key={s.t}>
                <button
                  type="button"
                  ref={(el) => {
                    stepRefs.current[i] = el;
                  }}
                  data-step={i}
                  aria-current={cur === i ? "step" : undefined}
                  className="lstep w-full"
                  onClick={() => pick(i)}
                >
                  <span className="flex items-center gap-3">
                    <span className="hexn">{i + 1}</span>
                    <span className="type-h3 text-[26px] leading-8">{s.t}</span>
                  </span>
                  <span className="lstep-d block max-w-[420px]">{s.d(d)}</span>
                </button>
              </li>
            ))}
          </ol>
          <div className="relative">
            <div className="loop-panel">
              <div className="absolute -top-[34px] right-1 left-1 flex items-center justify-between text-xs text-muted-foreground">
                <span aria-live="polite">
                  Step {cur + 1} of {STEPS.length} · {STEPS[cur].t}
                </span>
                <span className="ldots" aria-hidden>
                  {STEPS.map((s, i) => (
                    <i key={s.t} className={cn(i === cur && "on")} />
                  ))}
                </span>
              </div>
              {d ? (
                STEPS.map((s, i) => (
                  <div key={s.t} className={cn("lscr", i === cur && "on")} aria-hidden={i !== cur}>
                    <Screen s={d} step={s} />
                  </div>
                ))
              ) : (
                <ArtPlaceholder className={cn("absolute inset-0", q.isPending && "skel")}>{q.isPending ? null : "The preview will be back soon."}</ArtPlaceholder>
              )}
            </div>
          </div>
        </div>

        <div
          className="loop-cards"
          tabIndex={0}
          role="region"
          aria-label="The weekly loop, step by step (scroll sideways)"
          onScroll={(e) => {
            const el = e.currentTarget;
            const w = (el.firstElementChild as HTMLElement | null)?.getBoundingClientRect().width ?? 1;
            setCard(Math.round(el.scrollLeft / (w + 14)));
          }}
        >
          {STEPS.map((s, i) => (
            <div key={s.t} className="lcard">
              <div className="flex items-center gap-3">
                <span className="hexn">{i + 1}</span>
                <h3 className="type-h3">{s.t}</h3>
              </div>
              <p className="min-h-[54px] text-sm text-ink-2">{s.d(d)}</p>
              {d ? <Screen s={d} step={s} /> : <ArtPlaceholder className={cn("h-[452px]", q.isPending && "skel")} />}
            </div>
          ))}
        </div>
        <div className="swipe-dots" aria-hidden>
          {STEPS.map((s, i) => (
            <i key={s.t} className={cn(i === card && "on")} />
          ))}
        </div>
      </div>
    </section>
  );
}
