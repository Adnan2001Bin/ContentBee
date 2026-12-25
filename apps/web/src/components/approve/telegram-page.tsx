"use client";
/* Telegram (wireframe 13). With the mock (demo, tests) it is a simulator: what the bot sends, with buttons that work.
   Pressing a button changes the post in the app (approve, reject with a reason, new image, change time, retry); the log
   beside the phone shows it. Quick replies use the workspace caption languages.
   With the real bot (B9) the page links your chat with a one-time code, shows your chat with the bot read-only (the
   buttons work in Telegram itself) and sends a test message. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BatteryFull, CheckCircle2, ChevronLeft, ExternalLink, FileBarChart, Image as ImageIcon, Link2, Monitor, RotateCcw, SendHorizontal, Signal, Sparkle, Sparkles, Wifi, Workflow, XCircle } from "lucide-react";
import { cn } from "cn";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { studioArt } from "@/components/studio/post-editor";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/misc";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { usePosts, useProducts, useRegionFmt, useWorkspace } from "@/lib/api/hooks";
import { languages } from "@contentbee/shared/markets/languages";
import { workspaceLabel } from "@contentbee/shared/rules/initials";
import { platformNames } from "@contentbee/shared/rules/registry-text";
import { chatTexts } from "@contentbee/shared/rules/telegram-chat";
import { otherTexts, versionTexts } from "@contentbee/shared/rules/writing";
import type { AuditEvent, ContentItem, TelegramMessage } from "@contentbee/shared/types";

const VIA = { telegram: { icon: SendHorizontal, cls: "bg-info-tint text-info-ink", label: "Telegram" }, web: { icon: Monitor, cls: "bg-sunken text-ink-2", label: "the app" }, ai: { icon: Sparkles, cls: "bg-ai-tint text-ai-ink", label: "AI" }, autopilot: { icon: Workflow, cls: "bg-teal-tint text-teal-ink", label: "Autopilot" }, system: { icon: Monitor, cls: "bg-sunken text-ink-2", label: "ContentBee" } };

/** A post's text as its preview says it: the caption, and (LI1) the text of a platform with its own way of writing. */
function previewText(p: ContentItem | undefined, lang: string | undefined): string {
  if (!p || !lang) return "";
  const own = otherTexts(versionTexts(p), lang).map((g) => `${chatTexts(languages.uiLanguages()[0]?.code ?? "").ownText(platformNames(g.platforms))}\n${g.text}`);
  return [p.captions[lang] ?? "", ...own].filter(Boolean).join("\n\n");
}

export function TelegramPage() {
  return api.telegram.simulator ? <TelegramSimulator /> : <TelegramReal />;
}

function TelegramReal() {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ["telegram", "status"], queryFn: api.telegram.status, refetchInterval: (q) => (q.state.data?.linked === false && q.state.data.bot ? 3000 : false) });
  const linked = !!status.data?.linked;
  const code = useQuery({ queryKey: ["telegram", "code"], queryFn: api.telegram.linkCode, enabled: status.data?.linked === false && !!status.data.bot, staleTime: 9 * 60_000, retry: false });
  const msgs = useQuery({ queryKey: ["telegram"], queryFn: api.telegram.messages, enabled: linked, refetchInterval: 5000 });
  const audit = useQuery({ queryKey: ["audit"], queryFn: api.audit.list, enabled: linked });
  const posts = usePosts();
  const products = useProducts();
  const ws = useWorkspace();
  const fmt = useRegionFmt();
  const scroll = useRef<HTMLDivElement>(null);
  const test = useMutation({
    mutationFn: api.telegram.test,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["telegram"] });
      toast("Sent. Check Telegram.", { icon: <SendHorizontal className="size-4" /> });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const wasLinked = useRef(linked);
  useEffect(() => {
    if (linked && !wasLinked.current) toast("Telegram linked", { icon: <SendHorizontal className="size-4" /> });
    wasLinked.current = linked;
  }, [linked]);
  useEffect(() => {
    const el = scroll.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs.data]);
  const def = ws.data?.languages.default;
  const post = (id?: string) => posts.data?.find((p) => p.id === id);
  const bot = status.data?.bot;

  const head = (
    <div>
      <div className="text-xs font-semibold tracking-[.08em] text-brand-text uppercase">Telegram</div>
      <h1 className="mt-1 font-heading text-[30px] leading-tight font-semibold tracking-tight max-md:text-2xl">Approve from your phone</h1>
      <p className="mt-1 text-muted-foreground">Posts that need you arrive in Telegram. Tap a button there and the app follows.</p>
    </div>
  );
  const page = (body: React.ReactNode) => <div className="flex flex-col gap-5">{head}{body}</div>;
  if (status.isError) return page(<Card pad="lg"><ErrorState title="Couldn't load Telegram" body="Your posts wait safely in Approvals." onRetry={() => void status.refetch()} /></Card>);
  if (!status.data) return page(<Card pad="lg" aria-busy="true"><Skeleton className="h-40 w-full" /></Card>);
  if (!bot) {
    return page(
      <Card pad="lg">
        <Badge tone="warn" dot>Not set up</Badge>
        <h2 className="mt-3 text-xl font-semibold">Telegram isn&apos;t set up on this server yet</h2>
        <p className="mt-2 text-muted-foreground">Approve posts in the app for now. <Link className="font-semibold text-brand-text" href="/app/approvals">Open approvals</Link></p>
      </Card>,
    );
  }
  if (!linked) {
    const c = code.data;
    return page(
      <Card pad="lg" className="max-w-2xl">
        <Badge tone="warn" dot>Not linked yet</Badge>
        <h2 className="mt-3 text-xl font-semibold">Link Telegram to approve from your phone</h2>
        <ol className="mt-5 flex list-decimal flex-col gap-3 pl-5 text-sm">
          <li>Open <b>@{bot}</b> in Telegram on your phone.</li>
          <li>Tap <b>Start</b>, or send this code: <code className="ml-1 rounded-sm bg-sunken px-2 py-1 font-mono font-semibold" data-testid="telegram-code">{c?.code ?? "……"}</code>
            <Button size="xs" variant="quiet" className="ml-1" disabled={!c} onClick={() => { void navigator.clipboard?.writeText(c?.code ?? "").catch(() => {}); toast("Code copied"); }}>Copy</Button></li>
        </ol>
        {code.isError && <p className="mt-3 text-sm text-danger-ink" role="alert">{(code.error as Error).message}</p>}
        <div className="mt-5 flex flex-wrap items-center gap-3">
          {c?.url && <Button asChild><a href={c.url} target="_blank" rel="noopener noreferrer"><SendHorizontal aria-hidden />Open Telegram</a></Button>}
          <Button variant="ghost" onClick={() => void code.refetch()} loading={code.isFetching}><RotateCcw aria-hidden />New code</Button>
        </div>
        <p className="mt-4 flex items-center gap-2 text-sm text-ink-2" role="status"><span className="live-dot info" aria-hidden />Waiting for your code in Telegram…{c && fmt ? ` It works until ${fmt.time(c.expiresAt)}.` : ""}</p>
      </Card>,
    );
  }
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        {head}
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" onClick={() => test.mutate()} loading={test.isPending}><SendHorizontal aria-hidden />Send me a test message</Button>
          <Button variant="ink" asChild><Link href="/app/settings?tab=notifications"><Link2 aria-hidden />Telegram alerts</Link></Button>
        </div>
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-[auto_1fr]">
        <div className="phone mx-auto max-sm:w-full max-sm:max-w-[360px]" role="group" aria-label={`Your chat with @${bot}`}>
          <div className="screen !h-[640px]">
            <span className="notch" aria-hidden />
            <div className="flex shrink-0 items-center gap-2.5 border-b border-line bg-surface px-3 pt-6 pb-2.5">
              <span className="hex-clip grid size-[34px] shrink-0 place-items-center bg-brand text-brand-on" aria-hidden><Sparkle className="size-4" /></span>
              <div className="min-w-0 flex-1"><div className="text-[13px] font-bold">@{bot}</div><div className="truncate text-[11px] text-muted-foreground">bot · {ws.data ? workspaceLabel(ws.data.name) : ""}</div></div>
            </div>
            <div ref={scroll} className="chat-bg min-h-0 flex-1 overflow-y-auto" tabIndex={0} role="region" aria-label="Messages">
              {!msgs.data ? (
                <div className="flex flex-col gap-2 p-3" aria-busy="true"><Skeleton className="h-14 w-3/4" /><Skeleton className="h-40 w-4/5" /></div>
              ) : (
                <div className="chat" role="log" aria-label="Chat">
                  {msgs.data.map((m) => {
                    const p = post(m.postId);
                    return <Message key={m.id} m={m} fresh={false} img={p && products.data ? studioArt({ ...p, imageSeed: m.imageSeed ?? p.imageSeed }, products.data) : null} title={p?.title} caption={previewText(p, def)} time={fmt ? fmt.time(m.at) : ""} disabled onPress={() => toast("Tap the buttons in Telegram.")} />;
                  })}
                </div>
              )}
            </div>
            <div className="shrink-0 border-t border-line bg-surface p-3 text-center text-xs text-muted-foreground">Tap the buttons or type to the bot in Telegram.</div>
          </div>
        </div>
        <Card pad="md" role="region" aria-labelledby="real-log-h">
          <h2 id="real-log-h" className="font-semibold">In the app</h2>
          <p className="mb-3 text-sm text-muted-foreground">What changed after each tap.</p>
          <ul className="flex flex-col gap-3" aria-label="Activity">
            {(audit.data ?? []).slice(0, 8).map((e) => <Event key={e.id} e={e} time={fmt ? fmt.when(e.at) : ""} />)}
          </ul>
          <Button variant="quiet" size="sm" className="mt-3" asChild><Link href="/app/approvals">Open approvals<ExternalLink aria-hidden /></Link></Button>
        </Card>
      </div>
    </div>
  );
}

function TelegramSimulator() {
  const qc = useQueryClient();
  const msgs = useQuery({ queryKey: ["telegram"], queryFn: api.telegram.messages });
  const code = useQuery({ queryKey: ["telegram", "code"], queryFn: api.telegram.linkCode, select: (c) => c.code });
  const audit = useQuery({ queryKey: ["audit"], queryFn: api.audit.list });
  const ws = useWorkspace();
  const products = useProducts();
  const posts = usePosts();
  const fmt = useRegionFmt();
  const [draft, setDraft] = useState("");
  const [typing, setTyping] = useState(false);
  const [seen] = useState(() => new Set<string>());
  const scroll = useRef<HTMLDivElement>(null);

  const after = (m: TelegramMessage[]) => {
    qc.setQueryData(["telegram"], m);
    void qc.invalidateQueries({ queryKey: ["posts"] });
    void qc.invalidateQueries({ queryKey: ["audit"] });
  };
  const opts = { onMutate: () => setTyping(true), onSettled: () => setTyping(false), onSuccess: after, onError: (e: Error) => toast.error(e.message) };
  const press = useMutation({ mutationFn: (a: { id: string; i: number }) => api.telegram.press(a.id, a.i), ...opts });
  const reply = useMutation({ mutationFn: (t: string) => api.telegram.reply(t), ...opts, onMutate: () => { setTyping(true); setDraft(""); } });
  const trigger = useMutation({ mutationFn: (k: Parameters<typeof api.telegram.trigger>[0]) => api.telegram.trigger(k), ...opts });
  const reset = useMutation({ mutationFn: api.telegram.reset, onSuccess: (m) => { after(m); toast("Chat reset. Your posts stay as they are.", { icon: <RotateCcw className="size-4" /> }); } });

  useEffect(() => {
    const el = scroll.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs.data, typing]);

  const busy = press.isPending || reply.isPending || trigger.isPending;
  const def = ws.data?.languages.default;
  const other = ws.data?.languages.captions.find((l) => l !== def);
  const quick = ["make it shorter", "add the price", ...(other ? [`write it in ${languages.get(other).name}`] : []), "more emoji", "post it at 9 pm instead"];
  const post = (id?: string) => posts.data?.find((p) => p.id === id);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-xs font-semibold tracking-[.08em] text-brand-text uppercase">Telegram preview</div>
          <h1 className="mt-1 font-heading text-[30px] leading-tight font-semibold tracking-tight max-md:text-2xl">What your bot sends you</h1>
          <p className="mt-1 text-muted-foreground">Approve posts from your phone. These buttons work like the real ones.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" onClick={() => reset.mutate()} loading={reset.isPending}><RotateCcw aria-hidden />Reset chat</Button>
          <Button variant="ink" asChild><Link href="/app/settings?tab=notifications"><Link2 aria-hidden />Link the real bot</Link></Button>
        </div>
      </div>

      {msgs.isError ? (
        <Card pad="lg"><ErrorState title="Your bot can't reach you on Telegram" body="The bot was blocked or stopped. Your posts wait safely in Approvals." onRetry={() => void msgs.refetch()} /></Card>
      ) : msgs.data && msgs.data.length === 0 ? (
        <Card pad="lg" className="flex flex-wrap items-center gap-8">
          <div className="min-w-[260px] flex-1">
            <Badge tone="warn" dot>Not linked yet</Badge>
            <h2 className="mt-3 text-xl font-semibold">Link Telegram to approve from your phone</h2>
            <p className="mt-2 text-muted-foreground">Takes a minute. Then approve each post from your phone.</p>
            <ol className="mt-5 flex list-decimal flex-col gap-3 pl-5 text-sm">
              <li>Open Telegram and search for <b>@ContentBeeBot</b> (or scan the code).</li>
              <li>Tap <b>Start</b>, then send this code: <code className="ml-1 rounded-sm bg-sunken px-2 py-1 font-mono font-semibold">{code.data}</code>
                <Button size="xs" variant="quiet" className="ml-1" onClick={() => { void navigator.clipboard?.writeText(code.data ?? ""); toast("Code copied"); }}>Copy</Button></li>
            </ol>
          </div>
          <QrArt seed={code.data ?? ""} />
        </Card>
      ) : (
        <div className="grid items-start gap-5 lg:grid-cols-[240px_auto_1fr]">
          <Card pad="md" className="max-lg:order-2" role="region" aria-labelledby="try-h">
            <h2 id="try-h" className="font-semibold">Try it</h2>
            <p className="mb-3 text-sm text-muted-foreground">Make the bot send a message.</p>
            <div className="flex flex-col gap-1.5">
              {([["post", "A new post to approve", ImageIcon, "bg-brand-tint-2 text-brand-text"], ["published", "Published message", CheckCircle2, "bg-ok-tint text-ok-ink"], ["report", "Evening report", FileBarChart, "bg-info-tint text-info-ink"], ["failed", "A post failed", XCircle, "bg-danger-tint text-danger-ink"]] as const).map(([k, label, I, cls]) => (
                <button key={k} type="button" disabled={busy} onClick={() => trigger.mutate(k)} className="flex items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm font-semibold hover:bg-sunken disabled:opacity-50">
                  <span className={cn("grid size-8 place-items-center rounded-sm", cls)}><I className="size-4" aria-hidden /></span>{label}
                </button>
              ))}
            </div>
          </Card>

          {/* phone */}
          <div className="phone mx-auto max-sm:w-full max-sm:max-w-[360px]" role="group" aria-label="Telegram chat with ContentBee">
            <div className="screen !h-[640px]">
              <span className="notch" aria-hidden />
              <div className="statusbar" aria-hidden><span>{fmt ? fmt.time(fmt.nowWall) : ""}</span><span className="flex items-center gap-1 [&_svg]:size-3.5"><Signal /><Wifi /><BatteryFull /></span></div>
              <div className="flex shrink-0 items-center gap-2.5 border-b border-line bg-surface px-3 pt-1.5 pb-2.5">
                <ChevronLeft className="size-[18px]" aria-hidden />
                <span className="hex-clip grid size-[34px] shrink-0 place-items-center bg-brand text-brand-on" aria-hidden><Sparkle className="size-4" /></span>
                <div className="min-w-0 flex-1"><div className="text-[13px] font-bold">ContentBee</div><div className={cn("truncate text-[11px]", typing ? "text-brand-text" : "text-muted-foreground")} aria-live="polite">{typing ? "typing…" : `bot · ${ws.data ? workspaceLabel(ws.data.name) : ""}`}</div></div>
              </div>
              <div ref={scroll} className="chat-bg min-h-0 flex-1 overflow-y-auto" tabIndex={0} role="region" aria-label="Messages">
                {!msgs.data ? (
                  <div className="flex flex-col gap-2 p-3" aria-busy="true"><Skeleton className="h-14 w-3/4" /><Skeleton className="h-40 w-4/5" /><Skeleton className="ml-auto h-10 w-1/2" /></div>
                ) : (
                  <div className="chat" role="log" aria-label="Chat">
                    {msgs.data.map((m) => {
                      const fresh = !seen.has(m.id);
                      seen.add(m.id);
                      return <Message key={m.id} m={m} fresh={fresh && msgs.data.length > 0} img={m.postId && products.data && post(m.postId) ? studioArt({ ...post(m.postId)!, imageSeed: m.imageSeed ?? post(m.postId)!.imageSeed }, products.data) : null} title={post(m.postId)?.title} caption={previewText(post(m.postId), def)} time={fmt ? fmt.time(m.at) : ""} disabled={busy} onPress={(i) => press.mutate({ id: m.id, i })} />;
                    })}
                    {typing && <div className="bubble bot" aria-label="ContentBee is typing"><span className="inline-flex gap-1 py-1" aria-hidden>{[0, 1, 2].map((d) => <i key={d} className="size-1.5 animate-bounce rounded-full bg-muted-foreground" style={{ animationDelay: `${d * 120}ms` }} />)}</span></div>}
                  </div>
                )}
              </div>
              <div className="shrink-0 border-t border-line bg-surface">
                <div className="flex gap-1.5 overflow-x-auto px-2 pt-2 [scrollbar-width:none]" role="group" aria-label="Quick replies">
                  {quick.map((q) => <Chip key={q} className="h-7 shrink-0 text-xs" disabled={busy} onClick={() => reply.mutate(q)}>{q}</Chip>)}
                </div>
                <form className="flex items-center gap-2 p-2" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) reply.mutate(draft); }}>
                  <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Message" aria-label="Message" className="h-9 min-w-0 flex-1 rounded-full bg-sunken px-3.5 text-sm outline-none focus-visible:shadow-glow" />
                  <Button type="submit" size="icon-sm" className="rounded-full" aria-label="Send" disabled={!draft.trim() || busy}><SendHorizontal aria-hidden /></Button>
                </form>
              </div>
            </div>
          </div>

          {/* app side */}
          <Card pad="md" role="region" aria-labelledby="log-h" className="max-lg:order-3">
            <h2 id="log-h" className="font-semibold">In the app</h2>
            <p className="mb-3 text-sm text-muted-foreground">What changed after each tap.</p>
            <ul className="flex flex-col gap-3" aria-label="Activity">
              {(audit.data ?? []).slice(0, 6).map((e) => <Event key={e.id} e={e} time={fmt ? fmt.when(e.at) : ""} />)}
            </ul>
            <Button variant="quiet" size="sm" className="mt-3" asChild><Link href="/app/approvals">Open approvals<ExternalLink aria-hidden /></Link></Button>
          </Card>
        </div>
      )}
    </div>
  );
}

function Event({ e, time }: { e: AuditEvent; time: string }) {
  const v = VIA[e.via];
  const I = v.icon;
  return (
    <li className="flex gap-2.5">
      <span className={cn("grid size-7 shrink-0 place-items-center rounded-full", v.cls)}><I className="size-3.5" aria-hidden /></span>
      <div className="min-w-0 text-sm"><b>{e.who}</b> <span className="text-muted-foreground">via {v.label} · {time}</span><div className="text-ink-2">{e.what}</div></div>
    </li>
  );
}

function Message({ m, fresh, img, title, caption, time, disabled, onPress }: { m: TelegramMessage; fresh: boolean; img: string | null; title?: string; caption: string; time: string; disabled: boolean; onPress: (i: number) => void }) {
  const anim = fresh ? "animate-in fade-in slide-in-from-bottom-1 duration-200" : "";
  if (m.kind === "system") return <span className="sys">{m.text}</span>;
  if (m.kind === "me") return <div className={cn("bubble me", anim)}>{m.text}<div className="time">{time} ✓✓</div></div>;
  const body = m.kind === "preview" ? (
    <div className={cn("bubble bot media", anim)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
      {img && <img src={img} alt={title ? `${title} image` : ""} />}
      <div className="cap whitespace-pre-line"><b>{title}</b>{"\n"}{caption}{"\n"}<span className="text-xs text-muted-foreground">{m.text}</span>
        {m.postId && <Link href={`/app/studio/${m.postId}`} className="mt-1 flex items-center gap-1 text-[13px] font-semibold text-brand-text"><ExternalLink className="size-3.5" aria-hidden />Open in app</Link>}
        <div className="time">{time}</div>
      </div>
    </div>
  ) : (
    <div className={cn("bubble bot whitespace-pre-line", anim)}>{m.text}
      {m.link ? <Link href={m.link.href} className="mt-1 flex items-center gap-1 text-[13px] font-semibold text-brand-text"><ExternalLink className="size-3.5" aria-hidden />{m.link.label}</Link>
        : m.linkPostId ? <Link href={`/app/studio/${m.linkPostId}`} className="mt-1 flex items-center gap-1 text-[13px] font-semibold text-brand-text"><ExternalLink className="size-3.5" aria-hidden />Open post</Link> : null}
      <div className="time">{time}</div>
    </div>
  );
  return (
    <>
      {body}
      {m.done ? (
        <div className={cn("self-start rounded-full px-3 py-1 text-xs font-semibold", m.done.tone === "ok" ? "bg-ok-tint text-ok-ink" : m.done.tone === "no" ? "bg-danger-tint text-danger-ink" : "bg-surface text-ink-2")} role="status">{m.done.text}</div>
      ) : m.buttons?.length ? (
        <div className="kb">
          {m.buttons.map((b, i) => {
            const wide = m.buttons!.some((x) => x.label.length > 16) || (m.kind === "preview" && i === 0) || (m.buttons!.length - (m.kind === "preview" ? 1 : 0)) % 2 === 1 && i === m.buttons!.length - 1;
            return <button key={b.label} type="button" disabled={disabled} className={cn(wide && "wide", b.action === "approve" && "hot")} onClick={() => onPress(i)}>{b.label}</button>;
          })}
        </div>
      ) : null}
    </>
  );
}

/** A decorative QR-like pattern (the real code comes from the bot service). */
function QrArt({ seed }: { seed: string }) {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const cells: string[] = [];
  for (let y = 0; y < 21; y++) for (let x = 0; x < 21; x++) {
    const finder = (a: number, b: number) => x >= a && x < a + 7 && y >= b && y < b + 7;
    const inF = finder(0, 0) || finder(14, 0) || finder(0, 14);
    const on = inF ? (x % 7 === 0 || x % 7 === 6 || y % 7 === 0 || y % 7 === 6 || (x % 7 >= 2 && x % 7 <= 4 && y % 7 >= 2 && y % 7 <= 4)) : ((h >> ((x * 7 + y * 13) % 31)) ^ (x * y)) & 1;
    if (on) cells.push(`M${x} ${y}h1v1h-1z`);
  }
  return (
    <div className="flex flex-col items-center gap-2">
      <svg viewBox="-1 -1 23 23" className="size-40 rounded-md bg-white p-1 text-[#111]" role="img" aria-label="Code to scan with your phone camera"><path d={cells.join("")} fill="currentColor" /></svg>
      <span className="text-xs text-muted-foreground">Scan with your phone camera</span>
    </div>
  );
}
