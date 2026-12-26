"use client";
/* Landing sections after the weekly loop: features, approve on Telegram, pricing teaser, FAQ and the final CTA. */
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, CalendarClock, Check, Clapperboard, FileText, Gauge, Hand, Image as ImageIcon, Languages, MessageCircle, PauseCircle, Plane, Play, Plus, Rocket, RotateCcw, Send, ShieldCheck, Sparkles, TriangleExclamationPoint } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { PlatformIcon } from "@/components/platform/platform-icon";
import { Bubble, InlineKeyboard, Phone, SystemLine } from "@/components/telegram/phone";
import { Button } from "@/components/ui/button";
import { Card, Well } from "@/components/ui/card";
import { QueryState } from "@/components/ui/query-state";
import { ScoreRing } from "@/components/ui/score-ring";
import { Skeleton } from "@/components/ui/skeleton";
import { Segmented } from "@/components/ui/segmented";
import { BRAND } from "@contentbee/shared/brand";
import { registry } from "@contentbee/shared/platforms/registry";
import { durationText, placementName, videoRuleFor } from "@contentbee/shared/rules/own-video";
import type { PublishMode } from "@contentbee/shared/types";
import { PreviewBubble } from "./landing-hero";
import { useSystemSettings } from "@/lib/api/use-system-settings";
import { PeriodToggle, PlanGrid, usePlans, type Period } from "./plans";
import { automationKey, faqKey } from "./keys";
import { loadAutomation, loadFaq } from "./public-data";
import { ArtPlaceholder, captionLangs, fmt, isShowcaseEmpty, productImg, useShowcase, weekOf, type Showcase } from "./showcase";
import { LOGIN_HREF, SIGNUP_HREF, SectionHead } from "./site-shell";

/* ---------- features ---------- */
const VARIANT_BG = ["#F6E7DC", "#DDEBE3", "#E6E1F5"]; // illustration backgrounds, not UI colours

export function Features() {
  const q = useShowcase();
  const d = q.data && !isShowcaseEmpty(q.data) ? q.data : null;
  const capN = useSystemSettings().captionLanguages.length;
  return (
    <section className="mk-sec tint" id="features" aria-labelledby="features-title">
      <div className="mk-wrap">
        <SectionHead id="features-title" eyebrow="Features" title="Everything a small shop needs." tone="Nothing it doesn't." />
        <div className="bento">
          {d ? (
            <CaptionTile d={d} body={`In ${capN} languages, written the way your customers talk.`} />
          ) : (
            <Tile icon={<Languages />} title="Captions in your tone" body={`In ${capN} languages, written the way your customers talk.`}>
              <ArtPlaceholder className={cn("h-28", q.isPending && "skel")} />
            </Tile>
          )}
          <Tile icon={<ImageIcon />} title="Your own photos, posted as they are" body={`${BRAND.name} never crops, retouches or writes on your photos. It tells you when one doesn't fit a platform.`}>
            {d ? (
              <div className="grid grid-cols-3 gap-2">
                {VARIANT_BG.map((bg) => (
                  // eslint-disable-next-line @next/next/no-img-element -- generated art
                  <img key={bg} src={productImg(d.products[0], bg)} alt="" className="aspect-square w-full rounded-[12px] object-cover" />
                ))}
              </div>
            ) : (
              <ArtPlaceholder className={cn("h-36", q.isPending && "skel")} />
            )}
          </Tile>
          <Tile icon={<Clapperboard />} title="Your own videos, posted right" body={`Upload your product video. ${BRAND.name} checks it for every platform, writes the caption and posts it as a Reel.`}>
            {d ? <OwnVideoArt d={d} /> : <ArtPlaceholder className={cn("h-56", q.isPending && "skel")} />}
          </Tile>
          <Tile icon={<ShieldCheck />} title="Checked before you see it" body="Price, photo and tone are checked on every post." aside={d?.hero.score != null && <ScoreRing score={d.hero.score} size="lg" />}>
            {d ? (
              <ul className="flex flex-col gap-1 text-sm">
                {d.checks.slice(0, 4).map((c) => (
                  <li key={c.label} className="flex items-center gap-2 rounded-[10px] bg-sunken px-3 py-2">
                    {c.status === "pass" ? <Check className="size-4 text-ok" aria-hidden /> : <TriangleExclamationPoint className="size-4 text-warn" aria-hidden />}
                    <span className="sr-only">{c.status === "pass" ? "Passed:" : "Warning:"}</span>
                    {c.label}
                  </li>
                ))}
              </ul>
            ) : (
              <ArtPlaceholder className={cn("h-40", q.isPending && "skel")} />
            )}
          </Tile>
        </div>
      </div>
    </section>
  );
}

function Tile({ icon, title, body, aside, children }: { icon: React.ReactNode; title: string; body: string; aside?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <article className="bt">
      <div className="flex items-start justify-between gap-3">
        <span className="grid size-9 place-items-center rounded-[11px] bg-brand-tint-2 text-brand-text [&_svg]:size-5" aria-hidden>
          {icon}
        </span>
        {aside}
      </div>
      <h3 className="font-display text-[21px] leading-[1.25] font-semibold tracking-[-0.01em]">{title}</h3>
      <p className="max-w-[460px] text-sm leading-[21px] text-muted-foreground">{body}</p>
      {children && <div className="mt-auto">{children}</div>}
    </article>
  );
}

function CaptionTile({ d, body }: { d: Showcase; body: string }) {
  const langs = captionLangs(d.workspace);
  const [k, setK] = useState(langs[0]?.code ?? "all");
  const post = d.hero;
  const tabs = (
    <Segmented
      label="Caption language"
      value={k}
      onChange={setK}
      options={[...langs.map((l) => ({ value: l.code, label: l.native })), ...(langs.length > 1 ? [{ value: "all", label: langs.length === 2 ? "Both" : "All" }] : [])]}
    />
  );
  return (
    <Tile icon={<Languages />} title="Captions in your tone" body={body} aside={tabs}>
      <div key={k} className="mode-pane min-h-28 rounded-[14px] border border-line bg-paper p-4 text-[15px] leading-[1.6]" data-testid="caption-box" aria-live="polite">
        {k === "all" ? (
          langs.map((l, i) => (
            <div key={l.code} lang={l.code}>
              {i > 0 && <hr className="my-2.5 border-line" />}
              {post.captions[l.code]}
            </div>
          ))
        ) : (
          <div lang={k}>
            {post.captions[k]}
            <div className="mt-2 text-info-ink">{d.workspace.brand.hashtags.slice(0, 3).join(" ")}</div>
          </div>
        )}
      </div>
    </Tile>
  );
}

/** (V1) The owner's own video: a reel frame and each enabled platform's Reel check (rules from the registry). */
function OwnVideoArt({ d }: { d: Showcase }) {
  const reels = registry.enabled().map((m) => ({ m, rule: videoRuleFor(m, "reel") })).filter((x) => x.rule);
  return (
    <div className="flex items-end gap-3">
      <div className="reel">
        {/* eslint-disable-next-line @next/next/no-img-element -- generated art */}
        <img src={productImg(d.products[0])} alt="" />
        <div className="txt flex items-center gap-1.5"><Play className="size-4 fill-current" aria-hidden />{d.products[0]?.name}</div>
      </div>
      <ul className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm">
        {reels.map(({ m, rule }) => (
          <li key={m.id} className="flex items-center gap-2 rounded-[10px] bg-sunken px-3 py-2">
            <Check className="size-4 shrink-0 text-ok" aria-hidden />
            <span className="min-w-0">Fits {placementName(m, "reel")} <span className="text-muted-foreground">({rule!.minSec}–{rule!.maxSec < 120 ? `${rule!.maxSec} s` : durationText(rule!.maxSec)})</span></span>
          </li>
        ))}
        <li className="flex items-center gap-2 rounded-[10px] bg-sunken px-3 py-2"><Check className="size-4 shrink-0 text-ok" aria-hidden />Caption written for it</li>
      </ul>
    </div>
  );
}

/* ---------- approve on Telegram ---------- */
export function ApproveSection() {
  const q = useShowcase();
  const d = q.data && !isShowcaseEmpty(q.data) ? q.data : null;
  const [mode, setMode] = useState<PublishMode>("approval");
  const [perPlatform, setPerPlatform] = useState<Record<string, PublishMode>>({});
  const enabled = registry.enabled();
  const auto = useQuery({ queryKey: automationKey, queryFn: loadAutomation, staleTime: Infinity });

  const setAll = (m: PublishMode) => {
    setMode(m);
    setPerPlatform({});
  };

  return (
    <section className="mk-sec" id="approve" aria-labelledby="approve-title">
      <div className="mk-wrap">
        <SectionHead id="approve-title" eyebrow="Approve from your phone" title="Approve between customers." tone="On Telegram, in one tap." />
        <div className="appr-grid">
          <div className="appr-phone">
            <div className="dawn-glow" aria-hidden />
            {d ? <ChatDemo d={d} /> : <ArtPlaceholder className={cn("relative h-[620px] w-[300px] rounded-[40px]", q.isPending && "skel")} />}
          </div>
          <div className="flex flex-col gap-4">
            <Card pad="none" className="p-5 md:p-7">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="type-section-title">How should posts go out?</h3>
                  <p className="text-sm text-muted-foreground">Flip it to see the difference. You can change it any time.</p>
                </div>
                <Segmented
                  label="Posting mode"
                  value={mode}
                  onChange={setAll}
                  options={[
                    { value: "approval", label: "Approval", icon: <Hand /> },
                    { value: "autopilot", label: "Autopilot", icon: <Plane /> },
                  ]}
                />
              </div>
              <div key={mode} className="mode-pane mt-6" data-testid="mode-pane">
                {mode === "approval" ? (
                  <>
                    <div className="mode-flow">
                      <Flow kind="ai" icon={<Sparkles />}>{BRAND.name} makes the post and checks it</Flow>
                      <Flow kind="you" icon={<Send />}>
                        <b>You get it on Telegram</b>
                      </Flow>
                      <Flow kind="you" icon={<Check />}>
                        <span>
                          <b>You tap ✅ Approve</b> or ask for a change
                        </span>
                      </Flow>
                      <Flow icon={<CalendarClock />}>It goes out at the planned time</Flow>
                    </div>
                    <p className="mt-4 text-sm text-ink-2">
                      <b>Best when you&apos;re starting out.</b> Nothing is ever posted without your OK. If you don&apos;t reply, the post waits; it never goes out by itself.
                    </p>
                  </>
                ) : (
                  <QueryState query={auto} loading={<Skeleton className="h-32" />} isEmpty={() => false} empty={null} errorTitle="We couldn't load the Autopilot rules">
                    {(a) => (
                      <>
                        <div className="mode-flow">
                          <Flow kind="ai" icon={<Sparkles />}>{BRAND.name} makes the post and checks it</Flow>
                          <Flow icon={<Gauge />}>Quality {a.minScore}+ and inside your rules</Flow>
                          <Flow icon={<Rocket />}>It goes out by itself, max {a.maxPerDay} a day</Flow>
                          <Flow kind="you" icon={<FileText />}>
                            <span>
                              <b>You get a report</b> · {a.report}
                            </span>
                          </Flow>
                        </div>
                        <Well className="mt-4 text-sm">
                          <b>Always asks you first about:</b> {a.alwaysAsk.join(" · ")}.{" "}
                          {d && (
                            <>
                              Quiet hours {fmt(d.workspace).time(`2000-01-01T${a.quietHours[0]}`)}–{fmt(d.workspace).time(`2000-01-01T${a.quietHours[1]}`)}.
                            </>
                          )}
                        </Well>
                      </>
                    )}
                  </QueryState>
                )}
              </div>
              <div className="mt-6">
                <h4 className="mb-2 text-sm text-muted-foreground">Set it per platform</h4>
                {enabled.map((p) => {
                  const m = perPlatform[p.id] ?? mode;
                  return (
                    <div key={p.id} className="flex items-center gap-2.5 border-b border-line py-2.5 last:border-b-0">
                      <PlatformIcon id={p.id} size="md" />
                      <span className="flex-1 type-card-title">{p.name}</span>
                      <Segmented
                        label={`${p.name} posting mode`}
                        size="sm"
                        value={m}
                        onChange={(v) => setPerPlatform((s) => ({ ...s, [p.id]: v }))}
                        options={[
                          { value: "approval", label: "Approval" },
                          { value: "autopilot", label: "Autopilot" },
                        ]}
                      />
                    </div>
                  );
                })}
              </div>
            </Card>
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <PauseCircle className="size-4" aria-hidden />
              Pause all posting with one tap, from the app or from Telegram.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

function Flow({ kind, icon, children }: { kind?: "ai" | "you"; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className={cn("mf", kind)}>
      <span className="ib" aria-hidden>
        {icon}
      </span>
      {children}
    </div>
  );
}

/** The phone chat that plays once when it scrolls into view: preview → Approve tapped → Approved → Published. */
function ChatDemo({ d }: { d: Showcase }) {
  const [stage, setStage] = useState(0); // 0 preview, 1 tapped, 2 "Approve" sent, 3 approved, 4 published
  const timers = useRef<number[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const f = fmt(d.workspace);
  const plat = registry.manifest(d.hero.platforms[0]);
  const today = d.clock.wall.slice(0, 10);

  const clear = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };
  const play = (fast = false) => {
    clear();
    setStage(fast ? 1 : 0);
    const steps: [number, number][] = fast ? [[2, 200], [3, 900], [4, 1800]] : [[1, 900], [2, 1200], [3, 2100], [4, 3000]];
    steps.forEach(([s, ms]) => timers.current.push(window.setTimeout(() => setStage(s), ms)));
  };

  useEffect(() => {
    const el = box.current;
    if (!el || !("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver(
      (ents) => {
        if (ents[0].isIntersecting) {
          play();
          io.disconnect();
        }
      },
      { threshold: 0.3 }
    );
    io.observe(el);
    return () => {
      io.disconnect();
      clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- play once on first view
  }, []);

  return (
    <div ref={box} className="relative" data-testid="chat-demo">
      <Phone interactive subtitle={`bot · ${d.workspace.name}`}>
        <SystemLine>Today</SystemLine>
        <PreviewBubble d={d} />
        {stage < 2 && <InlineKeyboard buttons={[{ label: "✅ Approve", wide: true, hot: true, tapped: stage === 1, onClick: () => play(true) }, { label: "✏️ Edit" }, { label: "❌ Reject" }]} />}
        <div aria-live="polite" className="flex flex-col gap-2">
          {stage >= 2 && (
            <Bubble from="me" time={`${f.time(`${today}T09:31`)} ✓✓`} className="msg-in">
              ✅ Approve
            </Bubble>
          )}
          {stage >= 3 && (
            <Bubble time={f.time(`${today}T09:31`)} className="msg-in">
              👍 Approved. It goes out on {plat.name} today at {f.time(d.hero.scheduledAt)}.
            </Bubble>
          )}
          {stage >= 4 && (
            <Bubble time={f.time(d.hero.scheduledAt)} className="msg-in">
              ✅ Published on {plat.name} · {f.time(d.hero.scheduledAt)}
              <br />
              <span className="text-info-ink">View post →</span>
            </Bubble>
          )}
        </div>
      </Phone>
      <Button variant="ghost" size="sm" className="absolute -bottom-12 left-1/2 -translate-x-1/2" onClick={() => play()}>
        <RotateCcw />
        Replay
      </Button>
    </div>
  );
}

/* ---------- pricing teaser ---------- */
export function PricingTeaser() {
  const [period, setPeriod] = useState<Period>("month");
  const plans = usePlans().data?.plans;
  const { days } = useSystemSettings().trial;
  return (
    <section className="mk-sec tight" id="pricing" aria-labelledby="pricing-title">
      <div className="mk-wrap">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-5">
          <SectionHead id="pricing-title" eyebrow="Pricing" title="Simple monthly prices." tone={`${days} days free. Cancel anytime.`} className="mb-0! md:mb-0!" />
          <PeriodToggle period={period} onChange={setPeriod} plans={plans} />
        </div>
        <PlanGrid period={period} />
        <div className="mt-6 flex justify-center">
          <Button asChild variant="ghost" size="lg">
            <Link href="/pricing">
              Compare all plans
              <ArrowRight />
            </Link>
          </Button>
        </div>
      </div>
    </section>
  );
}

/* ---------- FAQ ---------- */
export function FaqSection() {
  const captions = useSystemSettings().captionLanguages;
  const q = useQuery({ queryKey: faqKey(captions), queryFn: () => loadFaq(captions), staleTime: Infinity, placeholderData: (prev) => prev });
  return (
    <section className="mk-sec tight" id="faq" aria-labelledby="faq-title">
      <div className="mk-wrap grid gap-6 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] xl:gap-16">
        <div>
          <span className="type-eyebrow">FAQ</span>
          <h2 id="faq-title" className="mt-3 type-h2">
            Questions owners ask us
          </h2>
          <p className="mt-4 text-muted-foreground">A real person replies to every message.</p>
          <Button variant="ghost" className="mt-6" onClick={() => toast("Opens a support chat (mock)")}>
            <MessageCircle />
            Ask a question
          </Button>
        </div>
        <QueryState
          query={q}
          loading={<Skeleton className="h-72" />}
          empty={{ title: "No questions yet", body: "Ask us anything. A real person replies." }}
          errorTitle="We couldn't load the questions"
        >
          {(items) => <FaqList items={items.slice(0, 4)} />}
        </QueryState>
      </div>
    </section>
  );
}

/** Accordion of questions; the first one starts open. */
export function FaqList({ items, idPrefix = "faq" }: { items: { q: string; a: string }[]; idPrefix?: string }) {
  const [open, setOpen] = useState(0);
  return (
    <div>
      {items.map((f, i) => {
        const isOpen = open === i;
        return (
          <div key={f.q} className="border-b border-line">
            <h3>
              <button
                type="button"
                id={`${idPrefix}-q-${i}`}
                aria-expanded={isOpen}
                aria-controls={`${idPrefix}-a-${i}`}
                onClick={() => setOpen(isOpen ? -1 : i)}
                className="flex w-full items-center justify-between gap-4 py-[18px] text-left text-[17px] leading-[1.4] font-semibold"
              >
                {f.q}
                <Plus className={cn("size-5 shrink-0 text-muted-foreground transition-transform duration-(--d-base)", isOpen && "rotate-45")} aria-hidden />
              </button>
            </h3>
            <div
              id={`${idPrefix}-a-${i}`}
              role="region"
              aria-labelledby={`${idPrefix}-q-${i}`}
              className={cn("grid transition-[grid-template-rows] duration-(--d-slow) ease-enter", isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}
              inert={!isOpen}
            >
              <div className={cn("overflow-hidden text-ink-2", isOpen && "pb-[18px]")}>{f.a}</div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ---------- final CTA ---------- */
export function FinalCta() {
  const q = useShowcase();
  const d = q.data && !isShowcaseEmpty(q.data) ? q.data : null;
  return (
    <section className="pb-24" aria-labelledby="cta-title">
      <div className="mk-wrap">
        <div className="cta-band">
          <div className="berry-bg" aria-hidden />
          <div className="txt">
            <h2 id="cta-title" className="type-display-l text-ink-fixed">
              Your next week of posts is 6 minutes away.
            </h2>
            <p className="max-w-[480px] text-lg leading-7 text-ink-fixed/80">Add your shop and a few product photos. Your first plan is ready today.</p>
            <div className="mt-2 flex flex-wrap gap-3">
              <Button asChild size="xl" className="bg-ink-fixed text-white hover:bg-ink-fixed/85">
                <Link href={SIGNUP_HREF}>
                  Start free trial
                  <ArrowRight />
                </Link>
              </Button>
              <Button asChild size="xl" variant="ghost" className="border-ink-fixed/15 bg-[rgb(255_255_255/.45)] text-ink-fixed hover:bg-[rgb(255_255_255/.65)]">
                <Link href={LOGIN_HREF}>Log in</Link>
              </Button>
            </div>
          </div>
          <div className="ph" aria-hidden>
            {d && <CtaPhone d={d} />}
          </div>
        </div>
      </div>
    </section>
  );
}

function CtaPhone({ d }: { d: Showcase }) {
  const f = fmt(d.workspace);
  const week = weekOf(d);
  const planned = week.reduce((n, day) => n + day.posts.length, 0);
  const waiting = week[0].posts.filter((p) => p.status === "review").length;
  const first = d.members[0]?.name.split(" ")[0] ?? "";
  return (
    <Phone subtitle={`bot · ${d.workspace.name}`}>
      <SystemLine>{f.weekday(week[0].date)}</SystemLine>
      <Bubble time={f.time(`${week[0].date}T08:00`)}>
        🎉 Your first week is ready{first ? `, ${first}` : ""}!
        <br />
        <b>{planned} posts</b> planned. {waiting} {waiting === 1 ? "needs" : "need"} you today.
      </Bubble>
      <InlineKeyboard buttons={[{ label: "👀 Review the plan", wide: true, hot: true }]} />
    </Phone>
  );
}
